// „Čas na další návštěvu" — pozvánka zákazníkovi N dní po poslední návštěvě
// (barbershop: střih po ~4 týdnech). Gate: tenant má settings.notifications.
// rebookReminderDays > 0, zákazník má souhlas s nabídkami, e-mail a žádnou
// budoucí rezervaci. Jedna pozvánka na jednu návštěvu: po poslední návštěvě
// už žádná rebook zpráva nevznikla. Okno 7 dní brání tomu, aby zapnutí
// rozeslalo pozvánky všem dávným zákazníkům najednou.

import { sql } from 'drizzle-orm';
import type { Database } from '../db.js';

/** Kolik dní po termínu se pozvánka ještě dožene (výpadek workeru, víkend…). */
const CATCH_UP_DAYS = 7;

export class RebookWorker {
  constructor(
    private readonly db: Database,
    /** Základ rezervačního widgetu (WIDGET_URL); odkaz = {widget}/{slug}. */
    private readonly widgetUrl = 'http://localhost:4004',
  ) {}

  async tick(): Promise<void> {
    const widget = this.widgetUrl.replace(/\/$/, '');
    const rows = await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.current_role', 'service', true)`);
      return tx.execute(sql`
        WITH t AS (
          SELECT id, name, slug,
                 (settings->'notifications'->>'rebookReminderDays')::int AS days
          FROM tenants
          WHERE (settings->'notifications'->>'rebookReminderDays') ~ '^[0-9]+$'
            AND (settings->'notifications'->>'rebookReminderDays')::int > 0
        ),
        last_visit AS (
          SELECT b.tenant_id, b.customer_id, max(b.starts_at) AS at
          FROM bookings b
          JOIN t ON t.id = b.tenant_id
          WHERE b.customer_id IS NOT NULL
            AND b.status IN ('completed', 'confirmed')
            AND b.starts_at < now()
          GROUP BY b.tenant_id, b.customer_id
        )
        INSERT INTO notifications
          (tenant_id, channel, template_code, recipient, subject, body, status, scheduled_at, metadata)
        SELECT
          c.tenant_id, 'email', 'rebook', c.email,
          'Čas na další návštěvu – ' || t.name,
          'Dobrý den ' || c.first_name || E',\n\nod vaší poslední návštěvy v ' || t.name ||
            ' uplynulo ' || t.days || E' dní. Rezervujte si další termín:\n' ||
            ${widget} || '/' || t.slug || E'\n\nTěšíme se na vás.',
          'pending', now(),
          jsonb_build_object('kind', 'rebook', 'customerId', c.id::text,
                             'lastVisitAt', lv.at)
        FROM last_visit lv
        JOIN t ON t.id = lv.tenant_id
        JOIN customers c ON c.id = lv.customer_id
        WHERE lv.at <= now() - make_interval(days => t.days)
          AND lv.at > now() - make_interval(days => t.days + ${CATCH_UP_DAYS})
          AND c.marketing_opt_in = true
          AND c.is_active = true
          AND c.deleted_at IS NULL
          AND c.email IS NOT NULL AND c.email <> ''
          AND NOT EXISTS (
            SELECT 1 FROM bookings f
            WHERE f.customer_id = c.id AND f.tenant_id = c.tenant_id
              AND f.starts_at >= now()
              AND f.status NOT IN ('cancelled', 'no_show')
          )
          AND NOT EXISTS (
            SELECT 1 FROM notifications n
            WHERE n.tenant_id = c.tenant_id
              AND n.metadata->>'kind' = 'rebook'
              AND n.metadata->>'customerId' = c.id::text
              AND n.created_at > lv.at
          )
        RETURNING id
      `);
    });

    const count = Array.isArray(rows) ? rows.length : 0;
    if (count > 0) {
      // eslint-disable-next-line no-console
      console.log(`[rebook] enqueued ${count} rebook invitation(s)`);
    }
  }
}
