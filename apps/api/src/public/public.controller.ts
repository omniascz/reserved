// Public endpointy — bez Bearer tokenu. Tenant identifikován slug-em v URL.
// Cache-friendly read-only operace + endpoint pro vytvoření holds.

import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { schema } from '@reserved/db';
import { serviceContext } from '@reserved/rls-multitenancy';
import { z } from 'zod';
import { Public } from '../auth/decorators/public.decorator.js';
import { EmailVerificationService } from '../auth/email-verification.service.js';
import { ZodValidationPipe } from '../auth/zod-validation.pipe.js';
import { DbService } from '../db/db.service.js';
import { AvailabilityService } from '../availability/availability.service.js';
import { BookingsService } from '../bookings/bookings.service.js';
import { ConfirmBookingSchema, type ConfirmBookingDto } from '../bookings/dto/booking.dto.js';
import { ClassSessionsService } from '../class-sessions/class-sessions.service.js';
import {
  JoinClassSessionSchema,
  type JoinClassSessionDto,
} from '../class-sessions/dto/class-session.dto.js';
import { ReviewsService } from '../reviews/reviews.service.js';
import { DepositsService } from '../deposits/deposits.service.js';
import {
  SubmitReviewByTokenSchema,
  SubmitReviewSchema,
  type SubmitReviewByTokenDto,
  type SubmitReviewDto,
} from '../reviews/dto/review.dto.js';
import { ReferralsService } from '../referrals/referrals.service.js';
import { ChallengesService } from '../challenges/challenges.service.js';
import { VouchersService } from '../vouchers/vouchers.service.js';
import { IntakeService } from '../intake/intake.service.js';
import { SubmitFormSchema, type SubmitFormDto } from '../intake/dto/intake.dto.js';
import { SmartService } from '../smart/smart.service.js';
import { RespondConfirmationSchema, type RespondConfirmationDto } from '../smart/dto/smart.dto.js';
import { DrizzleTenantLookup } from '../tenant/tenant-lookup.service.js';
import { randomBytes } from 'node:crypto';
import { employeeServiceTerms } from '../employees/employee-service-terms.js';
import { resolveAddons } from '../services/addons.js';

const HoldSchema = z.object({
  serviceId: z.string().uuid(),
  employeeId: z.string().uuid(),
  startsAt: z.string().datetime(),
  /** Zvolené doplňky služby (prodlouží termín a přičtou cenu). */
  addonIds: z.array(z.string().uuid()).max(10).optional(),
  /** Zvolená varianta služby (povinná, pokud služba varianty má). */
  variantId: z.string().uuid().optional().nullable(),
});

@Controller('public/:slug')
export class PublicController {
  constructor(
    @Inject(DbService) private readonly dbService: DbService,
    @Inject(DrizzleTenantLookup) private readonly tenantLookup: DrizzleTenantLookup,
    @Inject(AvailabilityService) private readonly availability: AvailabilityService,
    @Inject(BookingsService) private readonly bookings: BookingsService,
    @Inject(ClassSessionsService) private readonly classSessions: ClassSessionsService,
    @Inject(ReviewsService) private readonly reviews: ReviewsService,
    @Inject(VouchersService) private readonly vouchers: VouchersService,
    @Inject(IntakeService) private readonly intake: IntakeService,
    @Inject(SmartService) private readonly smart: SmartService,
    @Inject(ReferralsService) private readonly referrals: ReferralsService,
    @Inject(ChallengesService) private readonly challenges: ChallengesService,
    @Inject(EmailVerificationService) private readonly verification: EmailVerificationService,
    @Inject(DepositsService) private readonly deposits: DepositsService,
  ) {}

