// Žádost o hodnocení po návštěvě. Gate: tenant má settings.reviews.
// requestAfterHours > 0. Jde jen jednou na rezervaci (dokončenou, s e-mailem,
// zatím bez recenze). Odkaz nese náhodný token (metadata.reviewToken), ne
// e-mail — stránka recenze podle něj najde rezervaci. Okno 3 dny brání
// rozeslání žádostí ke všem starým návštěvám při zapnutí.

import { sql } from 'drizzle-orm';
import type { Database } from '../db.js';

const CATCH_UP_HOURS = 72;

export class ReviewRequestsWorker {
  constructor(
    private readonly db: Database,
    /** Základ portálu (PORTAL_URL); odkaz = {portal}/recenze/{slug}/{token}. */
    private readonly portalUrl = 'http://localhost:4003',
  ) {}

  async tick(): Promise<number> {
    const portal = this.portalUrl.replace(/\/$/, '');
    const rows = await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.current_role', 'service', true)`);
      return tx.execute(sql`
        WITH t AS (
          SELECT id, name, slug,
                 (settings->'reviews'->>'requestAfterHours')::int AS hours
          FROM tenants
          WHERE (settings->'reviews'->>'requestAfterHours') ~ '^[0-9]+$'
            AND (settings->'reviews'->>'requestAfterHours')::int > 0
        ),
        due AS (
          SELECT b.id AS booking_id, b.tenant_id, b.customer_email, b.customer_name,
                 b.customer_id, t.name AS tenant_name, t.slug,
                 gen_random_uuid()::text AS tok
          FROM bookings b
          JOIN t ON t.id = b.tenant_id
          WHERE b.status = 'completed'
            AND b.ends_at <= now() - make_interval(hours => t.hours)
            AND b.ends_at > now() - make_interval(hours => t.hours + ${CATCH_UP_HOURS})
            AND b.customer_email IS NOT NULL AND b.customer_email <> ''
            AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.booking_id = b.id)
            AND NOT EXISTS (
              SELECT 1 FROM notifications n
              WHERE n.tenant_id = b.tenant_id
                AND n.metadata->>'kind' = 'review_request'
                AND n.metadata->>'bookingId' = b.id::text
            )
        )
        INSERT INTO notifications
          (tenant_id, related_booking_id, channel, template_code, recipient, subject, body, status, scheduled_at, metadata)
        SELECT
          d.tenant_id, d.booking_id, 'email', 'review_request', d.customer_email,
          'Jak jste byli spokojeni? – ' || d.tenant_name,
          'Dobrý den ' || split_part(d.customer_name, ' ', 1) ||
            E',\n\nděkujeme za návštěvu v ' || d.tenant_name ||
            E'. Budeme rádi, když nám dáte vědět, jak jste byli spokojeni – zabere to 30 sekund:\n' ||
            ${portal} || '/recenze/' || d.slug || '/' || d.tok || E'\n\nDěkujeme.',
          'pending', now(),
          jsonb_build_object('kind', 'review_request', 'bookingId', d.booking_id::text,
                             'customerId', d.customer_id::text, 'reviewToken', d.tok)
        FROM due d
        RETURNING id
      `);
    });
    const count = Array.isArray(rows) ? rows.length : 0;
    if (count > 0) {
      // eslint-disable-next-line no-console
      console.log(`[review-requests] enqueued ${count} review request(s)`);
    }
    return count;
  }
}
