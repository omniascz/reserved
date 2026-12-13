import { z } from 'zod';
import { serviceArchetypes } from '../archetypes.js';

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export const CreateServiceCategorySchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(2000).optional().nullable(),
  color: z.string().regex(HEX_COLOR, 'Color musí být ve formátu #RRGGBB').optional().nullable(),
  icon: z.string().max(50).optional().nullable(),
  sortOrder: z.number().int().nonnegative().default(0),
});
export type CreateServiceCategoryDto = z.infer<typeof CreateServiceCategorySchema>;

export const UpdateServiceCategorySchema = CreateServiceCategorySchema.partial().extend({
  isActive: z.boolean().optional(),
});
export type UpdateServiceCategoryDto = z.infer<typeof UpdateServiceCategorySchema>;

// ─── Service ────────────────────────────────────────────────────────────

export const CreateServiceSchema = z.object({
  categoryId: z.string().uuid().optional().nullable(),
  name: z.string().min(1).max(200),
  description: z.string().max(5000).optional().nullable(),
  /** V minutách. */
  durationMinutes: z.number().int().min(5).max(1440),
  bufferAfterMinutes: z.number().int().min(0).max(240).default(0),
  bufferBeforeMinutes: z.number().int().min(0).max(240).default(0),
  /** V haléřích (1 Kč = 100 haléřů). */
  priceHellers: z.number().int().nonnegative(),
  currency: z.enum(['CZK', 'EUR', 'USD']).default('CZK'),
  color: z.string().regex(HEX_COLOR).optional().nullable(),
  imageUrl: z.string().url().optional().nullable(),
  isPublic: z.boolean().default(true),
  /** 0–100, NULL = bez zálohy. */
  depositPercent: z.number().int().min(0).max(100).optional().nullable(),
  /** Max. počet účastníků. Když není zadáno, odvodí se z archetypu (jinak 1). */
  capacity: z.number().int().min(1).max(500).optional(),
  /** Archetyp služby (sprint 10.1) — nastaví defaulty (kapacitu) a typ flow. */
  archetype: z.enum(serviceArchetypes).optional().nullable(),
  sortOrder: z.number().int().nonnegative().default(0),
  /** Online služba (videohovor) — bookings dostane meeting URL. */
  isOnline: z.boolean().default(false),
  /** Default URL (např. Zoom room) — kopíruje se do booking.onlineMeetingUrl. */
  defaultOnlineMeetingUrl: z.string().url().max(2000).optional().nullable(),
  /** Zobrazení ceny: pevná, „od“ (konečná se určí na místě), zdarma. */
  priceType: z.enum(['fixed', 'from', 'free']).optional(),
  /** Kdy jde službu rezervovat (ISO dny 1–7, čas HH:MM). null = kdykoli v pracovní době. */
  bookingWindow: z
    .object({
      days: z.array(z.number().int().min(1).max(7)).max(7),
      from: z.string().regex(/^\d{2}:\d{2}$/),
      to: z.string().regex(/^\d{2}:\d{2}$/),
    })
    .refine((w) => w.from < w.to, 'Čas „od“ musí být před „do“.')
    .nullable()
    .optional(),
  /** Varianty (např. krátké / dlouhé vlasy): vlastní délka a cena; zákazník jednu vybere. */
  variants: z
    .array(
      z.object({
        id: z.string().uuid().optional(),
        name: z.string().trim().min(1).max(100),
        durationMinutes: z.number().int().min(5).max(720),
        priceHellers: z.number().int().min(0).max(100_000_000),
      }),
    )
    .max(10)
    .nullable()
    .optional(),
  /** Výjezd ke klientovi: služba se dělá na adrese klienta, za cestu pevný poplatek. */
  mobile: z
    .object({
      enabled: z.boolean(),
      travelFeeHellers: z.number().int().min(0).max(10_000_000),
      /** Kam salon jezdí (zobrazí se klientovi), např. „Praha 1–10“. */
      areaNote: z.string().trim().max(200).nullable().optional(),
    })
    .nullable()
    .optional(),
});
export type CreateServiceDto = z.infer<typeof CreateServiceSchema>;

export const UpdateServiceSchema = CreateServiceSchema.partial().extend({
  isActive: z.boolean().optional(),
});
export type UpdateServiceDto = z.infer<typeof UpdateServiceSchema>;
