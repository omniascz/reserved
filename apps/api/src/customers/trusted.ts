// Důvěryhodný klient (Booksy „Trusted Client“): neplatí zálohu ani storno
// poplatek. Člen rodiny dědí důvěru po hlavním klientovi.

import { sql } from 'drizzle-orm';

export async function isTrustedCustomer(
  tx: { execute: (q: ReturnType<typeof sql>) => Promise<unknown> },
  customerId: string | null | undefined,
): Promise<boolean> {
  if (!customerId) return false;
  const rows = (await tx.execute(sql`
    SELECT (c.trusted OR coalesce(p.trusted, false)) AS trusted
      FROM customers c LEFT JOIN customers p ON p.id = c.parent_customer_id
     WHERE c.id = ${customerId}`)) as Array<{ trusted: boolean }>;
  return rows[0]?.trusted === true;
}
