// Booking rules — uloženo v tenants.settings JSONB pod klíčem `bookingRules`.
//
// Defaults pokrývají rozumný startovní scénář (60 dní dopředu, 2h před lekcí,
// 24h storno limit, 2h přesun limit).

import { z } from 'zod';

export const PerDayRescheduleRuleSchema = z.object({
  /** ISO weekday 1-7 jako string (pro JSON klíče). */
  fromDay: z.string().regex(/^[1-7]$/),
  /** Do kterého dne lze přesunout (1-7) nebo null = bez limitu. */
  toDay: z.union([z.string().regex(/^[1-7]$/), z.null()]),
});

export const BookingRulesSchema = z.object({
  /** Jak daleko dopředu se dá rezervovat. Default 60 dní. */
  maxDaysAhead: z.number().int().min(1).max(365).default(60),
  /** Nejpozději kolik hodin před lekcí. Default 2h. */
  minHoursBefore: z.number().min(0).max(168).default(2),
  /** Storno bez poplatku — kolik hodin před lekcí. Default 24h. */
  stornoLimitHours: z.number().min(0).max(168).default(24),
  /** Přesun lekce — kolik hodin předem. Default 2h. */
  presunLimitHours: z.number().min(0).max(168).default(2),
  /** Max. počet přesunů jedné rezervace zákazníkem. 0 = bez limitu (default). */
  maxReschedules: z.number().int().min(0).max(20).default(0),
  /** Per-day omezení přesunu (např. z pondělí jen do pátku). */
  perDayRescheduleRules: z.array(PerDayRescheduleRuleSchema).default([]),
  /** Slot interval v minutách (krok mezi nabízenými časy). Default 15. */
  slotIntervalMinutes: z.number().int().min(5).max(60).default(15),
  /**
   * Jeden trénink na celou pobočku v čase (sprint 10.20). Default false.
   * Když true: skupinové lekce (bez konkrétního přístroje) se v rámci jedné
   * pobočky nesmí časově překrývat. Vhodné pro EMS (sdílené stroje, 1 trénink
   * v čase). Fitko s více sály paralelně nechá false.
   */
  oneTrainingPerBranch: z.boolean().default(false),
  /**
   * Dynamická záloha dle no-show rizika (sprint 10.29). Default false.
   * Když true: záloha (deposit_percent služby) se vyžaduje JEN u rizikových
   * klientů (no-show level high); spolehliví platí bez zálohy. Diferenciátor.
   */
  dynamicDepositByRisk: z.boolean().default(false),
  /** Last-minute sleva: rezervace začínající do X hodin od teď (online). null = vypnuto. */
  lastMinute: z
    .object({
      hoursBefore: z.number().int().min(1).max(72),
      percent: z.number().int().min(1).max(90),
    })
    .nullable()
    .default(null),
  /**
   * Časové ceny online rezervací: příplatek (prémiové hodiny) nebo sleva
   * (šťastné hodiny, bleskový výprodej s rozsahem dat). Viz promo-codes/pricing.ts.
   */
  timePriceRules: z
    .array(
      z
        .object({
          kind: z.enum(['surcharge', 'discount']),
          name: z.string().trim().min(1).max(60),
          days: z.array(z.number().int().min(1).max(7)).max(7).default([]),
          from: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
          to: z.string().regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/),
          percent: z.number().int().min(1).max(90),
          serviceIds: z.array(z.string().uuid()).max(200).nullable().default(null),
          dateFrom: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .nullable()
            .default(null),
          dateTo: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .nullable()
            .default(null),
        })
        .refine((r) => r.from < r.to, { message: 'Čas „od“ musí být před „do“.' })
        .refine((r) => !r.dateFrom || !r.dateTo || r.dateFrom <= r.dateTo, {
          message: 'Datum „od“ musí být před „do“.',
        }),
    )
    .max(20)
    .default([]),
  /** Online rezervace čekají na ruční schválení salonem (stav „pending“). */
  requireApproval: z.boolean().default(false),
  /** Early bird sleva: rezervace aspoň X dní dopředu (online). null = vypnuto. */
  earlyBird: z
    .object({
      daysBefore: z.number().int().min(1).max(365),
      percent: z.number().int().min(1).max(90),
    })
    .nullable()
    .default(null),
});

