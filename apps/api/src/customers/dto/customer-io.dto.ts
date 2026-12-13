import { z } from 'zod';

/** Jeden řádek importu (sloupce už namapované v prohlížeči). */
const ImportRowSchema = z.object({
  firstName: z.string().max(100),
  lastName: z.string().max(100).optional().nullable(),
  email: z.string().max(255).optional().nullable(),
  phone: z.string().max(32).optional().nullable(),
  dateOfBirth: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum narození ve tvaru RRRR-MM-DD.')
    .optional()
    .nullable(),
  note: z.string().max(5000).optional().nullable(),
  marketingOptIn: z.boolean().optional(),
});

export const ImportCustomersSchema = z.object({
  rows: z.array(ImportRowSchema).min(1).max(5000),
});
export type ImportCustomersDto = z.infer<typeof ImportCustomersSchema>;

export const MergeCustomersSchema = z.object({ duplicateId: z.string().uuid() });
export type MergeCustomersDto = z.infer<typeof MergeCustomersSchema>;
