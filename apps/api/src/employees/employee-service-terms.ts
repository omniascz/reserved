import { and, eq } from 'drizzle-orm';
import { schema } from '@reserved/db';
import type { Database } from '../db/db.service.js';

/**
 * Délka a cena služby u konkrétního zaměstnance: vlastní hodnota z
 * employee_services (custom_duration_minutes / custom_price_hellers),
 * jinak hodnota služby.
 */
export async function employeeServiceTerms(
  tx: Database,
  employeeId: string | null,
  service: { id: string; durationMinutes: number; priceHellers: number },
): Promise<{ durationMinutes: number; priceHellers: number }> {
  if (!employeeId) {
    return { durationMinutes: service.durationMinutes, priceHellers: service.priceHellers };
  }
  const [row] = await tx
    .select({
      customDurationMinutes: schema.employeeServices.customDurationMinutes,
      customPriceHellers: schema.employeeServices.customPriceHellers,
    })
    .from(schema.employeeServices)
    .where(
      and(
        eq(schema.employeeServices.employeeId, employeeId),
        eq(schema.employeeServices.serviceId, service.id),
      ),
    )
    .limit(1);
  return {
    durationMinutes: row?.customDurationMinutes ?? service.durationMinutes,
    priceHellers: row?.customPriceHellers ?? service.priceHellers,
  };
}
