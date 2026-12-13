// Čekací listina 1:1 služeb: když se v požadovaný den zruší rezervace
// (u zvoleného pracovníka, nebo u kohokoli, když zákazník nevybral), pošle
// se čekajícím zpráva s odkazem na widget. Každý záznam dostane zprávu jen
// jednou (status waiting → notified). Rozhoduje, kdo si termín zamluví první.

import { sql } from 'drizzle-orm';
import type { Database } from '../db.js';

export class WaitlistWorker {
  constructor(
    private readonly db: Database,
    /** Základ rezervačního widgetu (WIDGET_URL); odkaz = {widget}/{slug}. */
    private readonly widgetUrl = 'http://localhost:4004',
  ) {}

  async tick(): Promise<number> {
    const widget = this.widgetUrl.replace(/\/$/, '');
    const rows = await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.current_role', 'service', true)`);
      return tx.execute(sql`
        WITH freed AS (
          UPDATE booking_waitlist w
          SET status = 'notified', notified_at = now(), updated_at = now()
          FROM tenants t
          WHERE t.id = w.tenant_id
            AND w.status = 'waiting'
            AND w.desired_date >= (now() AT TIME ZONE t.timezone)::date
            AND EXISTS (
              SELECT 1 FROM bookings b
              WHERE b.tenant_id = w.tenant_id
                AND b.status = 'cancelled'
                AND b.cancelled_at > w.created_at
                AND b.starts_at > now()
                AND (b.starts_at AT TIME ZONE t.timezone)::date = w.desired_date
                AND (w.employee_id IS NULL OR b.employee_id = w.employee_id)
            )
          RETURNING w.id, w.tenant_id, w.service_id, w.customer_name, w.customer_email,
                    w.customer_phone, w.desired_date, t.name AS tenant_name, t.slug
        )
        INSERT INTO notifications
          (tenant_id, channel, template_code, recipient, subject, body, status, scheduled_at, metadata)
        SELECT
          f.tenant_id,
          CASE WHEN f.customer_email IS NOT NULL THEN 'email' ELSE 'sms' END,
          'waitlist_slot_free',
          coalesce(f.customer_email, f.customer_phone),
          'Uvolnil se termín – ' || f.tenant_name,
          CASE WHEN f.customer_email IS NOT NULL THEN
            'Dobrý den ' || split_part(f.customer_name, ' ', 1) ||
              E',\n\nv ' || f.tenant_name || ' se uvolnil termín na ' || s.name || ' dne ' ||
              to_char(f.desired_date, 'FMDD. FMMM. YYYY') ||
              E'. Rezervujte si ho, dokud je volný:\n' || ${widget} || '/' || f.slug ||
              E'\n\nTermín dostane ten, kdo se objedná první.'
          ELSE
            f.tenant_name || ': uvolnil se termin ' || to_char(f.desired_date, 'FMDD.FMMM.') ||
              '. Rezervace: ' || ${widget} || '/' || f.slug
          END,
          'pending', now(),
          jsonb_build_object('kind', 'waitlist', 'waitlistId', f.id::text)
        FROM freed f
        JOIN services s ON s.id = f.service_id
        WHERE coalesce(f.customer_email, f.customer_phone) IS NOT NULL
        RETURNING id
      `);
    });
    const count = Array.isArray(rows) ? rows.length : 0;
    if (count > 0) {
      // eslint-disable-next-line no-console
      console.log(`[waitlist] enqueued ${count} slot-free notification(s)`);
    }
    return count;
  }
}
