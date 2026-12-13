// Sdílená provozovna (pronájem křesla): hostitel založí místo, další podniky se
// přidají kódem pozvánky. Jde napříč salony, proto service kontext + explicitní
// kontrola, kdo co smí (hostitel / člen).

import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import { schema } from '@reserved/db';
import { type AppRole, serviceContext } from '@reserved/rls-multitenancy';
import type { Database } from '../db/db.service.js';
import { DbService } from '../db/db.service.js';

const MANAGE_ROLES: AppRole[] = ['owner', 'manager'];
const code = (n: number) => randomBytes(n).toString('hex').toUpperCase();

function assertCanManage(role: AppRole) {
  if (!MANAGE_ROLES.includes(role)) {
    throw new ForbiddenException({
      error: { code: 'INSUFFICIENT_ROLE', message: 'Sdílené místo spravuje majitel nebo manažer.' },
    });
  }
}

@Injectable()
export class SharedLocationsService {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  private async membership(tx: Database, tenantId: string) {
    const [m] = await tx
      .select({ location: schema.sharedLocations })
      .from(schema.sharedLocationMembers)
      .innerJoin(
        schema.sharedLocations,
        eq(schema.sharedLocations.id, schema.sharedLocationMembers.locationId),
      )
      .where(eq(schema.sharedLocationMembers.tenantId, tenantId))
      .limit(1);
    return m?.location ?? null;
  }

  private members(tx: Database, locationId: string) {
    return tx
      .select({
        tenantId: schema.tenants.id,
        name: schema.tenants.name,
        slug: schema.tenants.slug,
        joinedAt: schema.sharedLocationMembers.joinedAt,
      })
      .from(schema.sharedLocationMembers)
      .innerJoin(schema.tenants, eq(schema.tenants.id, schema.sharedLocationMembers.tenantId))
      .where(eq(schema.sharedLocationMembers.locationId, locationId))
      .orderBy(asc(schema.sharedLocationMembers.joinedAt));
  }

  async get(tenantId: string, role: AppRole) {
    assertCanManage(role);
    return this.db.withRlsContext(serviceContext(tenantId), async (tx) => {
      const loc = await this.membership(tx, tenantId);
      if (!loc) return null;
      const isHost = loc.hostTenantId === tenantId;
      return {
        id: loc.id,
        code: loc.code,
        name: loc.name,
        address: loc.address,
        isHost,
        inviteCode: isHost ? loc.inviteCode : null,
        members: await this.members(tx, loc.id),
      };
    });
  }

  async create(tenantId: string, role: AppRole, dto: { name: string; address?: string | null }) {
    assertCanManage(role);
    await this.db.withRlsContext(serviceContext(tenantId), async (tx) => {
      if (await this.membership(tx, tenantId)) {
        throw new BadRequestException({
          error: { code: 'ALREADY_MEMBER', message: 'Podnik už je ve sdíleném místě.' },
        });
      }
      const [loc] = await tx
        .insert(schema.sharedLocations)
        .values({
          code: code(4),
          inviteCode: code(5),
          name: dto.name,
          address: dto.address ?? null,
          hostTenantId: tenantId,
        })
        .returning();
      await tx.insert(schema.sharedLocationMembers).values({ locationId: loc!.id, tenantId });
    });
    return this.get(tenantId, role);
  }

  async join(tenantId: string, role: AppRole, inviteCode: string) {
    assertCanManage(role);
    await this.db.withRlsContext(serviceContext(tenantId), async (tx) => {
      if (await this.membership(tx, tenantId)) {
        throw new BadRequestException({
          error: { code: 'ALREADY_MEMBER', message: 'Podnik už je ve sdíleném místě.' },
        });
      }
      const [loc] = await tx
        .select({ id: schema.sharedLocations.id })
        .from(schema.sharedLocations)
        .where(eq(schema.sharedLocations.inviteCode, inviteCode.trim().toUpperCase()))
        .limit(1);
      if (!loc) {
        throw new NotFoundException({
          error: { code: 'INVITE_INVALID', message: 'Kód pozvánky neplatí.' },
        });
      }
      await tx.insert(schema.sharedLocationMembers).values({ locationId: loc.id, tenantId });
    });
    return this.get(tenantId, role);
  }

  /** Odchod člena; hostitel místo jen zruší celé (dissolve). */
  async leave(tenantId: string, role: AppRole) {
    assertCanManage(role);
    return this.db.withRlsContext(serviceContext(tenantId), async (tx) => {
      const loc = await this.membership(tx, tenantId);
      if (!loc) return { left: false };
      if (loc.hostTenantId === tenantId) {
        await tx.delete(schema.sharedLocations).where(eq(schema.sharedLocations.id, loc.id));
        return { left: true, dissolved: true };
      }
      await tx
        .delete(schema.sharedLocationMembers)
        .where(eq(schema.sharedLocationMembers.tenantId, tenantId));
      return { left: true, dissolved: false };
    });
  }

  /** Hostitel odebere podnik z místa. */
  async removeMember(tenantId: string, role: AppRole, memberTenantId: string) {
    assertCanManage(role);
    return this.db.withRlsContext(serviceContext(tenantId), async (tx) => {
      const loc = await this.membership(tx, tenantId);
      if (!loc || loc.hostTenantId !== tenantId) {
        throw new ForbiddenException({
          error: { code: 'NOT_HOST', message: 'Podniky odebírá jen provozovatel místa.' },
        });
      }
      if (memberTenantId === tenantId) {
        throw new BadRequestException({
          error: { code: 'HOST_CANNOT_LEAVE', message: 'Provozovatel místo může jen zrušit.' },
        });
      }
      const del = await tx
        .delete(schema.sharedLocationMembers)
        .where(
          and(
            eq(schema.sharedLocationMembers.locationId, loc.id),
            eq(schema.sharedLocationMembers.tenantId, memberTenantId),
          ),
        )
        .returning({ id: schema.sharedLocationMembers.id });
      return { removed: del.length };
    });
  }

  /** Veřejná stránka místa: podniky s odkazem na jejich rezervaci. */
  async publicView(locCode: string) {
    return this.db.withRlsContext(serviceContext(), async (tx) => {
      const [loc] = await tx
        .select()
        .from(schema.sharedLocations)
        .where(eq(schema.sharedLocations.code, locCode.toUpperCase()))
        .limit(1);
      if (!loc) {
        throw new NotFoundException({
          error: { code: 'LOCATION_NOT_FOUND', message: 'Místo nenalezeno.' },
        });
      }
      const members = await this.members(tx, loc.id);
      return {
        name: loc.name,
        address: loc.address,
        businesses: members.map((m) => ({ name: m.name, slug: m.slug })),
      };
    });
  }
}
