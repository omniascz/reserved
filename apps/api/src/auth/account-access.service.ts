// AccountAccessService — obnova zapomenutého hesla a pozvánky pro tým.
//
// Obojí jde přes tabulku `email_verifications` (stejně jako ověření e-mailu):
//   - surový token se neukládá, v DB je jen SHA-256 otisk,
//   - jednorázovost = `consumed_at`, platnost = `expires_at`.
// Pozvaný člověk si heslo nastaví sám — majitel ho nikdy nezná.

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { schema } from '@reserved/db';
import { serviceContext, type AppRole } from '@reserved/rls-multitenancy';
import { DbService, type Database } from '../db/db.service.js';
import { EmailService } from '../email/email.service.js';
import { hashPassword } from './password.js';

export const RESET_TTL_HOURS = 2;
export const INVITE_TTL_HOURS = 72;
const PURPOSES = ['password_reset', 'invite'] as const;
type Purpose = (typeof PURPOSES)[number];

/** Kdo smí spravovat účty týmu. */
const MANAGE_ROLES: AppRole[] = ['owner', 'manager'];

function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

export interface TeamUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: string;
  isActive: boolean;
  /** Heslo ještě nenastavené = pozvánka nepřijatá. */
  invitePending: boolean;
  lastLoginAt: Date | null;
  employeeId: string | null;
}

@Injectable()
export class AccountAccessService {
  private readonly logger = new Logger(AccountAccessService.name);

  constructor(
    @Inject(DbService) private readonly dbService: DbService,
    @Inject(EmailService) private readonly email: EmailService,
  ) {}

  private appUrl(): string {
    return process.env.APP_URL ?? 'http://localhost:4002';
  }

  private async issueToken(
    tenantId: string,
    userId: string,
    purpose: Purpose,
    ttlHours: number,
  ): Promise<string> {
    const raw = randomBytes(32).toString('hex');
    await this.dbService.withRlsContext(serviceContext(tenantId), async (tx) => {
      await tx.insert(schema.emailVerifications).values({
        tenantId,
        userId,
        purpose,
        tokenHash: sha256(raw),
        expiresAt: new Date(Date.now() + ttlHours * 3600_000),
      });
    });
    return raw;
  }

  /**
   * Žádost o obnovu hesla. Odpověď je vždy stejná — podle ní nesmí jít zjistit,
   * jestli účet s tímto e-mailem existuje.
   */
  async requestPasswordReset(tenantId: string, email: string): Promise<void> {
    const user = await this.dbService.withRlsContext(serviceContext(tenantId), async (tx) => {
      const [u] = await tx
        .select({
          id: schema.users.id,
          firstName: schema.users.firstName,
          lastName: schema.users.lastName,
          passwordHash: schema.users.passwordHash,
          tenantName: schema.tenants.name,
        })
        .from(schema.users)
        .innerJoin(schema.tenants, eq(schema.tenants.id, schema.users.tenantId))
        .where(
          and(
            eq(schema.users.tenantId, tenantId),
            eq(schema.users.email, email),
            eq(schema.users.isActive, true),
            isNull(schema.users.deletedAt),
          ),
        )
        .limit(1);
      return u ?? null;
    });
    // Nepřijatá pozvánka nemá heslo — obnova by obešla pozvání; ať si nechá poslat pozvánku znovu.
    if (!user || !user.passwordHash) return;

    const token = await this.issueToken(tenantId, user.id, 'password_reset', RESET_TTL_HOURS);
    await this.email.enqueue({
      tenantId,
      templateCode: 'admin_password_reset',
      recipient: email,
      vars: {
        userName: `${user.firstName} ${user.lastName}`.trim(),
        tenantName: user.tenantName,
        resetUrl: `${this.appUrl()}/set-password?token=${token}`,
        expiresInHours: RESET_TTL_HOURS,
      },
    });
  }

