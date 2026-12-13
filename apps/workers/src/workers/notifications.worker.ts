// Notification worker — vybere z fronty pending notifikace, pošle a updatuje status.
//
// Algoritmus:
//   1. SELECT pending notifications WHERE scheduledAt <= now() LIMIT 50
//   2. Pro každou: pošli (email/sms), update status
//   3. Při chybě: attempts++, exponential backoff přes scheduledAt; po 5 chybách → 'failed'
//   4. Zprávu k rezervaci, která už neplatí (zrušená / přesunutá), nepošle
//      a označí 'cancelled' — viz lib/stale-notification.ts
//
// Single-instance worker (FOR UPDATE SKIP LOCKED přidat při škálování).

import { and, eq, lte, sql } from 'drizzle-orm';
import { schema } from '@reserved/db';
import type { Database } from '../db.js';
import type { EmailProvider } from '../providers/email.provider.js';
import type { SmsProvider } from '../providers/sms/index.js';
import type { WhatsAppProvider } from '../providers/whatsapp/index.js';
import { staleReason } from '../lib/stale-notification.js';

const BATCH_SIZE = 50;
const MAX_ATTEMPTS = 5;
const BACKOFF_BASE_SECONDS = 30; // 30s, 1min, 2min, 4min, 8min
/** Zprávy jen se souhlasem — každá musí nést odkaz na odhlášení. */
const MARKETING_KINDS = ['marketing', 'birthday', 'rebook'];

export class NotificationsWorker {
  constructor(
    private readonly db: Database,
    private readonly email: EmailProvider,
    private readonly sms: SmsProvider,
    private readonly whatsapp: WhatsAppProvider,
    /** Základ odkazu na stránku odhlášení v portálu (PORTAL_URL). */
    private readonly portalUrl = 'http://localhost:4003',
  ) {}

  /** Text zprávy; marketingové dostanou odkaz na odhlášení (id zprávy = klíč). */
  private bodyOf(n: typeof schema.notifications.$inferSelect): string {
    const kind = (n.metadata as Record<string, unknown> | null)?.kind;
    if (!MARKETING_KINDS.includes(String(kind))) return n.body;
    const link = `${this.portalUrl.replace(/\/$/, '')}/odhlaseni/${n.id}`;
    return n.channel === 'sms'
      ? `${n.body}\nOdhlásit: ${link}`
      : `${n.body}\n\n—\nNechcete už tyto zprávy dostávat? Odhlásit se můžete zde: ${link}`;
  }

  async tick(): Promise<void> {
    // Bereme jen ty, které jsou pending a scheduledAt už uplynul
    const now = new Date();

    const pending = await this.db.transaction(async (tx) => {
      // service role obchází RLS tenant filter — vidíme všechny tenanty
      await tx.execute(sql`SELECT set_config('app.current_role', 'service', true)`);

      return tx
        .select({
          notification: schema.notifications,
          bookingStatus: schema.bookings.status,
          bookingStartsAt: schema.bookings.startsAt,
        })
        .from(schema.notifications)
        .leftJoin(schema.bookings, eq(schema.bookings.id, schema.notifications.relatedBookingId))
        .where(
          and(
            eq(schema.notifications.status, 'pending'),
            lte(schema.notifications.scheduledAt, now),
          ),
        )
        .limit(BATCH_SIZE);
    });

    if (pending.length === 0) return;

    // eslint-disable-next-line no-console
    console.log(`[notifications] processing ${pending.length} pending notifications`);

    for (const row of pending) {
      const n = row.notification;
      const booking =
        row.bookingStatus !== null && row.bookingStartsAt !== null
          ? { status: row.bookingStatus, startsAt: row.bookingStartsAt }
          : null;
      const reason = staleReason(n.templateCode, n.metadata, booking);
      if (reason) {
        await this.markCancelled(n.id, reason);
        continue;
      }
      await this.processOne(n);
    }
  }

