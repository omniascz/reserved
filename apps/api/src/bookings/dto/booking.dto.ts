import { z } from 'zod';

const CZ_PHONE = /^\+?[\d\s\-()]{7,20}$/;

/** Kontakt: stačí e-mail, nebo telefon (barbershop — rezervace po telefonu). */
const emailOrPhone = (d: { customerEmail?: string | null; customerPhone?: string | null }) =>
  Boolean(d.customerEmail || d.customerPhone);
const EMAIL_OR_PHONE = {
  message: 'Vyplňte e-mail, nebo telefon.',
  path: ['customerEmail'],
};

export const ConfirmBookingSchema = z
  .object({
    /** Token z předchozího POST /holds. */
    sessionToken: z.string().min(32).max(64),
    /** Jméno zákazníka — pro audit zůstává i kdyby smazal účet. */
    customerName: z.string().min(2).max(200),
    customerEmail: z.string().email().max(255).optional().nullable(),
    customerPhone: z.string().regex(CZ_PHONE).optional().nullable(),
    /** Volitelná poznámka klienta. */
    customerNote: z.string().max(2000).optional().nullable(),
    /** Souhlas s novinkami a nabídkami zaškrtnutý ve widgetu (false = beze změny). */
    marketingOptIn: z.boolean().default(false),
    /** Slevový kód z widgetu (neplatný → 400 PROMO_INVALID). */
    promoCode: z.string().trim().max(40).optional().nullable(),
    /** Volitelně přihlášený customer (z customer JWT). Zatím vždy null. */
    customerUserId: z.string().uuid().optional().nullable(),
    /** Rezervace pro člena rodiny / kamaráda (kontakt zůstává objednavatele). */
    forPerson: z
      .object({
        name: z.string().trim().min(2).max(200),
        relation: z.enum(['child', 'partner', 'parent', 'friend', 'other']),
      })
      .optional()
      .nullable(),
    /** Adresa klienta u služby s výjezdem. */
    visitAddress: z.string().trim().min(5).max(300).optional().nullable(),
  })
  .refine(emailOrPhone, EMAIL_OR_PHONE);
export type ConfirmBookingDto = z.infer<typeof ConfirmBookingSchema>;

// ─── Admin DTOs ────────────────────────────────────────────────────────

/** Hromadná rezervace 2–10 lidí na stejnou službu a čas (zakládá jen salon). */
export const AdminGroupBookingSchema = z
  .object({
    serviceId: z.string().uuid(),
    startsAt: z.string().datetime(),
    /** Objednavatel — dostane jedno shrnutí za celou skupinu. */
    organizerName: z.string().min(2).max(200),
    organizerEmail: z.string().email().max(255).optional().nullable(),
    organizerPhone: z.string().regex(CZ_PHONE).optional().nullable(),
    people: z
      .array(z.object({ name: z.string().trim().min(1).max(200), employeeId: z.string().uuid() }))
      .min(2)
      .max(10),
    note: z.string().max(2000).optional().nullable(),
  })
  .refine((d) => !!d.organizerEmail || !!d.organizerPhone, {
    message: 'Zadejte e-mail nebo telefon objednavatele.',
  });
export type AdminGroupBookingDto = z.infer<typeof AdminGroupBookingSchema>;

export const AdminCreateBookingSchema = z
  .object({
    serviceId: z.string().uuid(),
    employeeId: z.string().uuid(),
    branchId: z.string().uuid().optional(),
    customerName: z.string().min(2).max(200),
    customerEmail: z.string().email().max(255).optional().nullable(),
    customerPhone: z.string().regex(CZ_PHONE).optional().nullable(),
    startsAt: z.string().datetime(),
    /** Délka této rezervace v minutách; bez ní podle zaměstnance / služby. */
    durationMinutes: z.number().int().min(5).max(1440).optional(),
    customerNote: z.string().max(2000).optional().nullable(),
    internalNote: z.string().max(2000).optional().nullable(),
    /** Skipnout email confirmation (admin např. volá telefonicky). */
    skipEmail: z.boolean().default(false),
    /** Motor 1 (10.21): zdroje, které rezervace zamkne (místnost, technika…). */
    resourceIds: z.array(z.string().uuid()).max(20).default([]),
    /** Zákazník z ulice (bez objednání): kontakt nepovinný, karta zákazníka se nezakládá. */
    walkIn: z.boolean().default(false),
    /** Doplňky služby (prodlouží délku a přičtou cenu, pokud nejsou zadané ručně). */
    addonIds: z.array(z.string().uuid()).max(10).optional(),
    /** Varianta služby (jinak základní délka a cena). */
    variantId: z.string().uuid().optional().nullable(),
    /** Ručně zadaná cena v haléřích (jinak podle ceníku / holiče). */
    priceHellers: z.number().int().min(0).max(100_000_000).optional(),
  })
  .refine((d) => d.walkIn || emailOrPhone(d), EMAIL_OR_PHONE);
export type AdminCreateBookingDto = z.infer<typeof AdminCreateBookingSchema>;

/** Úprava rezervace z detailu v kalendáři (cena, poznámka, příchod zákazníka). */
export const UpdateBookingDetailsSchema = z
  .object({
    priceHellers: z.number().int().min(0).max(100_000_000).optional(),
    internalNote: z.string().max(2000).nullable().optional(),
    /** true = zákazník dorazil (čeká na křesle), false = zrušit značku. */
    arrived: z.boolean().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, 'Nic ke změně.');
export type UpdateBookingDetailsDto = z.infer<typeof UpdateBookingDetailsSchema>;

export const CancelBookingSchema = z.object({
  reason: z.string().max(500).optional().nullable(),
  /** Odeslat notifikaci klientovi? */
  notifyCustomer: z.boolean().default(true),
});
export type CancelBookingDto = z.infer<typeof CancelBookingSchema>;

export const RescheduleBookingSchema = z.object({
  /** Nový čas začátku. */
  newStartsAt: z.string().datetime(),
  /** Volitelně i nový zaměstnanec (přiřazení jiné kapacitě). */
  newEmployeeId: z.string().uuid().optional(),
  /** Nová délka rezervace v minutách; bez ní zůstává dosavadní. */
  newDurationMinutes: z.number().int().min(5).max(1440).optional(),
  reason: z.string().max(500).optional().nullable(),
  notifyCustomer: z.boolean().default(true),
});
export type RescheduleBookingDto = z.infer<typeof RescheduleBookingSchema>;