  /**
   * Nastaví heslo podle tokenu z odkazu (obnova i přijetí pozvánky).
   * Běží bez tenanta — token je 32 náhodných bajtů, cizí uhodnout nejde.
   * Ruší všechna přihlášení uživatele (kdo znal staré heslo, je venku).
   */
  async setPasswordByToken(rawToken: string, password: string): Promise<{ email: string }> {
    const passwordHash = await hashPassword(password);
    return this.dbService.withRlsContext(serviceContext(), async (tx) => {
      const [row] = await tx
        .select()
        .from(schema.emailVerifications)
        .where(
          and(
            eq(schema.emailVerifications.tokenHash, sha256(rawToken)),
            inArray(schema.emailVerifications.purpose, [...PURPOSES]),
            isNull(schema.emailVerifications.consumedAt),
          ),
        )
        .limit(1);
      if (!row) {
        throw new NotFoundException({
          error: { code: 'TOKEN_INVALID', message: 'Odkaz je neplatný nebo už byl použit.' },
        });
      }
      if (row.expiresAt.getTime() < Date.now()) {
        throw new NotFoundException({
          error: {
            code: 'TOKEN_EXPIRED',
            message: 'Platnost odkazu vypršela. Nech si poslat nový.',
          },
        });
      }
      await tx
        .update(schema.emailVerifications)
        .set({ consumedAt: new Date() })
        .where(eq(schema.emailVerifications.id, row.id));

      const [user] = await tx
        .update(schema.users)
        .set({
          passwordHash,
          // Odkaz přišel e-mailem → adresa je tím ověřená.
          emailVerifiedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(and(eq(schema.users.id, row.userId), isNull(schema.users.deletedAt)))
        .returning({ email: schema.users.email });
      if (!user) {
        throw new NotFoundException({
          error: { code: 'USER_NOT_FOUND', message: 'Účet už neexistuje.' },
        });
      }
      await tx
        .update(schema.userSessions)
        .set({ isRevoked: true, revokedAt: new Date(), revokedReason: 'password_set' })
        .where(
          and(eq(schema.userSessions.userId, row.userId), eq(schema.userSessions.isRevoked, false)),
        );
      return { email: user.email };
    });
  }

  // ─── Tým: seznam, pozvánka, změny ────────────────────────────────────

  private assertCanManage(role: AppRole): void {
    if (!MANAGE_ROLES.includes(role)) {
      throw new ForbiddenException({
        error: { code: 'INSUFFICIENT_ROLE', message: 'Účty týmu spravuje majitel nebo manažer.' },
      });
    }
  }

  async listUsers(tenantId: string): Promise<TeamUser[]> {
    return this.dbService.withRlsContext(serviceContext(tenantId), async (tx) => {
      const rows = await tx
        .select({
          id: schema.users.id,
          email: schema.users.email,
          firstName: schema.users.firstName,
          lastName: schema.users.lastName,
          role: schema.users.role,
          isActive: schema.users.isActive,
          passwordHash: schema.users.passwordHash,
          lastLoginAt: schema.users.lastLoginAt,
          employeeId: schema.employees.id,
        })
        .from(schema.users)
        .leftJoin(
          schema.employees,
          and(eq(schema.employees.userId, schema.users.id), isNull(schema.employees.deletedAt)),
        )
        .where(and(eq(schema.users.tenantId, tenantId), isNull(schema.users.deletedAt)))
        .orderBy(asc(schema.users.createdAt));
      return rows.map(({ passwordHash, ...r }) => ({ ...r, invitePending: !passwordHash }));
    });
  }

  async invite(
    tenantId: string,
    actorRole: AppRole,
    dto: {
      email: string;
      firstName: string;
      lastName: string;
      role: 'manager' | 'employee' | 'receptionist';
      employeeId?: string | null;
    },
  ): Promise<TeamUser> {
    this.assertCanManage(actorRole);
    if (actorRole === 'manager' && dto.role === 'manager') {
      throw new ForbiddenException({
        error: { code: 'INSUFFICIENT_ROLE', message: 'Manažera může pozvat jen majitel.' },
      });
    }
    const email = dto.email;
    const created = await this.dbService.withRlsContext(serviceContext(tenantId), async (tx) => {
      const [exists] = await tx
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(and(eq(schema.users.tenantId, tenantId), eq(schema.users.email, email)))
        .limit(1);
      if (exists) {
        throw new ConflictException({
          error: { code: 'USER_EXISTS', message: 'Účet s tímto e-mailem už existuje.' },
        });
      }
      const [user] = await tx
        .insert(schema.users)
        .values({
          tenantId,
          email,
          passwordHash: null,
          firstName: dto.firstName,
          lastName: dto.lastName,
          role: dto.role,
          isActive: true,
        })
        .returning({ id: schema.users.id });
      if (!user) throw new Error('Insert users failed');
      if (dto.employeeId) await this.linkEmployee(tx, tenantId, user.id, dto.employeeId);
      const [t] = await tx
        .select({ name: schema.tenants.name })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId))
        .limit(1);
      return { userId: user.id, tenantName: t?.name ?? '' };
    });

    await this.sendInvite(tenantId, created.userId, email, dto.firstName, created.tenantName);
    const all = await this.listUsers(tenantId);
    return all.find((u) => u.id === created.userId)!;
  }

