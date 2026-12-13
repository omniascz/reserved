// Fotky klienta z návštěvy (před/po). Ukládají se do DB pod RLS a vydávají jen
// přihlášenému personálu salonu — žádná veřejná adresa (fotky osob = citlivé údaje).

import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { schema } from '@reserved/db';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { ZodValidationPipe } from '../auth/zod-validation.pipe.js';
import { DbService } from '../db/db.service.js';

const MAX_BYTES = 1_200_000;
const MAGIC: Record<string, (b: Buffer) => boolean> = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) =>
    b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (b) =>
    b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP',
};

const UploadSchema = z.object({
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  dataBase64: z
    .string()
    .min(10)
    .max(Math.ceil((MAX_BYTES * 4) / 3) + 4),
  note: z.string().max(500).optional().nullable(),
});

@Controller('admin')
export class ClientPhotosController {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  private ctx(u: AccessTokenPayload) {
    return { tenantId: u.tenantId, userId: u.sub, role: u.role };
  }

  @Get('bookings/:bookingId/photos')
  async list(
    @CurrentUser() u: AccessTokenPayload,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
  ) {
    const data = await this.db.withRlsContext(this.ctx(u), (tx) =>
      tx
        .select({
          id: schema.clientPhotos.id,
          contentType: schema.clientPhotos.contentType,
          sizeBytes: schema.clientPhotos.sizeBytes,
          note: schema.clientPhotos.note,
          createdAt: schema.clientPhotos.createdAt,
        })
        .from(schema.clientPhotos)
        .where(
          and(
            eq(schema.clientPhotos.tenantId, u.tenantId),
            eq(schema.clientPhotos.bookingId, bookingId),
          ),
        )
        .orderBy(desc(schema.clientPhotos.createdAt)),
    );
    return { data };
  }

  @Post('bookings/:bookingId/photos')
  @HttpCode(201)
  async upload(
    @CurrentUser() u: AccessTokenPayload,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body(new ZodValidationPipe(UploadSchema)) dto: z.infer<typeof UploadSchema>,
  ) {
    const buf = Buffer.from(dto.dataBase64, 'base64');
    if (buf.length === 0 || buf.length > MAX_BYTES || !MAGIC[dto.contentType]!(buf)) {
      throw new BadRequestException({
        error: { code: 'PHOTO_INVALID', message: 'Fotka musí být JPEG, PNG nebo WebP do 1,2 MB.' },
      });
    }
    const row = await this.db.withRlsContext(this.ctx(u), async (tx) => {
      const [b] = await tx
        .select({ customerId: schema.bookings.customerId })
        .from(schema.bookings)
        .where(and(eq(schema.bookings.id, bookingId), eq(schema.bookings.tenantId, u.tenantId)))
        .limit(1);
      if (!b) {
        throw new NotFoundException({
          error: { code: 'BOOKING_NOT_FOUND', message: 'Rezervace nenalezena.' },
        });
      }
      const [r] = await tx
        .insert(schema.clientPhotos)
        .values({
          tenantId: u.tenantId,
          bookingId,
          customerId: b.customerId,
          contentType: dto.contentType,
          sizeBytes: buf.length,
          data: buf,
          note: dto.note ?? null,
          createdBy: u.sub,
        })
        .returning({ id: schema.clientPhotos.id, createdAt: schema.clientPhotos.createdAt });
      return r!;
    });
    return {
      data: { ...row, contentType: dto.contentType, sizeBytes: buf.length, note: dto.note ?? null },
    };
  }

  /** Samotný obrázek — jen s přihlášením; prohlížeč ani proxy ho neukládají. */
  @Get('client-photos/:id')
  async get(
    @CurrentUser() u: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    const [p] = await this.db.withRlsContext(this.ctx(u), (tx) =>
      tx
        .select({ data: schema.clientPhotos.data, contentType: schema.clientPhotos.contentType })
        .from(schema.clientPhotos)
        .where(and(eq(schema.clientPhotos.id, id), eq(schema.clientPhotos.tenantId, u.tenantId)))
        .limit(1),
    );
    if (!p)
      throw new NotFoundException({ error: { code: 'NOT_FOUND', message: 'Fotka nenalezena.' } });
    res.setHeader('Content-Type', p.contentType);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(p.data);
  }

  @Delete('client-photos/:id')
  @HttpCode(204)
  async remove(@CurrentUser() u: AccessTokenPayload, @Param('id', ParseUUIDPipe) id: string) {
    const rows = await this.db.withRlsContext(this.ctx(u), (tx) =>
      tx
        .delete(schema.clientPhotos)
        .where(and(eq(schema.clientPhotos.id, id), eq(schema.clientPhotos.tenantId, u.tenantId)))
        .returning({ id: schema.clientPhotos.id }),
    );
    if (rows.length === 0)
      throw new NotFoundException({ error: { code: 'NOT_FOUND', message: 'Fotka nenalezena.' } });
  }
}