export type BookingRules = z.infer<typeof BookingRulesSchema>;

export const DEFAULT_BOOKING_RULES: BookingRules = BookingRulesSchema.parse({});

/**
 * Z `tenants.settings` JSONB vytáhne validovaná pravidla; defaults pokud chybí.
 */
export function extractBookingRules(settings: unknown): BookingRules {
  if (!settings || typeof settings !== 'object') return DEFAULT_BOOKING_RULES;
  const obj = settings as Record<string, unknown>;
  const raw = obj.bookingRules;
  if (!raw) return DEFAULT_BOOKING_RULES;
  const result = BookingRulesSchema.safeParse(raw);
  if (!result.success) return DEFAULT_BOOKING_RULES;
  return result.data;
}

// ─── Notification settings ─────────────────────────────────────────────

export const NotificationSettingsSchema = z.object({
  /** Hodiny před začátkem rezervace, kdy poslat připomínku. 0 = vypnuto. Default 24. */
  reminderHoursBefore: z.number().min(0).max(168).default(24),
  /** Primární kanál pro připomínky. */
  primaryChannel: z.enum(['email', 'sms']).default('email'),
  /** Zda připomínat i přes SMS (pokud klient má telefon). */
  smsEnabled: z.boolean().default(false),
  /** Narozeninové přání zákazníkům se souhlasem s nabídkami (worker birthdays). */
  birthdayGreetings: z.boolean().default(false),
  /** „Čas na další návštěvu": kolik dní po poslední návštěvě poslat pozvánku. 0 = vypnuto. */
  rebookReminderDays: z.number().int().min(0).max(365).default(0),
});

export type NotificationSettings = z.infer<typeof NotificationSettingsSchema>;
export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = NotificationSettingsSchema.parse(
  {},
);

export function extractNotificationSettings(settings: unknown): NotificationSettings {
  if (!settings || typeof settings !== 'object') return DEFAULT_NOTIFICATION_SETTINGS;
  const obj = settings as Record<string, unknown>;
  const raw = obj.notifications;
  if (!raw) return DEFAULT_NOTIFICATION_SETTINGS;
  const result = NotificationSettingsSchema.safeParse(raw);
  if (!result.success) return DEFAULT_NOTIFICATION_SETTINGS;
  return result.data;
}

// ─── Doladění oprávnění rolí (Booksy mezera 15) ───────────────────────
// Výchozí hodnoty = dosavadní chování (nic se nezmění, dokud salon nepřepne).

const PermissionSetSchema = z.object({
  /** Vidí rezervace všech pracovníků (jinak jen své). */
  seeAllCalendars: z.boolean().default(true),
  /** Vidí e-mail a telefon klientů. */
  seeClientContacts: z.boolean().default(true),
  /** Smí zakládat, měnit a rušit rezervace. */
  manageBookings: z.boolean().default(true),
  /** Smí používat pokladnu (prodej, uzávěrka). Reporty a export smí stejně jen majitel/manažer. */
  usePos: z.boolean().default(true),
});
export type PermissionSet = z.infer<typeof PermissionSetSchema>;

export const RolePermissionsSchema = z.object({
  employee: PermissionSetSchema.default({}),
  receptionist: PermissionSetSchema.default({}),
});
export type RolePermissions = z.infer<typeof RolePermissionsSchema>;

export function extractRolePermissions(settings: unknown): RolePermissions {
  const raw = (settings as Record<string, unknown> | null)?.permissions ?? {};
  const r = RolePermissionsSchema.safeParse(raw);
  return r.success ? r.data : RolePermissionsSchema.parse({});
}

// ─── Loyalty settings (sprint 10.8) ────────────────────────────────────

