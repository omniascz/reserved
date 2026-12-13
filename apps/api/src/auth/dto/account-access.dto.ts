import { z } from 'zod';

const PasswordSchema = z
  .string()
  .min(10, 'Heslo musí mít alespoň 10 znaků.')
  .max(128, 'Heslo nesmí být delší než 128 znaků.');

/** POST /auth/password-reset — žádost o odkaz pro nové heslo. */
export const PasswordResetRequestSchema = z.object({ email: z.string().email().max(255) });
export type PasswordResetRequestDto = z.infer<typeof PasswordResetRequestSchema>;

/** POST /auth/password-set — nastavení hesla z odkazu (obnova i pozvánka). */
export const PasswordSetSchema = z.object({
  token: z.string().regex(/^[0-9a-f]{64}$/, 'Neplatný odkaz.'),
  password: PasswordSchema,
});
export type PasswordSetDto = z.infer<typeof PasswordSetSchema>;

const TeamRole = z.enum(['manager', 'employee', 'receptionist']);

/** POST /admin/users — pozvánka člena týmu. */
export const InviteUserSchema = z.object({
  email: z.string().email().max(255),
  firstName: z.string().min(1).max(100),
  lastName: z.string().min(1).max(100),
  role: TeamRole,
  employeeId: z.string().uuid().nullable().optional(),
});
export type InviteUserDto = z.infer<typeof InviteUserSchema>;

/** PATCH /admin/users/:id */
export const UpdateUserSchema = z
  .object({
    role: TeamRole.optional(),
    isActive: z.boolean().optional(),
    employeeId: z.string().uuid().nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Nic ke změně.');
export type UpdateUserDto = z.infer<typeof UpdateUserSchema>;
