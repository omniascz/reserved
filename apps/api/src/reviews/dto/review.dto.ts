import { z } from 'zod';

// Sprint 10.6 — recenze.

export const SubmitReviewSchema = z.object({
  bookingId: z.string().uuid(),
  /** Ověření, že recenzi píše skutečně zákazník dané rezervace. */
  customerEmail: z.string().email().max(255),
  rating: z.number().int().min(1).max(5),
  comment: z.string().max(2000).optional().nullable(),
});
export type SubmitReviewDto = z.infer<typeof SubmitReviewSchema>;

export const SubmitReviewByTokenSchema = z.object({
  rating: z.number().int().min(1).max(5),
  comment: z.string().max(2000).optional().nullable(),
});
export type SubmitReviewByTokenDto = z.infer<typeof SubmitReviewByTokenSchema>;

export const ReviewSettingsSchema = z.object({
  /** Recenze se ukážou hned (jinak čekají na schválení). */
  autoPublish: z.boolean().default(false),
  /** Odkaz „Napište nám recenzi" na Google (z Google profilu firmy). */
  googleReviewUrl: z.string().url().max(500).nullable().default(null),
  /** Od kolika hvězdiček nabídnout i hodnocení na Google. */
  googleBoostMinRating: z.number().int().min(1).max(5).default(4),
  /** Kolik hodin po dokončené návštěvě poslat žádost o hodnocení. 0 = neposílat. */
  requestAfterHours: z.number().int().min(0).max(336).default(0),
});
export type ReviewSettings = z.infer<typeof ReviewSettingsSchema>;

export const SetReviewVisibilitySchema = z.object({
  status: z.enum(['published', 'hidden']),
});
export type SetReviewVisibilityDto = z.infer<typeof SetReviewVisibilitySchema>;