export const LoyaltySettingsSchema = z.object({
  /** Zapnutý věrnostní program. Default vypnuto. */
  enabled: z.boolean().default(false),
  /** Kolik bodů klient získá za dokončenou rezervaci. 0 = nic. */
  pointsPerCompletedBooking: z.number().int().min(0).max(100000).default(0),
  /** Razítková karta: každá dokončená návštěva = razítko, plná karta = kód na odměnu. */
  stampCard: z
    .object({
      enabled: z.boolean().default(false),
      stampsRequired: z.number().int().min(2).max(50).default(10),
      /** Sleva odměny v % (100 = služba zdarma). */
      rewardPercent: z.number().int().min(1).max(100).default(100),
      /** Za které služby se razítko dává (prázdné = všechny). */
      serviceIds: z.array(z.string().uuid()).max(200).default([]),
    })
    .nullable()
    .default(null),
});
export type LoyaltySettings = z.infer<typeof LoyaltySettingsSchema>;
export const DEFAULT_LOYALTY_SETTINGS: LoyaltySettings = LoyaltySettingsSchema.parse({});

export function extractLoyaltySettings(settings: unknown): LoyaltySettings {
  if (!settings || typeof settings !== 'object') return DEFAULT_LOYALTY_SETTINGS;
  const obj = settings as Record<string, unknown>;
  const raw = obj.loyalty;
  if (!raw) return DEFAULT_LOYALTY_SETTINGS;
  const result = LoyaltySettingsSchema.safeParse(raw);
  if (!result.success) return DEFAULT_LOYALTY_SETTINGS;
  return result.data;
}

// ─── Platby (onboarding) ───────────────────────────────────────────────
// Provozovna, která bere jen hotovost (nebo terminál v místě), NEMÁ napojenou
// platební bránu a nikdy ji mít nebude. Bez tohohle příznaku by jí onboarding
// zůstal navždy nedokončený. Odpovídá volbě z onboarding wizardu
// „Zatím ne, budu platby řešit osobně" (reserved-docs/17_onboarding_flow.md).
export const PaymentSettingsSchema = z.object({
  /** Tenant vědomě nechce online platby — hotovost / terminál / QR na místě. */
  cashOnly: z.boolean().default(false),
});
export type PaymentSettings = z.infer<typeof PaymentSettingsSchema>;
export const DEFAULT_PAYMENT_SETTINGS: PaymentSettings = PaymentSettingsSchema.parse({});

export function extractPaymentSettings(settings: unknown): PaymentSettings {
  if (!settings || typeof settings !== 'object') return DEFAULT_PAYMENT_SETTINGS;
  const obj = settings as Record<string, unknown>;
  const raw = obj.payments;
  if (!raw) return DEFAULT_PAYMENT_SETTINGS;
  const result = PaymentSettingsSchema.safeParse(raw);
  if (!result.success) return DEFAULT_PAYMENT_SETTINGS;
  return result.data;
}

// ─── Meeting / video odkaz (sprint 10.14) ──────────────────────────────
// 'manual' = použij statické defaultOnlineMeetingUrl ze služby (beze změny).
// 'jitsi'  = automaticky vygeneruj odkaz na meet.jit.si (bez API klíče).
// 'zoom' / 'teams' = vyžadují propojení účtu (externí OAuth) — zatím placeholder.
export const meetingProviders = ['manual', 'jitsi', 'zoom', 'teams'] as const;
export const MeetingSettingsSchema = z.object({
  provider: z.enum(meetingProviders).default('manual'),
});
export type MeetingSettings = z.infer<typeof MeetingSettingsSchema>;
export const DEFAULT_MEETING_SETTINGS: MeetingSettings = MeetingSettingsSchema.parse({});

export function extractMeetingSettings(settings: unknown): MeetingSettings {
  if (!settings || typeof settings !== 'object') return DEFAULT_MEETING_SETTINGS;
  const obj = settings as Record<string, unknown>;
  const raw = obj.meeting;
  if (!raw) return DEFAULT_MEETING_SETTINGS;
  const result = MeetingSettingsSchema.safeParse(raw);
  if (!result.success) return DEFAULT_MEETING_SETTINGS;
  return result.data;
}

