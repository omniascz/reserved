// Dvoufázové přihlášení (TOTP) pro účet přihlášeného uživatele administrace:
// stav, založení klíče, zapnutí po ověření kódu, vypnutí (heslo + kód).

import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { schema } from '@reserved/db';
import { DbService } from '../db/db.service.js';
import { CurrentUser } from './decorators/current-user.decorator.js';
import type { AccessTokenPayload } from './auth.types.js';
import { verifyPassword } from './password.js';
import { generateTotpSecret, otpauthUrl, verifyTotp } from './totp.js';
import { ZodValidationPipe } from './zod-validation.pipe.js';

const CodeSchema = z.object({ code: z.string().min(6).max(10) });
const DisableSchema = z.object({
  password: z.string().min(1).max(128),
  code: z.string().min(6).max(10),
});
const LIMIT = { short: { limit: 10, ttl: 60_000 } };

@Controller('auth/2fa')
export class TwoFactorController {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  private async user(u: AccessTokenPayload) {
    const [row] = await this.db.withRlsContext(
      { tenantId: u.tenantId, userId: u.sub, role: u.role },
      (tx) => tx.select().from(schema.users).where(eq(schema.users.id, u.sub)).limit(1),
    );
    if (!row)
      throw new UnauthorizedException({
        error: { code: 'UNAUTHORIZED', message: 'Neplatné přihlášení.' },
      });
    return row;
  }

  private async save(
    u: AccessTokenPayload,
    set: { twoFactorSecret: string | null; twoFactorEnabled: boolean },
  ) {
    await this.db.withRlsContext({ tenantId: u.tenantId, userId: u.sub, role: u.role }, (tx) =>
      tx.update(schema.users).set(set).where(eq(schema.users.id, u.sub)),
    );
  }

  @Get()
  async status(@CurrentUser() u: AccessTokenPayload) {
    const row = await this.user(u);
    return { data: { enabled: row.twoFactorEnabled } };
  }

  /** Nový klíč (zatím nezapnutý) — uživatel ho přidá do aplikace a potvrdí kódem. */
  @Post('setup')
  @HttpCode(200)
  @Throttle(LIMIT)
  async setup(@CurrentUser() u: AccessTokenPayload) {
    const row = await this.user(u);
    if (row.twoFactorEnabled) {
      throw new BadRequestException({
        error: { code: 'TOTP_ALREADY_ENABLED', message: '2FA už je zapnuté.' },
      });
    }
    const secret = generateTotpSecret();
    await this.save(u, { twoFactorSecret: secret, twoFactorEnabled: false });
    return { data: { secret, otpauthUrl: otpauthUrl(secret, row.email, 'Reserved') } };
  }

  @Post('enable')
  @HttpCode(200)
  @Throttle(LIMIT)
  async enable(
    @CurrentUser() u: AccessTokenPayload,
    @Body(new ZodValidationPipe(CodeSchema)) dto: z.infer<typeof CodeSchema>,
  ) {
    const row = await this.user(u);
    if (!row.twoFactorSecret || row.twoFactorEnabled) {
      throw new BadRequestException({
        error: { code: 'TOTP_NOT_PENDING', message: 'Nejdřív založte klíč.' },
      });
    }
    if (!verifyTotp(row.twoFactorSecret, dto.code)) {
      throw new BadRequestException({
        error: { code: 'INVALID_TOTP', message: 'Špatný ověřovací kód.' },
      });
    }
    await this.save(u, { twoFactorSecret: row.twoFactorSecret, twoFactorEnabled: true });
    return { data: { enabled: true } };
  }

  @Post('disable')
  @HttpCode(200)
  @Throttle(LIMIT)
  async disable(
    @CurrentUser() u: AccessTokenPayload,
    @Body(new ZodValidationPipe(DisableSchema)) dto: z.infer<typeof DisableSchema>,
  ) {
    const row = await this.user(u);
    const okPassword = row.passwordHash
      ? await verifyPassword(row.passwordHash, dto.password)
      : false;
    if (
      !row.twoFactorEnabled ||
      !row.twoFactorSecret ||
      !okPassword ||
      !verifyTotp(row.twoFactorSecret, dto.code)
    ) {
      throw new BadRequestException({
        error: { code: 'INVALID_TOTP', message: 'Špatné heslo nebo kód.' },
      });
    }
    await this.save(u, { twoFactorSecret: null, twoFactorEnabled: false });
    return { data: { enabled: false } };
  }
}
