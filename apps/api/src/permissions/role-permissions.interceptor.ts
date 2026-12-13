// Doladění oprávnění rolí pracovník / recepce (nastavení salonu → Oprávnění).
// Jedno místo pro tři práva: zákaz měnit rezervace, jen vlastní kalendář a skryté
// kontakty klientů. Majitel a manažer mají vždy všechno.

import {
  ForbiddenException,
  Inject,
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import { and, eq, isNull } from 'drizzle-orm';
import { from, map, mergeMap, type Observable } from 'rxjs';
import { schema } from '@reserved/db';
import { serviceContext } from '@reserved/rls-multitenancy';
import { DbService } from '../db/db.service.js';
import { extractRolePermissions, type PermissionSet } from '../settings/settings.types.js';

const CONTACT_KEYS = new Set(['email', 'phone', 'customerEmail', 'customerPhone']);

/** Skryje kontakty klientů v odpovědi (rekurzivně). */
export function maskContacts(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(maskContacts);
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [
        k,
        CONTACT_KEYS.has(k) && typeof x === 'string' ? null : maskContacts(x),
      ]),
    );
  }
  return v;
}

@Injectable()
export class RolePermissionsInterceptor implements NestInterceptor {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const user = req.auth;
    if (!user || (user.role !== 'employee' && user.role !== 'receptionist')) return next.handle();
    const path = req.baseUrl.concat(req.path);
    const isBookings = path.includes('/admin/bookings');
    const isPos = path.includes('/admin/pos');
    return from(this.load(user.tenantId, user.sub, user.role)).pipe(
      mergeMap(({ perms, ownEmployeeId }) => {
        if (isPos && !perms.usePos) {
          throw new ForbiddenException({
            error: { code: 'PERMISSION_DENIED', message: 'Nemáte oprávnění k pokladně.' },
          });
        }
        if (isBookings && req.method !== 'GET' && !perms.manageBookings) {
          throw new ForbiddenException({
            error: { code: 'PERMISSION_DENIED', message: 'Nemáte oprávnění měnit rezervace.' },
          });
        }
        return next.handle().pipe(
          map((body) => {
            let out = body;
            if (isBookings && !perms.seeAllCalendars) out = this.onlyOwn(out, ownEmployeeId);
            return perms.seeClientContacts ? out : maskContacts(out);
          }),
        );
      }),
    );
  }

  /** Jen rezervace vlastního pracovníka (seznam se profiltruje, cizí detail = 403). */
  private onlyOwn(body: unknown, own: string | null): unknown {
    const data = (body as { data?: unknown } | null)?.data;
    const isBooking = (x: unknown): x is { employeeId: string | null } =>
      !!x && typeof x === 'object' && 'employeeId' in x && 'referenceCode' in x;
    if (Array.isArray(data)) {
      return {
        ...(body as object),
        data: data.filter((b) => !isBooking(b) || b.employeeId === own),
      };
    }
    if (isBooking(data) && data.employeeId !== own) {
      throw new ForbiddenException({
        error: { code: 'PERMISSION_DENIED', message: 'Vidíte jen svůj kalendář.' },
      });
    }
    return body;
  }

  private async load(
    tenantId: string,
    userId: string,
    role: 'employee' | 'receptionist',
  ): Promise<{ perms: PermissionSet; ownEmployeeId: string | null }> {
    return this.db.withRlsContext(serviceContext(tenantId), async (tx) => {
      const [t] = await tx
        .select({ settings: schema.tenants.settings })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId))
        .limit(1);
      const [e] = await tx
        .select({ id: schema.employees.id })
        .from(schema.employees)
        .where(
          and(
            eq(schema.employees.tenantId, tenantId),
            eq(schema.employees.userId, userId),
            isNull(schema.employees.deletedAt),
          ),
        )
        .limit(1);
      return { perms: extractRolePermissions(t?.settings)[role], ownEmployeeId: e?.id ?? null };
    });
  }
}