// ─── Dynamické ceny lekcí (sprint 10.39) ───────────────────────────────
// Cena lekce se upraví podle (a) off-peak hodin a (b) poptávky (fill rate).
export const DynamicPricingSchema = z.object({
  enabled: z.boolean().default(false),
  /** Off-peak okno (hodina v dni, UTC) — sleva mimo špičku. */
  offPeakStartHour: z.number().int().min(0).max(23).default(9),
  offPeakEndHour: z.number().int().min(0).max(23).default(15),
  offPeakDiscountPct: z.number().int().min(0).max(90).default(20),
  /** Vysoká poptávka: fill >= X % → přirážka. */
  highDemandFillPct: z.number().int().min(0).max(100).default(80),
  highDemandSurgePct: z.number().int().min(0).max(200).default(15),
  /** Nízká poptávka: fill <= X % → sleva (zaplnit prázdnou lekci). */
  lowDemandFillPct: z.number().int().min(0).max(100).default(20),
  lowDemandDiscountPct: z.number().int().min(0).max(90).default(15),
});
export type DynamicPricingSettings = z.infer<typeof DynamicPricingSchema>;
export const DEFAULT_DYNAMIC_PRICING: DynamicPricingSettings = DynamicPricingSchema.parse({});

export function extractDynamicPricing(settings: unknown): DynamicPricingSettings {
  if (!settings || typeof settings !== 'object') return DEFAULT_DYNAMIC_PRICING;
  const raw = (settings as Record<string, unknown>).dynamicPricing;
  if (!raw) return DEFAULT_DYNAMIC_PRICING;
  const result = DynamicPricingSchema.safeParse(raw);
  return result.success ? result.data : DEFAULT_DYNAMIC_PRICING;
}

/**
 * Spočítá dynamickou cenu lekce z bazické ceny, hodiny začátku (UTC) a
 * naplněnosti. Vrací upravenou cenu (v haléřích) + popis úprav. Čistá funkce.
 */
export function computeDynamicClassPrice(
  baseHellers: number,
  hourUtc: number,
  bookedCount: number,
  capacity: number,
  cfg: DynamicPricingSettings,
): { effectiveHellers: number; adjustments: string[] } {
  if (!cfg.enabled || baseHellers <= 0) {
    return { effectiveHellers: baseHellers, adjustments: [] };
  }
  let factor = 1;
  const adjustments: string[] = [];

  // Off-peak okno (ošetří i přechod přes půlnoc).
  const inOffPeak =
    cfg.offPeakStartHour <= cfg.offPeakEndHour
      ? hourUtc >= cfg.offPeakStartHour && hourUtc < cfg.offPeakEndHour
      : hourUtc >= cfg.offPeakStartHour || hourUtc < cfg.offPeakEndHour;
  if (inOffPeak && cfg.offPeakDiscountPct > 0) {
    factor *= 1 - cfg.offPeakDiscountPct / 100;
    adjustments.push(`off-peak -${cfg.offPeakDiscountPct}%`);
  }

  // Poptávka dle naplněnosti.
  const fillPct = capacity > 0 ? Math.round((bookedCount / capacity) * 100) : 0;
  if (fillPct >= cfg.highDemandFillPct && cfg.highDemandSurgePct > 0) {
    factor *= 1 + cfg.highDemandSurgePct / 100;
    adjustments.push(`vysoká poptávka +${cfg.highDemandSurgePct}%`);
  } else if (fillPct <= cfg.lowDemandFillPct && cfg.lowDemandDiscountPct > 0) {
    factor *= 1 - cfg.lowDemandDiscountPct / 100;
    adjustments.push(`nízká poptávka -${cfg.lowDemandDiscountPct}%`);
  }

  return { effectiveHellers: Math.max(0, Math.round(baseHellers * factor)), adjustments };
}