  private async markCancelled(id: string, reason: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.current_role', 'service', true)`);
      await tx
        .update(schema.notifications)
        .set({ status: 'cancelled', lastError: reason, updatedAt: new Date() })
        .where(and(eq(schema.notifications.id, id), eq(schema.notifications.status, 'pending')));
    });
    // eslint-disable-next-line no-console
    console.log(`[notifications] skipped ${id} — ${reason}`);
  }

  private async processOne(n: typeof schema.notifications.$inferSelect): Promise<void> {
    try {
      let providerMessageId: string;
      if (n.channel === 'email') {
        const result = await this.email.send({
          to: n.recipient,
          subject: n.subject ?? '(bez předmětu)',
          body: this.bodyOf(n),
        });
        providerMessageId = result.messageId;
      } else if (n.channel === 'sms') {
        const result = await this.sms.send({
          to: n.recipient,
          body: this.bodyOf(n),
        });
        providerMessageId = result.messageId;
      } else if (n.channel === 'whatsapp') {
        // Pro WhatsApp se z notification.metadata vyčte templateName + variables.
        // metadata schema: { template: string, language?: string, variables?: string[] }
        const meta = (n.metadata as Record<string, unknown> | null) ?? {};
        const templateName = typeof meta.template === 'string' ? meta.template : null;
        if (!templateName) {
          await this.markFailed(
            n.id,
            'WhatsApp notification chybí metadata.template (musí být schválený WA template)',
            MAX_ATTEMPTS,
          );
          return;
        }
        const language = typeof meta.language === 'string' ? meta.language : 'cs';
        const variables = Array.isArray(meta.variables) ? meta.variables.map((v) => String(v)) : [];

        const result = await this.whatsapp.send({
          to: n.recipient,
          templateName,
          language,
          variables,
        });
        providerMessageId = result.messageId;
      } else {
        // 'push' nebo neznámý channel — označit jako failed bez retry
        await this.markFailed(n.id, `Unsupported channel: ${n.channel}`, MAX_ATTEMPTS);
        return;
      }

      await this.markSent(n.id, providerMessageId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.markFailedOrRetry(n.id, n.attempts, msg);
    }
  }

  private async markSent(id: string, providerMessageId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.current_role', 'service', true)`);
      await tx
        .update(schema.notifications)
        .set({
          status: 'sent',
          sentAt: new Date(),
          providerMessageId,
          updatedAt: new Date(),
        })
        .where(eq(schema.notifications.id, id));
    });
  }

  private async markFailedOrRetry(
    id: string,
    currentAttempts: number,
    error: string,
  ): Promise<void> {
    const nextAttempts = currentAttempts + 1;
    if (nextAttempts >= MAX_ATTEMPTS) {
      await this.markFailed(id, error, nextAttempts);
      return;
    }
    // Exponential backoff: 30s, 60s, 2min, 4min
    const backoffSeconds = BACKOFF_BASE_SECONDS * Math.pow(2, currentAttempts);
    const nextSchedule = new Date(Date.now() + backoffSeconds * 1000);

    await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.current_role', 'service', true)`);
      await tx
        .update(schema.notifications)
        .set({
          attempts: nextAttempts,
          lastError: error.slice(0, 1000),
          scheduledAt: nextSchedule,
          updatedAt: new Date(),
        })
        .where(eq(schema.notifications.id, id));
    });

    // eslint-disable-next-line no-console
    console.log(
      `[notifications] retry scheduled for ${id} in ${backoffSeconds}s (attempt ${nextAttempts}/${MAX_ATTEMPTS})`,
    );
  }

  private async markFailed(id: string, error: string, attempts: number): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.current_role', 'service', true)`);
      await tx
        .update(schema.notifications)
        .set({
          status: 'failed',
          attempts,
          lastError: error.slice(0, 1000),
          updatedAt: new Date(),
        })
        .where(eq(schema.notifications.id, id));
    });
    // eslint-disable-next-line no-console
    console.error(`[notifications] failed permanently: ${id} — ${error.slice(0, 100)}`);
  }
}