  /** GET /api/v1/public/:slug — info o tenant (název + theme + currency, timezone). */
  @Public()
  @Get()
  async info(@Param('slug') slug: string) {
    const tenant = await this.resolveTenant(slug);
    // Načti theme z DB — používá widget pro CSS variables.
    const themeRow = await this.dbService.withRlsContext(serviceContext(tenant.id), async (tx) => {
      const rows = await tx
        .select({ theme: schema.tenants.theme })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenant.id))
        .limit(1);
      return rows[0];
    });
    return {
      data: {
        slug: tenant.slug,
        name: tenant.name,
        theme: (themeRow?.theme ?? {}) as Record<string, unknown>,
      },
    };
  }

  /** GET /api/v1/public/:slug/services */
  @Public()
  @Get('services')
  async listServices(@Param('slug') slug: string) {
    const tenant = await this.resolveTenant(slug);
    const data = await this.dbService.withRlsContext(serviceContext(tenant.id), async (tx) => {
      return tx
        .select({
          id: schema.services.id,
          categoryId: schema.services.categoryId,
          name: schema.services.name,
          description: schema.services.description,
          durationMinutes: schema.services.durationMinutes,
          priceHellers: schema.services.priceHellers,
          currency: schema.services.currency,
          color: schema.services.color,
          imageUrl: schema.services.imageUrl,
          capacity: schema.services.capacity,
          priceType: sql<
            'fixed' | 'from' | 'free'
          >`coalesce(${schema.services.metadata}->>'priceType', 'fixed')`,
          variants: sql<
            { id: string; name: string; durationMinutes: number; priceHellers: number }[]
          >`coalesce(nullif(${schema.services.metadata}->'variants', 'null'::jsonb), '[]'::jsonb)`,
          /** Výjezd ke klientovi (null = služba v salonu). */
          mobile: sql<{
            enabled: boolean;
            travelFeeHellers: number;
            areaNote?: string | null;
          } | null>`nullif(${schema.services.metadata}->'mobile', 'null'::jsonb)`,
          addons: sql<
            { id: string; name: string; extraMinutes: number; extraPriceHellers: number }[]
          >`coalesce((SELECT json_agg(json_build_object('id', a.id, 'name', a.name, 'extraMinutes', a.extra_minutes, 'extraPriceHellers', a.extra_price_hellers) ORDER BY a.sort_order, a.name) FROM service_addons a WHERE a.service_id = services.id AND a.is_active), '[]'::json)`,
        })
        .from(schema.services)
        .where(
          and(
            eq(schema.services.tenantId, tenant.id),
            eq(schema.services.isPublic, true),
            eq(schema.services.isActive, true),
            isNull(schema.services.deletedAt),
          ),
        )
        .orderBy(asc(schema.services.sortOrder), asc(schema.services.name));
    });
    return { data };
  }

  /** GET /api/v1/public/:slug/branches — list aktivních poboček. */
  @Public()
  @Get('branches')
  async listBranches(@Param('slug') slug: string) {
    const tenant = await this.resolveTenant(slug);
    const data = await this.dbService.withRlsContext(serviceContext(tenant.id), async (tx) => {
      return tx
        .select({
          id: schema.branches.id,
          slug: schema.branches.slug,
          name: schema.branches.name,
          address: schema.branches.address,
          city: schema.branches.city,
          phone: schema.branches.phone,
          email: schema.branches.email,
          timezone: schema.branches.timezone,
          isDefault: schema.branches.isDefault,
        })
        .from(schema.branches)
        .where(and(eq(schema.branches.tenantId, tenant.id), isNull(schema.branches.deletedAt)))
        .orderBy(asc(schema.branches.name));
    });
    return { data };
  }

  /**
   * GET /api/v1/public/:slug/employees?branchId=...
   * Pokud branchId zadáno, filtruje jen zaměstnance přiřazené k té pobočce.
   */
  @Public()
  @Get('employees')
  async listEmployees(@Param('slug') slug: string, @Query('branchId') branchId?: string) {
    const tenant = await this.resolveTenant(slug);
    const data = await this.dbService.withRlsContext(serviceContext(tenant.id), async (tx) => {
      const baseQuery = tx
        .selectDistinct({
          id: schema.employees.id,
          firstName: schema.employees.firstName,
          lastName: schema.employees.lastName,
          displayName: schema.employees.displayName,
          title: schema.employees.title,
          bio: schema.employees.bio,
          avatarUrl: schema.employees.avatarUrl,
          color: schema.employees.color,
          sortOrder: schema.employees.sortOrder,
        })
        .from(schema.employees);

      // Pracovník bez přiřazené pobočky patří k výchozí pobočce (stejně jako
      // u rezervace) — ve widgetu se proto ukazuje u každé pobočky. Dřív
      // filtr pobočky schoval všechny holiče založené v administraci.
      const query = baseQuery.where(
        and(
          eq(schema.employees.tenantId, tenant.id),
          eq(schema.employees.isPublic, true),
          eq(schema.employees.isActive, true),
          eq(schema.employees.acceptsOnlineBookings, true),
          isNull(schema.employees.deletedAt),
          branchId
            ? sql`(NOT EXISTS (SELECT 1 FROM employee_branches eb WHERE eb.employee_id = ${schema.employees.id})
                OR EXISTS (SELECT 1 FROM employee_branches eb WHERE eb.employee_id = ${schema.employees.id} AND eb.branch_id = ${branchId}))`
            : undefined,
        ),
      );

      const rows = await query.orderBy(
        asc(schema.employees.sortOrder),
        asc(schema.employees.lastName),
      );
      // Hodnocení holiče ze zveřejněných recenzí (zákazník vybírá podle něj).
      const ratings = await tx
        .select({
          employeeId: schema.reviews.employeeId,
          avg: sql<string>`round(avg(${schema.reviews.rating}), 1)`,
          count: sql<number>`count(*)::int`,
        })
        .from(schema.reviews)
        .where(and(eq(schema.reviews.tenantId, tenant.id), eq(schema.reviews.status, 'published')))
        .groupBy(schema.reviews.employeeId);
      const byEmp = new Map(ratings.map((r) => [r.employeeId, r]));
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      return rows.map(({ sortOrder: _ignored, ...e }) => {
        const r = byEmp.get(e.id);
        return { ...e, rating: r ? { average: Number(r.avg), count: r.count } : null };
      });
    });
    return { data };
  }

  /** GET /api/v1/public/:slug/availability?serviceId=...&date=YYYY-MM-DD&employeeId=... */
  @Public()
  @Get('availability')
  async availabilityForDate(
    @Param('slug') slug: string,
    @Query('serviceId') serviceId: string,
    @Query('date') date: string,
    @Query('employeeId') employeeId?: string,
    @Query('addonIds') addonIdsRaw?: string,
    @Query('variantId') variantIdRaw?: string,
  ) {
    const tenant = await this.resolveTenant(slug);
    const addonIds = (addonIdsRaw ?? '').split(',').filter(Boolean);
    const variantId = variantIdRaw || null;
    if (
      [...addonIds, ...(variantId ? [variantId] : [])].some((id) => !/^[0-9a-f-]{36}$/i.test(id))
    ) {
      throw new BadRequestException({
        error: { code: 'ADDON_INVALID', message: 'addonIds musí být UUID oddělená čárkou.' },
      });
    }
    if (!serviceId || !/^[0-9a-f-]{36}$/i.test(serviceId)) {
      throw new BadRequestException({
        error: { code: 'INVALID_SERVICE_ID', message: 'serviceId je povinné a musí být UUID.' },
      });
    }
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException({
        error: { code: 'INVALID_DATE', message: 'date musí být ve formátu YYYY-MM-DD.' },
      });
    }

    const tenantTz = await this.dbService.withRlsContext(serviceContext(tenant.id), async (tx) => {
      const rows = await tx
        .select({ timezone: schema.tenants.timezone })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenant.id))
        .limit(1);
      return rows[0]?.timezone ?? 'Europe/Prague';
    });

    const extra = await this.dbService.withRlsContext(serviceContext(tenant.id), (tx) =>
      resolveAddons(tx, tenant.id, serviceId, addonIds, variantId),
    );
    const data = await this.availability.query({
      tenantId: tenant.id,
      serviceId,
      date,
      employeeId: employeeId ?? null,
      timezone: tenantTz,
      extraMinutes: extra.minutes,
    });
    return { data };
  }

  // (availability query nyní volitelně přijímá branchId — viz availability.service.ts)

  /** GET /api/v1/public/:slug/availability-days?serviceId=...&month=YYYY-MM&employeeId=...
   *  Měsíční přehled dostupnosti pro vkládací kalendář (sprint 10.18). */
  @Public()
  @Get('availability-days')
  async availabilityDays(
    @Param('slug') slug: string,
    @Query('serviceId') serviceId: string,
    @Query('month') month: string,
    @Query('employeeId') employeeId?: string,
  ) {
    const tenant = await this.resolveTenant(slug);
    if (!serviceId || !/^[0-9a-f-]{36}$/i.test(serviceId)) {
      throw new BadRequestException({
        error: { code: 'INVALID_SERVICE_ID', message: 'serviceId je povinné a musí být UUID.' },
      });
    }
    if (!month || !/^\d{4}-\d{2}$/.test(month)) {
      throw new BadRequestException({
        error: { code: 'INVALID_MONTH', message: 'month musí být ve formátu YYYY-MM.' },
      });
    }
    const tenantTz = await this.dbService.withRlsContext(serviceContext(tenant.id), async (tx) => {
      const rows = await tx
        .select({ timezone: schema.tenants.timezone })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenant.id))
        .limit(1);
      return rows[0]?.timezone ?? 'Europe/Prague';
    });
    const data = await this.availability.availableDays({
      tenantId: tenant.id,
      serviceId,
      employeeId: employeeId ?? null,
      month,
      timezone: tenantTz,
    });
    return { data };
  }

  /** POST /api/v1/public/:slug/holds — zamkne slot na 10 min. */
  @Public()
  @Post('holds')
  @HttpCode(201)
  async createHold(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(HoldSchema)) dto: z.infer<typeof HoldSchema>,
  ) {
    const tenant = await this.resolveTenant(slug);
    await this.assertTenantCanAcceptBookings(tenant.id);
    const addons = await this.dbService.withRlsContext(serviceContext(tenant.id), (tx) =>
      resolveAddons(tx, tenant.id, dto.serviceId, dto.addonIds, dto.variantId, true),
    );

    // Termín musí být jeden z těch, které by nabídla dostupnost — dřív
    // hlídala jen DB proti překryvu, takže přímým voláním API šlo zamknout
    // a pak potvrdit i termín mimo pracovní dobu.
    await this.availability.assertSlotBookable({
      tenantId: tenant.id,
      serviceId: dto.serviceId,
      employeeId: dto.employeeId,
      startsAt: new Date(dto.startsAt),
      extraMinutes: addons.minutes,
    });

    return this.dbService.withRlsContext(serviceContext(tenant.id), async (tx) => {
      // 1. Načti službu pro durations
      const svcRows = await tx
        .select()
        .from(schema.services)
        .where(and(eq(schema.services.id, dto.serviceId), eq(schema.services.tenantId, tenant.id)))
        .limit(1);
      const service = svcRows[0];
      if (!service) {
        throw new NotFoundException({
          error: { code: 'SERVICE_NOT_FOUND', message: 'Služba nenalezena.' },
        });
      }

      // 2. Ověř employee + že umí službu
      const empRows = await tx
        .select({ id: schema.employees.id, branchId: schema.employeeBranches.branchId })
        .from(schema.employees)
        .leftJoin(
          schema.employeeBranches,
          eq(schema.employees.id, schema.employeeBranches.employeeId),
        )
        .where(
          and(eq(schema.employees.id, dto.employeeId), eq(schema.employees.tenantId, tenant.id)),
        )
        .limit(1);
      const emp = empRows[0];
      if (!emp) {
        throw new NotFoundException({
          error: { code: 'EMPLOYEE_NOT_FOUND', message: 'Zaměstnanec nenalezen.' },
        });
      }

      // Default branch fallback: pokud zaměstnanec nemá branch, vyber default branch tenanta
      let branchId = emp.branchId;
      if (!branchId) {
        const defaultBranch = await tx
          .select({ id: schema.branches.id })
          .from(schema.branches)
          .where(eq(schema.branches.tenantId, tenant.id))
          .limit(1);
        branchId = defaultBranch[0]?.id ?? null;
      }
      if (!branchId) {
        throw new NotFoundException({
          error: { code: 'BRANCH_NOT_FOUND', message: 'Pobočka nenalezena.' },
        });
      }

      // 3. Spočítej časy
      const terms = await employeeServiceTerms(tx, dto.employeeId, service);
      const startsAt = new Date(dto.startsAt);
      const endsAt = new Date(
        startsAt.getTime() + (terms.durationMinutes + addons.minutes) * 60_000,
      );
      const bufferStartsAt = new Date(startsAt.getTime() - service.bufferBeforeMinutes * 60_000);
      const bufferEndsAt = new Date(endsAt.getTime() + service.bufferAfterMinutes * 60_000);
      const expiresAt = new Date(Date.now() + 10 * 60_000); // 10 min TTL
      const sessionToken = randomBytes(24).toString('hex');

      // 4. Insert — EXCLUDE constraint zachytí kolize automaticky
      try {
        const [hold] = await tx
          .insert(schema.slotHolds)
          .values({
            tenantId: tenant.id,
            branchId,
            serviceId: dto.serviceId,
            employeeId: dto.employeeId,
            startsAt,
            endsAt,
            bufferStartsAt,
            bufferEndsAt,
            expiresAt,
            sessionToken,
            status: 'active',
            addons: addons.items,
          })
          .returning();

        return {
          data: {
            holdId: hold!.id,
            sessionToken,
            startsAt: hold!.startsAt,
            endsAt: hold!.endsAt,
            expiresAt: hold!.expiresAt,
            /** Cena u zvoleného zaměstnance (může se lišit od ceny služby). */
            priceHellers: terms.priceHellers + addons.priceHellers,
          },
        };
      } catch (err) {
        const e = err as { code?: string; message?: string; cause?: unknown };
        const cause = e.cause as { code?: string; message?: string } | undefined;
        const pgCode = e.code ?? cause?.code;
        const pgMessage = e.message ?? cause?.message ?? '';
        if (pgCode === '23P01' || /exclusion|conflicting key value/i.test(pgMessage)) {
          throw new BadRequestException({
            error: {
              code: 'SLOT_TAKEN',
              message: 'Tento slot už byl mezitím zarezervován. Vyber jiný.',
            },
          });
        }
        throw err;
      }
    });
  }

  /** POST /api/v1/public/:slug/bookings — finalizuje rezervaci ze slot holdu. */
  @Public()
  @Post('bookings')
  @HttpCode(201)
  async confirmBooking(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(ConfirmBookingSchema)) dto: ConfirmBookingDto,
  ) {
    const tenant = await this.resolveTenant(slug);
    await this.assertTenantCanAcceptBookings(tenant.id);
    const booking = await this.bookings.confirmFromHold(tenant.id, dto);
    // Záloha: odkaz na platební bránu, když ji služba chce a salon má online platby.
    const widgetBase = (process.env.WIDGET_BASE_URL ?? 'http://localhost:4004').replace(/\/$/, '');
    const deposit = await this.deposits.depositForPublicBooking(
      tenant.id,
      booking.id,
      `${widgetBase}/${slug}?zaloha=${booking.referenceCode}`,
    );
    return {
      data: {
        id: booking.id,
        referenceCode: booking.referenceCode,
        startsAt: booking.startsAt,
        endsAt: booking.endsAt,
        status: booking.status,
        // Pro měření konverzí na webu provozovny (widget → embed.js → pixel/GA).
        serviceId: booking.serviceId,
        priceHellers: booking.pricePaidHellers,
        currency: booking.currency,
        deposit,
      },
    };
  }

  // ─── Skupinové lekce (sprint 10.0) ──────────────────────────────────

  /** GET /api/v1/public/:slug/class-sessions?serviceId=&from=&to= — otevřené lekce s volnými místy. */
  @Public()
  @Get('class-sessions')
  async listClassSessions(
    @Param('slug') slug: string,
    @Query('serviceId') serviceId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const tenant = await this.resolveTenant(slug);
    const data = await this.classSessions.listOpenPublic(tenant.id, { serviceId, from, to });
    return { data };
  }

  /** GET /api/v1/public/:slug/class-sessions/:id/spots — mapa míst v sále (spot booking). */
  @Public()
  @Get('class-sessions/:id/spots')
  async classSessionSpots(@Param('slug') slug: string, @Param('id') id: string) {
    const tenant = await this.resolveTenant(slug);
    return { data: await this.classSessions.sessionSpots(tenant.id, id) };
  }

  /** GET /api/v1/public/:slug/class-sessions/:id/price — aktuální (dynamická) cena lekce. */
  @Public()
  @Get('class-sessions/:id/price')
  async classSessionPrice(@Param('slug') slug: string, @Param('id') id: string) {
    const tenant = await this.resolveTenant(slug);
    return { data: await this.classSessions.quoteSessionPrice(tenant.id, id) };
  }

  /** POST /api/v1/public/:slug/class-sessions/:id/join — self-service přihlášení do lekce. */
  @Public()
  @Post('class-sessions/:id/join')
  @HttpCode(201)
  async joinClassSession(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(JoinClassSessionSchema)) dto: JoinClassSessionDto,
  ) {
    const tenant = await this.resolveTenant(slug);
    await this.assertTenantCanAcceptBookings(tenant.id);
    const booking = await this.classSessions.joinPublic(tenant.id, id, dto);
    return {
      data: {
        id: booking.id,
        referenceCode: booking.referenceCode,
        startsAt: booking.startsAt,
        endsAt: booking.endsAt,
        status: booking.status,
        // Pro měření konverzí na webu provozovny (widget → embed.js → pixel/GA).
        serviceId: booking.serviceId,
        priceHellers: booking.pricePaidHellers,
        currency: booking.currency,
      },
    };
  }

  /** POST /api/v1/public/:slug/class-sessions/:id/waitlist — pořadník na plnou lekci. */
  @Public()
  @Post('class-sessions/:id/waitlist')
  @HttpCode(201)
  async joinWaitlist(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(JoinClassSessionSchema)) dto: JoinClassSessionDto,
  ) {
    const tenant = await this.resolveTenant(slug);
    const entry = await this.classSessions.joinWaitlistPublic(tenant.id, id, dto);
    return { data: { id: entry.id, position: entry.position, status: entry.status } };
  }

  // ─── Recenze (sprint 10.6) ──────────────────────────────────────────

  /** POST /api/v1/public/:slug/reviews — odeslání recenze k rezervaci. */
  @Public()
  @Post('reviews')
  @HttpCode(201)
  async submitReview(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(SubmitReviewSchema)) dto: SubmitReviewDto,
  ) {
    const tenant = await this.resolveTenant(slug);
    const review = await this.reviews.submitPublic(tenant.id, dto);
    return {
      data: {
        id: review.id,
        rating: review.rating,
        status: review.status,
        boostToGoogle: review.boostToGoogle,
        googleReviewUrl: review.googleReviewUrl,
      },
    };
  }

  /** GET /api/v1/public/:slug/reviews/by-token/:token — stránka hodnocení z e-mailu. */
  @Public()
  @Get('reviews/by-token/:token')
  async reviewInfoByToken(
    @Param('slug') slug: string,
    @Param('token', ParseUUIDPipe) token: string,
  ) {
    const tenant = await this.resolveTenant(slug);
    return { data: await this.reviews.infoByToken(tenant.id, token) };
  }

  /** POST /api/v1/public/:slug/reviews/by-token/:token — odeslání hodnocení z e-mailu. */
  @Public()
  @Post('reviews/by-token/:token')
  @HttpCode(201)
  async submitReviewByToken(
    @Param('slug') slug: string,
    @Param('token', ParseUUIDPipe) token: string,
    @Body(new ZodValidationPipe(SubmitReviewByTokenSchema)) dto: SubmitReviewByTokenDto,
  ) {
    const tenant = await this.resolveTenant(slug);
    const review = await this.reviews.submitByToken(tenant.id, token, dto);
    return {
      data: {
        status: review.status,
        boostToGoogle: review.boostToGoogle,
        googleReviewUrl: review.googleReviewUrl,
      },
    };
  }

  /** GET /api/v1/public/:slug/reviews?serviceId=… — publikované recenze + průměr. */
  @Public()
  @Get('reviews')
  async listReviews(@Param('slug') slug: string, @Query('serviceId') serviceId: string) {
    const tenant = await this.resolveTenant(slug);
    if (!serviceId || !/^[0-9a-f-]{36}$/i.test(serviceId)) {
      throw new BadRequestException({
        error: { code: 'INVALID_SERVICE_ID', message: 'serviceId je povinné a musí být UUID.' },
      });
    }
    const data = await this.reviews.publicForService(tenant.id, serviceId);
    return { data };
  }

  /** GET /api/v1/public/:slug/challenges — aktivní výzvy. */
  @Public()
  @Get('challenges')
  async listChallenges(@Param('slug') slug: string) {
    const tenant = await this.resolveTenant(slug);
    return { data: await this.challenges.listPublic(tenant.id) };
  }

  /** GET /api/v1/public/:slug/challenges/:id/leaderboard — žebříček výzvy. */
  @Public()
  @Get('challenges/:id/leaderboard')
  async challengeLeaderboard(@Param('slug') slug: string, @Param('id') id: string) {
    const tenant = await this.resolveTenant(slug);
    return { data: await this.challenges.leaderboard(tenant.id, id) };
  }

  /** POST /api/v1/public/:slug/challenges/:id/enroll — klient se zapíše do výzvy. */
  @Public()
  @Post('challenges/:id/enroll')
  async enrollChallenge(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Body(
      new ZodValidationPipe(
        z.object({
          customerEmail: z.string().email().max(255),
          customerName: z.string().min(1).max(200),
          customerId: z.string().uuid().optional().nullable(),
        }),
      ),
    )
    dto: { customerEmail: string; customerName: string; customerId?: string | null },
  ) {
    const tenant = await this.resolveTenant(slug);
    return { data: await this.challenges.enroll(tenant.id, id, dto) };
  }

  /** POST /api/v1/public/:slug/referral/redeem — uplatnění doporučovacího kódu novým klientem. */
  @Public()
  @Post('referral/redeem')
  async redeemReferral(
    @Param('slug') slug: string,
    @Body(
      new ZodValidationPipe(
        z.object({
          code: z.string().min(3).max(32),
          refereeEmail: z.string().email().max(255),
          refereeCustomerId: z.string().uuid().optional().nullable(),
        }),
      ),
    )
    dto: { code: string; refereeEmail: string; refereeCustomerId?: string | null },
  ) {
    const tenant = await this.resolveTenant(slug);
    return { data: await this.referrals.redeem(tenant.id, dto) };
  }

  /** GET /api/v1/public/:slug/vouchers/:code — ověření dárkového poukazu (zůstatek/platnost). */
  @Public()
  @Get('vouchers/:code')
  async getVoucher(@Param('slug') slug: string, @Param('code') code: string) {
    const tenant = await this.resolveTenant(slug);
    const data = await this.vouchers.getByCode(tenant.id, code);
    return { data };
  }

  /** POST /api/v1/public/:slug/vouchers/purchase — online nákup dárkového poukazu. */
  @Public()
  @Post('vouchers/purchase')
  async purchaseVoucher(
    @Param('slug') slug: string,
    @Body(
      new ZodValidationPipe(
        z.object({
          valueHellers: z.number().int().min(100).max(10_000_000),
          currency: z.string().length(3).default('CZK'),
          recipientName: z.string().max(200).optional().nullable(),
          recipientEmail: z.string().email().max(255).optional().nullable(),
          purchaserEmail: z.string().email().max(255),
          // Bez metody vybere server první zapnutou online metodu salonu.
          methodType: z
            .enum(['stripe', 'gopay', 'mock', 'comgate', 'thepay', 'payu', 'gpwebpay'])
            .optional(),
        }),
      ),
    )
    dto: {
      valueHellers: number;
      currency: string;
      recipientName?: string | null;
      recipientEmail?: string | null;
      purchaserEmail: string;
      methodType?: 'stripe' | 'gopay' | 'mock' | 'comgate' | 'thepay' | 'payu' | 'gpwebpay';
    },
  ) {
    const tenant = await this.resolveTenant(slug);
    const widgetBase = (process.env.WIDGET_BASE_URL ?? 'http://localhost:4004').replace(/\/$/, '');
    return {
      data: await this.vouchers.purchaseOnline(tenant.id, {
        ...dto,
        returnUrl: `${widgetBase}/${slug}/poukaz`,
      }),
    };
  }

  // ─── Intake formuláře (sprint 10.10) ────────────────────────────────

  /** GET /api/v1/public/:slug/intake-forms?serviceId=… — aktivní formuláře. */
  @Public()
  @Get('intake-forms')
  async listIntakeForms(@Param('slug') slug: string, @Query('serviceId') serviceId?: string) {
    const tenant = await this.resolveTenant(slug);
    const data = await this.intake.publicForms(tenant.id, serviceId);
    return { data };
  }

  /** POST /api/v1/public/:slug/intake-forms/:id/submit — vyplnění formuláře. */
  @Public()
  @Post('intake-forms/:id/submit')
  @HttpCode(201)
  async submitIntakeForm(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(SubmitFormSchema)) dto: SubmitFormDto,
  ) {
    const tenant = await this.resolveTenant(slug);
    const data = await this.intake.submitPublic(tenant.id, id, dto);
    return { data };
  }

  // ─── Smart vrstva: potvrzení účasti (sprint 10.13) ──────────────────

  /** POST /api/v1/public/:slug/confirm/:token — klient potvrdí nebo odmítne účast. */
  @Public()
  @Post('confirm/:token')
  async respondConfirmation(
    @Param('slug') slug: string,
    @Param('token', ParseUUIDPipe) token: string,
    @Body(new ZodValidationPipe(RespondConfirmationSchema)) dto: RespondConfirmationDto,
  ) {
    const tenant = await this.resolveTenant(slug);
    const data = await this.smart.respondByToken(tenant.id, token, dto.action);
    return { data };
  }

  // ─── Helpers ──────────────────────────────────────────────────────────

  private async resolveTenant(slug: string) {
    const tenant = await this.tenantLookup.bySlug(slug);
    if (!tenant) {
      throw new NotFoundException({
        error: { code: 'TENANT_NOT_FOUND', message: `Tenant "${slug}" neexistuje.` },
      });
    }
    return tenant;
  }

  /**
   * Brána pro VŠECHNY veřejné akce, které zakládají rezervaci.
   *
   * Dokud majitel nepotvrdí e-mail, formulář rezervace nepřijímá — ochrana
   * klientů před tím, aby se objednali do provozu, který si někdo založil na
   * cizí adresu a už se k němu nikdy nevrátí.
   *
   * Záměrně je to JEDNO místo se stejným tvarem chyby, aby sem šlo doplnit i
   * blokaci po vypršení trialu (dnes není implementovaná nikde) bez zakládání
   * paralelního systému.
   */
  private async assertTenantCanAcceptBookings(tenantId: string): Promise<void> {
    const verified = await this.verification.isTenantVerified(tenantId);
    if (!verified) {
      throw new ForbiddenException({
        error: {
          code: 'TENANT_EMAIL_UNVERIFIED',
          message:
            'Online rezervace jsou dočasně vypnuté, protože provozovatel zatím nepotvrdil svůj e-mail. Zkuste to prosím později nebo provoz kontaktujte přímo.',
        },
      });
    }
  }
}