  async resendInvite(tenantId: string, actorRole: AppRole, userId: string): Promise<void> {
    this.assertCanManage(actorRole);
    const user = (await this.listUsers(tenantId)).find((u) => u.id === userId);
    if (!user) {
      throw new NotFoundException({
        error: { code: 'USER_NOT_FOUND', message: 'Účet nenalezen.' },
      });
    }
    if (!user.invitePending) {
      throw new BadRequestException({
        error: { code: 'INVITE_ACCEPTED', message: 'Pozvánka už je přijatá.' },
      });
    }
    const tenantName = await this.dbService.withRlsContext(serviceContext(tenantId), async (tx) => {
      const [t] = await tx
        .select({ name: schema.tenants.name })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId))
        .limit(1);
      return t?.name ?? '';
    });
    await this.sendInvite(tenantId, userId, user.email, user.firstName, tenantName);
  }

  private async sendInvite(
    tenantId: string,
    userId: string,
    email: string,
    firstName: string,
    tenantName: string,
  ): Promise<void> {
    const token = await this.issueToken(tenantId, userId, 'invite', INVITE_TTL_HOURS);
    const res = await this.email.enqueue({
      tenantId,
      templateCode: 'admin_team_invite',
      recipient: email,
      vars: {
        userName: firstName,
        tenantName,
        inviteUrl: `${this.appUrl()}/set-password?token=${token}&invite=1`,
        expiresInHours: INVITE_TTL_HOURS,
      },
    });
    if (res.status !== 'sent') {
      this.logger.warn(`Pozvánku pro ${email} se nepodařilo odeslat (stav ${res.status}).`);
    }
  }

  async updateUser(
    tenantId: string,
    actorId: string,
    actorRole: AppRole,
    userId: string,
    dto: {
      role?: 'manager' | 'employee' | 'receptionist';
      isActive?: boolean;
      employeeId?: string | null;
    },
  ): Promise<TeamUser> {
    this.assertCanManage(actorRole);
    await this.dbService.withRlsContext(serviceContext(tenantId), async (tx) => {
      const [user] = await tx
        .select({ id: schema.users.id, role: schema.users.role })
        .from(schema.users)
        .where(
          and(
            eq(schema.users.id, userId),
            eq(schema.users.tenantId, tenantId),
            isNull(schema.users.deletedAt),
          ),
        )
        .limit(1);
      if (!user) {
        throw new NotFoundException({
          error: { code: 'USER_NOT_FOUND', message: 'Účet nenalezen.' },
        });
      }
      if (user.role === 'owner' && (dto.role !== undefined || dto.isActive === false)) {
        throw new ForbiddenException({
          error: { code: 'OWNER_PROTECTED', message: 'Majiteli nejde změnit roli ani ho vypnout.' },
        });
      }
      if (userId === actorId && dto.isActive === false) {
        throw new BadRequestException({
          error: { code: 'CANNOT_DISABLE_SELF', message: 'Sám sebe vypnout nejde.' },
        });
      }
      if (actorRole === 'manager' && (user.role === 'manager' || dto.role === 'manager')) {
        throw new ForbiddenException({
          error: { code: 'INSUFFICIENT_ROLE', message: 'Manažery spravuje jen majitel.' },
        });
      }
      const set: Partial<typeof schema.users.$inferInsert> = { updatedAt: new Date() };
      if (dto.role !== undefined) set.role = dto.role;
      if (dto.isActive !== undefined) set.isActive = dto.isActive;
      await tx.update(schema.users).set(set).where(eq(schema.users.id, userId));
      if (dto.isActive === false) {
        await tx
          .update(schema.userSessions)
          .set({ isRevoked: true, revokedAt: new Date(), revokedReason: 'user_disabled' })
          .where(
            and(eq(schema.userSessions.userId, userId), eq(schema.userSessions.isRevoked, false)),
          );
      }
      if (dto.employeeId !== undefined) {
        await tx
          .update(schema.employees)
          .set({ userId: null, updatedAt: new Date() })
          .where(and(eq(schema.employees.tenantId, tenantId), eq(schema.employees.userId, userId)));
        if (dto.employeeId) await this.linkEmployee(tx, tenantId, userId, dto.employeeId);
      }
    });
    return (await this.listUsers(tenantId)).find((u) => u.id === userId)!;
  }

  private async linkEmployee(
    tx: Database,
    tenantId: string,
    userId: string,
    employeeId: string,
  ): Promise<void> {
    const [emp] = await tx
      .update(schema.employees)
      .set({ userId, updatedAt: new Date() })
      .where(
        and(
          eq(schema.employees.id, employeeId),
          eq(schema.employees.tenantId, tenantId),
          isNull(schema.employees.deletedAt),
        ),
      )
      .returning({ id: schema.employees.id });
    if (!emp) {
      throw new NotFoundException({
        error: { code: 'EMPLOYEE_NOT_FOUND', message: 'Pracovník nenalezen.' },
      });
    }
  }
}
