// BookingsService — všechna logika kolem rezervací:
//   - confirmFromHold: konverze slot_hold → booking (public flow)
//   - adminCreate, cancel, reschedule, list (admin flow)
//   - status historie + email queue v jedné transakci

import {
  autoDiscount,
  bestDiscount,
  promoDiscount,
  timeSurcharge,
} from '../promo-codes/pricing.js';
import { consumePromo, findValidPromo } from '../promo-codes/promo-lookup.js';
import { extractBookingRules } from '../settings/settings.types.js';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { schema } from '@reserved/db';
import type { Database } from '../db/db.service.js';
import { type AppRole, type TenantContext, serviceContext } from '@reserved/rls-multitenancy';
import { randomBytes, randomUUID } from 'node:crypto';
import { BundlePacksService } from '../bundle-packs/bundle-packs.service.js';
import { CreditPacksService } from '../credit-packs/credit-packs.service.js';
import { CalendarSyncService } from '../calendars/calendar-sync.service.js';
import { LoyaltyService } from '../loyalty/loyalty.service.js';
import { SubscriptionsService } from '../subscriptions/subscriptions.service.js';
import { TimePacksService } from '../time-packs/time-packs.service.js';
import { CustomersService } from '../customers/customers.service.js';
import { DbService } from '../db/db.service.js';
import { EmailService } from '../email/email.service.js';
import { deductServiceUsage } from '../inventory/stock.js';
import { cancelPendingBookingNotifications } from '../email/booking-notifications.js';
import { BookingRemindersService, type ReminderInput } from '../email/booking-reminders.service.js';
import { OnboardingService } from '../onboarding/onboarding.service.js';
import { EventBus } from '../rules/events.bus.js';
import type { BookingEventPayload, TriggerEvent } from '@reserved/rules-engine';
import { resolveAddons, type ChosenAddon } from '../services/addons.js';
import type {
  AdminCreateBookingDto,
  CancelBookingDto,
  ConfirmBookingDto,
  RescheduleBookingDto,
  UpdateBookingDetailsDto,
  AdminGroupBookingDto,
} from './dto/booking.dto.js';
import { employeeServiceTerms } from '../employees/employee-service-terms.js';

const MANAGE_ROLES: AppRole[] = ['owner', 'manager', 'employee', 'receptionist'];

function ctxFor(tenantId: string, userId: string, role: AppRole): TenantContext {
  return { tenantId, userId, role };
}

function assertCanManage(role: AppRole): void {
  if (!MANAGE_ROLES.includes(role)) {
    throw new ForbiddenException({
      error: {
        code: 'INSUFFICIENT_ROLE',
        message: 'Pouze zaměstnanec, recepce, manager nebo owner mohou spravovat rezervace.',
      },
    });
  }
}

function generateReferenceCode(): string {
  // Krátký lidsky čitelný kód, např. "B-K3F9-2L7M"
  const part = () =>
    randomBytes(2)
      .toString('hex')
      .toUpperCase()
      .replace(/[0OIL1]/g, 'X');
  return `B-${part()}-${part()}`;
}

@Injectable()
export class BookingsService {
  constructor(
    @Inject(DbService) private readonly dbService: DbService,
    @Inject(EmailService) private readonly email: EmailService,
    @Inject(CustomersService) private readonly customers: CustomersService,
    @Inject(EventBus) private readonly eventBus: EventBus,
    @Inject(CreditPacksService) private readonly creditPacks: CreditPacksService,
    @Inject(BundlePacksService) private readonly bundlePacks: BundlePacksService,
    @Inject(TimePacksService) private readonly timePacks: TimePacksService,
    @Inject(SubscriptionsService) private readonly subscriptions: SubscriptionsService,
    @Inject(CalendarSyncService) private readonly calendars: CalendarSyncService,
    @Inject(BookingRemindersService) private readonly reminders: BookingRemindersService,
    @Inject(OnboardingService) private readonly onboarding: OnboardingService,
    @Inject(LoyaltyService) private readonly loyalty: LoyaltyService,
  ) {}

  /**
   * Naplanuje pripomínky pro novou rezervaci podle tenant settings.
   * Vola se po confirmFromHold + adminCreate.
   */
  private async scheduleBookingReminders(input: ReminderInput): Promise<void> {
    const scheduled = await this.reminders.schedule(input);
    if (!scheduled) return;

    // Onboarding: prvni rezervace prijata (idempotent)
    void this.onboarding.markStep(input.tenantId, 'firstBookingReceived').catch(() => undefined);
  }

  private async emitBookingEvent(
    eventType: TriggerEvent,
    tenantId: string,
    booking: typeof schema.bookings.$inferSelect,
    triggeredBy: 'customer' | 'admin' | 'system' = 'admin',
    reason?: string | null,
  ): Promise<void> {
    const payload: BookingEventPayload = {
      bookingId: booking.id,
      customerId: booking.customerId,
      customerEmail: booking.customerEmail,
      customerName: booking.customerName,
      serviceId: booking.serviceId,
      employeeId: booking.employeeId,
      branchId: booking.branchId,
      startsAt: booking.startsAt.toISOString(),
      endsAt: booking.endsAt.toISOString(),
      status: booking.status,
      pricePaidHellers: booking.pricePaidHellers,
      hoursUntilStart: (booking.startsAt.getTime() - Date.now()) / 3_600_000,
      triggeredBy,
      reason: reason ?? null,
    };
    await this.eventBus.emit({ tenantId, type: eventType, payload });
  }

  // ─── Public: confirm from hold ───────────────────────────────────────

  async confirmFromHold(tenantId: string, dto: ConfirmBookingDto) {
    return this.dbService
      .withRlsContext(serviceContext(tenantId), async (tx) => {
        // 1. Najdi hold
        const holdRows = await tx
          .select()
          .from(schema.slotHolds)
          .where(
            and(
              eq(schema.slotHolds.tenantId, tenantId),
              eq(schema.slotHolds.sessionToken, dto.sessionToken),
              eq(schema.slotHolds.status, 'active'),
            ),
          )
          .limit(1);
        const hold = holdRows[0];

        if (!hold) {
          throw new NotFoundException({
            error: { code: 'HOLD_NOT_FOUND', message: 'Hold neexistuje nebo už byl použit.' },
          });
        }

        if (hold.expiresAt.getTime() < Date.now()) {
          await tx
            .update(schema.slotHolds)
            .set({ status: 'expired' })
            .where(eq(schema.slotHolds.id, hold.id));
          throw new BadRequestException({
            error: {
              code: 'HOLD_EXPIRED',
              message: 'Hold vypršel (10 min limit). Začni znovu výběrem termínu.',
            },
          });
        }

        // 2. Načti service (pro priceHellers)
        const svcRows = await tx
          .select()
          .from(schema.services)
          .where(eq(schema.services.id, hold.serviceId))
          .limit(1);
        const service = svcRows[0]!;
        const terms = await employeeServiceTerms(tx, hold.employeeId, service);

        // 2a. Zablokovaný zákazník (podle e-mailu i telefonu) se online neobjedná.
        const contactMatch = [
          dto.customerEmail
            ? sql`lower(${schema.customers.email}) = ${dto.customerEmail.toLowerCase()}`
            : null,
          dto.customerPhone ? eq(schema.customers.phone, dto.customerPhone) : null,
        ].filter((c): c is NonNullable<typeof c> => c !== null);
        if (contactMatch.length > 0) {
          const [blocked] = await tx
            .select({ id: schema.customers.id })
            .from(schema.customers)
            .where(
              and(
                eq(schema.customers.tenantId, tenantId),
                eq(schema.customers.customerType, 'blocked'),
                isNull(schema.customers.deletedAt),
                or(...contactMatch),
              ),
            )
            .limit(1);
          if (blocked) {
            throw new ForbiddenException({
              error: {
                code: 'CUSTOMER_BLOCKED',
                message: 'Rezervaci online nejde dokončit. Kontaktujte prosím přímo salon.',
              },
            });
          }
        }

        // 2b. Najdi nebo vytvoř customer entity (sprint 1.7 CRM)
        const nameParts = dto.customerName.trim().split(/\s+/);
        const firstName = nameParts[0] ?? dto.customerName;
        const lastName = nameParts.slice(1).join(' ') || firstName;
        const { id: customerId } = await this.customers.findOrCreate(tx, tenantId, {
          firstName,
          lastName,
          email: dto.customerEmail,
          phone: dto.customerPhone ?? null,
          marketingOptIn: dto.marketingOptIn,
          consentSource: 'widget',
        });
        // Rodina a přátelé: rezervace patří členovi, kontakt zůstává objednavatele.
        const bookingCustomerId = dto.forPerson
          ? (await this.customers.findOrCreateMember(tx, tenantId, customerId, dto.forPerson)).id
          : customerId;

        // 2c. Subscription benefity: discount % + exclusive access check.
        // Doplňky zvolené ve widgetu (uložené v holdu) se přičtou k ceně.
        const holdAddons = (hold.addons as ChosenAddon[] | null) ?? [];
        const addonsPrice = holdAddons.reduce((s, a) => s + a.extraPriceHellers, 0);
        const discount = await this.subscriptions.getBookingDiscountFor({
          tenantId,
          customerId,
          serviceId: hold.serviceId,
          basePriceHellers: terms.priceHellers + addonsPrice,
        });
        if (discount.requiresExclusiveAccess) {
          throw new ForbiddenException({
            error: {
              code: 'EXCLUSIVE_SERVICE_REQUIRES_SUBSCRIPTION',
              message: 'Tato služba je dostupná pouze pro držitele aktivního předplatného.',
            },
          });
        }

        // 2d. Slevový kód / last-minute / early bird (nesčítají se, bere se výhodnější).
        const [tenantRow] = await tx
          .select({ settings: schema.tenants.settings, timezone: schema.tenants.timezone })
          .from(schema.tenants)
          .where(eq(schema.tenants.id, tenantId))
          .limit(1);
        const pricingRules = extractBookingRules(tenantRow?.settings);
        const pricingCtx = {
          timezone: tenantRow?.timezone ?? 'Europe/Prague',
          serviceId: hold.serviceId,
        };
        // Příplatek (prémiové hodiny) se přičte k ceně před slevou.
        const surcharge = timeSurcharge(
          pricingRules,
          hold.startsAt,
          pricingCtx,
          discount.finalPriceHellers,
        );
        const pricedHellers = discount.finalPriceHellers + (surcharge?.surchargeHellers ?? 0);
        let promo = null;
        if (dto.promoCode) {
          promo = await findValidPromo(tx, tenantId, dto.promoCode, hold.serviceId);
          if (!promo) {
            throw new BadRequestException({
              error: { code: 'PROMO_INVALID', message: 'Slevový kód neplatí.' },
            });
          }
        }
        const applied = bestDiscount(
          promo ? promoDiscount(promo, pricedHellers) : null,
          autoDiscount(pricingRules, hold.startsAt, new Date(), pricedHellers, pricingCtx),
        );
        if (applied?.kind === 'promo' && !(await consumePromo(tx, promo!.id))) {
          throw new BadRequestException({
            error: { code: 'PROMO_INVALID', message: 'Slevový kód je vyčerpaný.' },
          });
        }
        // Výjezd ke klientovi: adresa povinná, poplatek za cestu se nezlevňuje.
        const mobile = (
          service.metadata as { mobile?: { enabled: boolean; travelFeeHellers: number } } | null
        )?.mobile;
        const travelFeeHellers = mobile?.enabled ? mobile.travelFeeHellers : 0;
        if (mobile?.enabled && !dto.visitAddress) {
          throw new BadRequestException({
            error: { code: 'VISIT_ADDRESS_REQUIRED', message: 'Vyplňte adresu, kam máme přijet.' },
          });
        }
        const finalPriceHellers =
          pricedHellers - (applied?.discountHellers ?? 0) + travelFeeHellers;

        // 3. Vytvoř booking — hold je jen měkký zámek (nehlídá existující
        //    rezervace), finální ochranu proti dvojí rezervaci dává DB EXCLUDE
        //    constraint na bookings. Souběh dvou klientů o poslední termín tu
        //    skončí jako 23P01 → přeložíme na čisté SLOT_TAKEN (ne 500).
        const refCode = generateReferenceCode();
        let booking;
        try {
          [booking] = await tx
            .insert(schema.bookings)
            .values({
              tenantId,
              branchId: hold.branchId,
              serviceId: hold.serviceId,
              employeeId: hold.employeeId,
              customerUserId: dto.customerUserId ?? null,
              customerId: bookingCustomerId,
              customerName: dto.forPerson?.name ?? dto.customerName,
              customerEmail: dto.customerEmail,
              customerPhone: dto.customerPhone ?? null,
              startsAt: hold.startsAt,
              endsAt: hold.endsAt,
              bufferStartsAt: hold.bufferStartsAt,
              bufferEndsAt: hold.bufferEndsAt,
              // Ruční schvalování: termín je zablokovaný, ale čeká na salon.
              status: pricingRules.requireApproval ? 'pending' : 'confirmed',
              pricePaidHellers: finalPriceHellers,
              currency: service.currency,
              customerNote: dto.customerNote ?? null,
              referenceCode: refCode,
              onlineMeetingUrl: service.isOnline ? service.defaultOnlineMeetingUrl : null,
              metadata: {
                source: 'public_widget',
                ...(dto.forPerson && {
                  bookedBy: {
                    customerId,
                    name: dto.customerName,
                    relation: dto.forPerson.relation,
                  },
                }),
                ...(holdAddons.length > 0 && { addons: holdAddons }),
                ...(surcharge && { priceSurcharge: surcharge }),
                ...(mobile?.enabled && {
                  visitAddress: dto.visitAddress,
                  travelFeeHellers,
                }),
                ...(applied && {
                  priceDiscount: { ...applied, priceBeforeHellers: pricedHellers },
                }),
                ...(discount.discountPercent > 0 && {
                  subscriptionDiscountPercent: discount.discountPercent,
                  originalPriceHellers: terms.priceHellers + addonsPrice,
                }),
              },
            })
            .returning();
        } catch (err) {
          const e = err as { code?: string; cause?: { code?: string } };
          if ((e.code ?? e.cause?.code) === '23P01') {
            throw new BadRequestException({
              error: {
                code: 'SLOT_TAKEN',
                message: 'Tento termín byl mezitím obsazen. Vyber prosím jiný.',
              },
            });
          }
          throw err;
        }

        // 4. Mark hold as converted
        await tx
          .update(schema.slotHolds)
          .set({ status: 'converted', convertedToBookingId: booking!.id })
          .where(eq(schema.slotHolds.id, hold.id));

        // 5. Status history
        await tx.insert(schema.bookingStatusHistory).values({
          tenantId,
          bookingId: booking!.id,
          fromStatus: null,
          toStatus: 'confirmed',
          changedBy: 'customer',
          metadata: { source: 'public_widget' },
        });

        return { booking: booking!, service };
      })
      .then(async (result) => {
        // 6. Pošli confirmation email (mimo transakci)
        const empRows = await this.dbService.withRlsContext(
          serviceContext(tenantId),
          async (tx) => {
            return tx
              .select()
              .from(schema.employees)
              .where(eq(schema.employees.id, result.booking.employeeId!))
              .limit(1);
          },
        );
        const emp = empRows[0];

        const tenantRows = await this.dbService.withRlsContext(
          serviceContext(tenantId),
          async (tx) => {
            return tx.select().from(schema.tenants).where(eq(schema.tenants.id, tenantId)).limit(1);
          },
        );
        const tenant = tenantRows[0]!;

        const employeeName = emp
          ? (emp.displayName ?? `${emp.firstName} ${emp.lastName}`)
          : 'Zaměstnanec';

        const potvrzeni =
          result.booking.status === 'pending' ? 'booking_pending' : 'booking_confirmed';
        if (dto.customerEmail) {
          await this.email.enqueue({
            tenantId,
            templateCode: potvrzeni,
            recipient: dto.customerEmail,
            relatedBookingId: result.booking.id,
            vars: {
              customerName: dto.customerName,
              serviceName: result.service.name,
              employeeName,
              tenantName: tenant.name,
              timeZone: tenant.timezone,
              startsAt: result.booking.startsAt.toISOString(),
              endsAt: result.booking.endsAt.toISOString(),
              referenceCode: result.booking.referenceCode,
              onlineMeetingUrl: result.booking.onlineMeetingUrl,
            },
          });
        } else {
          await this.reminders.smsInsteadOfEmail({
            tenantId,
            bookingId: result.booking.id,
            phone: result.booking.customerPhone,
            templateCode: potvrzeni,
            tenantName: tenant.name,
            serviceName: result.service.name,
            startsAt: result.booking.startsAt,
            timeZone: tenant.timezone,
            referenceCode: result.booking.referenceCode,
          });
        }

        // Naplánuj připomínku podle tenant settings (default 24h před)
        await this.scheduleBookingReminders({
          tenantId,
          bookingId: result.booking.id,
          startsAt: result.booking.startsAt,
          endsAt: result.booking.endsAt,
          customerEmail: dto.customerEmail ?? null,
          customerName: dto.customerName,
          customerPhone: dto.customerPhone ?? null,
          serviceName: result.service.name,
          employeeName,
          tenantName: tenant.name,
          referenceCode: result.booking.referenceCode,
          onlineMeetingUrl: result.booking.onlineMeetingUrl,
        });

        // Auto-odpocet z balicku (priorita: time-pack > bundle > credit-pack).
        // Time-pack = subscription "neomezeno po dobu X" — ma prednost,
        //   protoze zakaznik plati prave za nelimitovany pristup.
        // Bundle = konkretni svazek sluzeb (specificky zavazek).
        // Credit-pack = generic kredity (flexibilnejsi).
        try {
          const timeHit = await this.timePacks.deductForBooking({
            tenantId,
            customerId: result.booking.customerId!,
            bookingId: result.booking.id,
            serviceId: result.booking.serviceId,
            branchId: result.booking.branchId,
            bookingStartsAt: result.booking.startsAt,
            performedBy: null,
          });
          if (!timeHit) {
            const bundleHit = await this.bundlePacks.deductForBooking({
              tenantId,
              customerId: result.booking.customerId!,
              bookingId: result.booking.id,
              serviceId: result.booking.serviceId,
              branchId: result.booking.branchId,
              performedBy: null,
            });
            if (!bundleHit) {
              await this.creditPacks.deductForBooking({
                tenantId,
                customerId: result.booking.customerId!,
                bookingId: result.booking.id,
                serviceId: result.booking.serviceId,
                branchId: result.booking.branchId,
                performedBy: null,
              });
            }
          }
        } catch {
          // Selhani odpoctu neblokuje rezervaci — zakaznik plati normalne.
        }

        // Emit booking_created event pro Rules Engine
        await this.emitBookingEvent('booking_created', tenantId, result.booking, 'customer');

        // Kalendáře zaměstnance (Google, Outlook, CalDAV) — best-effort, chyby nehází.
        void this.calendars.bookingCreated(tenantId, result.booking);

        return result.booking;
      });
  }

  // ─── Admin endpointy ────────────────────────────────────────────────

  async listForAdmin(
    tenantId: string,
    userId: string,
    role: AppRole,
    filters: { from?: string; to?: string; status?: string },
  ) {
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const conditions = [eq(schema.bookings.tenantId, tenantId)];
      if (filters.from) {
        conditions.push(gte(schema.bookings.startsAt, new Date(filters.from)));
      }
      if (filters.to) {
        conditions.push(lte(schema.bookings.startsAt, new Date(filters.to)));
      }
      if (filters.status) {
        conditions.push(eq(schema.bookings.status, filters.status));
      }

      return (
        tx
          .select()
          .from(schema.bookings)
          .where(and(...conditions))
          .orderBy(asc(schema.bookings.startsAt))
          // Měsíční pohled kalendáře u více pracovníků snadno přesáhne 200 rezervací.
          .limit(3000)
      );
    });
  }

  async getForAdmin(tenantId: string, userId: string, role: AppRole, bookingId: string) {
    const rows = await this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      return tx
        .select()
        .from(schema.bookings)
        .where(and(eq(schema.bookings.id, bookingId), eq(schema.bookings.tenantId, tenantId)))
        .limit(1);
    });
    if (!rows[0]) {
      throw new NotFoundException({
        error: { code: 'BOOKING_NOT_FOUND', message: 'Rezervace nenalezena.' },
      });
    }
    return rows[0];
  }

  async adminCreate(tenantId: string, userId: string, role: AppRole, dto: AdminCreateBookingDto) {
    assertCanManage(role);
    return this.dbService
      .withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
        // 1. Load service
        const svcRows = await tx
          .select()
          .from(schema.services)
          .where(and(eq(schema.services.id, dto.serviceId), eq(schema.services.tenantId, tenantId)))
          .limit(1);
        const service = svcRows[0];
        if (!service) {
          throw new NotFoundException({
            error: { code: 'SERVICE_NOT_FOUND', message: 'Služba nenalezena.' },
          });
        }

        // 2. Resolve branch
        let branchId = dto.branchId ?? null;
        if (!branchId) {
          const empBranchRows = await tx
            .select({ branchId: schema.employeeBranches.branchId })
            .from(schema.employeeBranches)
            .where(eq(schema.employeeBranches.employeeId, dto.employeeId))
            .limit(1);
          branchId = empBranchRows[0]?.branchId ?? null;
          if (!branchId) {
            const def = await tx
              .select({ id: schema.branches.id })
              .from(schema.branches)
              .where(eq(schema.branches.tenantId, tenantId))
              .limit(1);
            branchId = def[0]?.id ?? null;
          }
        }
        if (!branchId) {
          throw new BadRequestException({
            error: { code: 'BRANCH_REQUIRED', message: 'Nelze určit pobočku — vyber.' },
          });
        }

        // 3. Compute times + insert
        // Délka: zadaná u rezervace > vlastní u zaměstnance > podle služby.
        const terms = await employeeServiceTerms(tx, dto.employeeId, service);
        const addons = await resolveAddons(
          tx,
          tenantId,
          dto.serviceId,
          dto.addonIds,
          dto.variantId,
        );
        const startsAt = new Date(dto.startsAt);
        const durationMinutes = dto.durationMinutes ?? terms.durationMinutes + addons.minutes;
        const endsAt = new Date(startsAt.getTime() + durationMinutes * 60_000);
        const bufferStartsAt = new Date(startsAt.getTime() - service.bufferBeforeMinutes * 60_000);
        const bufferEndsAt = new Date(endsAt.getTime() + service.bufferAfterMinutes * 60_000);
        const refCode = generateReferenceCode();

        // 3a. Zákazník: najdi nebo založ (stejně jako veřejný widget). Bez toho
        // rezervace od admina / z API (telefonní robot) nevisela na zákazníkovi:
        // nebyla vidět v portálu ani v historii a nepřipsaly se za ni body.
        const nameParts = dto.customerName.trim().split(/\s+/);
        const firstName = nameParts[0] ?? dto.customerName;
        const lastName = nameParts.slice(1).join(' ') || firstName;
        // Zákazník z ulice bez kontaktu: kartu nezakládat (každý by byl nový „duplikát").
        const customerId =
          dto.walkIn && !dto.customerEmail && !dto.customerPhone
            ? null
            : (
                await this.customers.findOrCreate(tx, tenantId, {
                  firstName,
                  lastName,
                  email: dto.customerEmail,
                  phone: dto.customerPhone ?? null,
                })
              ).id;

        const discount = await this.subscriptions.getBookingDiscountFor({
          tenantId,
          customerId,
          serviceId: dto.serviceId,
          basePriceHellers: terms.priceHellers + addons.priceHellers,
        });
        if (discount.requiresExclusiveAccess) {
          throw new ForbiddenException({
            error: {
              code: 'EXCLUSIVE_SERVICE_REQUIRES_SUBSCRIPTION',
              message: 'Tato služba je dostupná pouze pro držitele aktivního předplatného.',
            },
          });
        }

        try {
          const [booking] = await tx
            .insert(schema.bookings)
            .values({
              tenantId,
              branchId,
              serviceId: dto.serviceId,
              employeeId: dto.employeeId,
              customerId,
              customerName: dto.customerName,
              customerEmail: dto.customerEmail,
              customerPhone: dto.customerPhone ?? null,
              startsAt,
              endsAt,
              bufferStartsAt,
              bufferEndsAt,
              status: 'confirmed',
              pricePaidHellers: dto.priceHellers ?? discount.finalPriceHellers,
              currency: service.currency,
              customerNote: dto.customerNote ?? null,
              internalNote: dto.internalNote ?? null,
              referenceCode: refCode,
              onlineMeetingUrl: service.isOnline ? service.defaultOnlineMeetingUrl : null,
              metadata: {
                source: dto.walkIn ? 'walk_in' : 'admin',
                ...(addons.items.length > 0 && { addons: addons.items }),
                ...(dto.walkIn && { arrivedAt: new Date().toISOString() }),
                ...(dto.priceHellers !== undefined && {
                  manualPrice: true,
                  listPriceHellers: discount.finalPriceHellers,
                }),
                createdByUserId: userId,
                ...(discount.discountPercent > 0 && {
                  subscriptionDiscountPercent: discount.discountPercent,
                  originalPriceHellers: terms.priceHellers,
                }),
              },
            })
            .returning();

          await tx.insert(schema.bookingStatusHistory).values({
            tenantId,
            bookingId: booking!.id,
            fromStatus: null,
            toStatus: 'confirmed',
            changedBy: userId,
            metadata: { source: 'admin' },
          });

          // Motor 1 (10.21): navázané zdroje (místnost, technika…) — zamkni je.
          if (dto.resourceIds.length > 0) {
            await this.attachResources(
              tx,
              tenantId,
              booking!.id,
              dto.resourceIds,
              bufferStartsAt,
              bufferEndsAt,
            );
          }

          return { booking: booking!, service, skipEmail: dto.skipEmail };
        } catch (err) {
          const e = err as { code?: string; message?: string; cause?: unknown };
          const cause = e.cause as { code?: string; message?: string } | undefined;
          const pgCode = e.code ?? cause?.code;
          if (pgCode === '23P01') {
            throw new BadRequestException({
              error: {
                code: 'SLOT_TAKEN',
                message: 'V tomto čase už zaměstnanec rezervaci má. Vyber jiný čas.',
              },
            });
          }
          throw err;
        }
      })
      .then(async (result) => {
        // Kalendáře zaměstnance (Google, Outlook, CalDAV) — best-effort, chyby nehází.
        void this.calendars.bookingCreated(tenantId, result.booking);

        if (result.skipEmail) return result.booking;

        const empRows = await this.dbService.withRlsContext(
          serviceContext(tenantId),
          async (tx) => {
            return tx
              .select()
              .from(schema.employees)
              .where(eq(schema.employees.id, result.booking.employeeId!))
              .limit(1);
          },
        );
        const emp = empRows[0];

        const tenantRows = await this.dbService.withRlsContext(
          serviceContext(tenantId),
          async (tx) => {
            return tx.select().from(schema.tenants).where(eq(schema.tenants.id, tenantId)).limit(1);
          },
        );

        const employeeName = emp
          ? (emp.displayName ?? `${emp.firstName} ${emp.lastName}`)
          : 'Zaměstnanec';
        const tenantName = tenantRows[0]!.name;

        if (result.booking.customerEmail) {
          await this.email.enqueue({
            tenantId,
            templateCode: 'booking_confirmed',
            recipient: result.booking.customerEmail,
            relatedBookingId: result.booking.id,
            vars: {
              customerName: result.booking.customerName,
              serviceName: result.service.name,
              employeeName,
              tenantName,
              timeZone: tenantRows[0]!.timezone,
              startsAt: result.booking.startsAt.toISOString(),
              endsAt: result.booking.endsAt.toISOString(),
              referenceCode: result.booking.referenceCode,
              onlineMeetingUrl: result.booking.onlineMeetingUrl,
            },
          });
        } else {
          await this.reminders.smsInsteadOfEmail({
            tenantId,
            bookingId: result.booking.id,
            phone: result.booking.customerPhone,
            templateCode: 'booking_confirmed',
            tenantName,
            serviceName: result.service.name,
            startsAt: result.booking.startsAt,
            timeZone: tenantRows[0]!.timezone,
            referenceCode: result.booking.referenceCode,
          });
        }

        // Naplánuj připomínku podle tenant settings
        await this.scheduleBookingReminders({
          tenantId,
          bookingId: result.booking.id,
          startsAt: result.booking.startsAt,
          endsAt: result.booking.endsAt,
          customerEmail: result.booking.customerEmail,
          customerName: result.booking.customerName,
          customerPhone: result.booking.customerPhone ?? null,
          serviceName: result.service.name,
          employeeName,
          tenantName,
          referenceCode: result.booking.referenceCode,
          onlineMeetingUrl: result.booking.onlineMeetingUrl,
        });

        return result.booking;
      });
  }

  async cancel(
    tenantId: string,
    userId: string,
    role: AppRole,
    bookingId: string,
    dto: CancelBookingDto,
  ) {
    assertCanManage(role);
    const result = await this.dbService.withRlsContext(
      ctxFor(tenantId, userId, role),
      async (tx) => {
        const rows = await tx
          .select()
          .from(schema.bookings)
          .where(and(eq(schema.bookings.id, bookingId), eq(schema.bookings.tenantId, tenantId)))
          .limit(1);
        const existing = rows[0];
        if (!existing) {
          throw new NotFoundException({
            error: { code: 'BOOKING_NOT_FOUND', message: 'Rezervace nenalezena.' },
          });
        }
        if (existing.status === 'cancelled') {
          throw new BadRequestException({
            error: { code: 'ALREADY_CANCELLED', message: 'Rezervace už je zrušena.' },
          });
        }

        const [updated] = await tx
          .update(schema.bookings)
          .set({
            status: 'cancelled',
            cancelledAt: new Date(),
            cancelledReason: dto.reason ?? null,
            updatedAt: new Date(),
          })
          .where(eq(schema.bookings.id, bookingId))
          .returning();

        await tx.insert(schema.bookingStatusHistory).values({
          tenantId,
          bookingId,
          fromStatus: existing.status,
          toStatus: 'cancelled',
          changedBy: userId,
          reason: dto.reason ?? null,
        });

        // Motor 1 (10.21): uvolni navázané zdroje.
        await tx
          .update(schema.bookingResources)
          .set({ status: 'cancelled' })
          .where(eq(schema.bookingResources.bookingId, bookingId));

        // Připomínky a výzvy k potvrzení zrušeného termínu už neposílat.
        await cancelPendingBookingNotifications(tx, tenantId, [bookingId]);

        return updated!;
      },
    );

    if (dto.notifyCustomer) {
      await this.sendBookingEmail(tenantId, result, 'booking_cancelled', { reason: dto.reason });
    }

    // Refund pokud byl drive odpocteny (time/bundle/credit-pack — co matchne).
    // Vsechna volani jsou idempotentni; jen ten typ co matchne vrati neco.
    try {
      await this.timePacks.refundForBooking({
        tenantId,
        bookingId: result.id,
        performedBy: userId,
      });
    } catch {
      // ignoruj — neblokuje cancel
    }
    try {
      await this.bundlePacks.refundForBooking({
        tenantId,
        bookingId: result.id,
        performedBy: userId,
      });
    } catch {
      // ignoruj — neblokuje cancel
    }
    try {
      await this.creditPacks.refundForBooking({
        tenantId,
        bookingId: result.id,
        performedBy: userId,
      });
    } catch {
      // ignoruj — neblokuje cancel
    }

    await this.emitBookingEvent('booking_cancelled', tenantId, result, 'admin', dto.reason);

    // Google Calendar sync — smaz event (best-effort, errors swallowed)
    void this.calendars.bookingCancelled(tenantId, result.id);

    return result;
  }

  async reschedule(
    tenantId: string,
    userId: string,
    role: AppRole,
    bookingId: string,
    dto: RescheduleBookingDto,
  ) {
    assertCanManage(role);

    const result = await this.dbService.withRlsContext(
      ctxFor(tenantId, userId, role),
      async (tx) => {
        const rows = await tx
          .select()
          .from(schema.bookings)
          .where(and(eq(schema.bookings.id, bookingId), eq(schema.bookings.tenantId, tenantId)))
          .limit(1);
        const existing = rows[0];
        if (!existing) {
          throw new NotFoundException({
            error: { code: 'BOOKING_NOT_FOUND', message: 'Rezervace nenalezena.' },
          });
        }
        if (existing.status === 'cancelled' || existing.status === 'completed') {
          throw new BadRequestException({
            error: {
              code: 'CANNOT_RESCHEDULE',
              message: 'Zrušenou nebo dokončenou rezervaci nelze přesunout.',
            },
          });
        }

        // Načti service pro buffer čas
        const svcRows = await tx
          .select()
          .from(schema.services)
          .where(eq(schema.services.id, existing.serviceId))
          .limit(1);
        const service = svcRows[0]!;

        // Přesun drží délku rezervace (i ručně změněnou); novou délku jde zadat.
        const oldDurationMinutes = Math.round(
          (existing.endsAt.getTime() - existing.startsAt.getTime()) / 60_000,
        );
        const durationMinutes = dto.newDurationMinutes ?? oldDurationMinutes;
        const newStartsAt = new Date(dto.newStartsAt);
        const newEndsAt = new Date(newStartsAt.getTime() + durationMinutes * 60_000);
        const newBufferStartsAt = new Date(
          newStartsAt.getTime() - service.bufferBeforeMinutes * 60_000,
        );
        const newBufferEndsAt = new Date(newEndsAt.getTime() + service.bufferAfterMinutes * 60_000);

        try {
          const [updated] = await tx
            .update(schema.bookings)
            .set({
              startsAt: newStartsAt,
              endsAt: newEndsAt,
              bufferStartsAt: newBufferStartsAt,
              bufferEndsAt: newBufferEndsAt,
              employeeId: dto.newEmployeeId ?? existing.employeeId,
              updatedAt: new Date(),
            })
            .where(eq(schema.bookings.id, bookingId))
            .returning();

          await tx.insert(schema.bookingStatusHistory).values({
            tenantId,
            bookingId,
            fromStatus: existing.status,
            toStatus: existing.status, // status sám se nemění
            changedBy: userId,
            reason: dto.reason ?? 'reschedule',
            metadata: {
              action: 'rescheduled',
              oldStartsAt: existing.startsAt.toISOString(),
              newStartsAt: newStartsAt.toISOString(),
              ...(durationMinutes !== oldDurationMinutes && {
                oldDurationMinutes,
                newDurationMinutes: durationMinutes,
              }),
            },
          });

          // Motor 1 (10.21): posuň zámky navázaných zdrojů na nový čas
          // (EXCLUDE odhalí kolizi → 23P01 → SLOT_TAKEN).
          await tx
            .update(schema.bookingResources)
            .set({ bufferStartsAt: newBufferStartsAt, bufferEndsAt: newBufferEndsAt })
            .where(
              and(
                eq(schema.bookingResources.bookingId, bookingId),
                eq(schema.bookingResources.status, 'active'),
              ),
            );

          // Připomínka starého termínu neplatí — po commitu se naplánuje nová.
          await cancelPendingBookingNotifications(
            tx,
            tenantId,
            [bookingId],
            ['booking_reminder'],
            'booking_rescheduled',
          );

          return { booking: updated!, oldStartsAt: existing.startsAt };
        } catch (err) {
          const e = err as { code?: string; cause?: { code?: string } };
          const pgCode = e.code ?? e.cause?.code;
          if (pgCode === '23P01') {
            throw new BadRequestException({
              error: {
                code: 'SLOT_TAKEN',
                message: 'Nový čas je obsazený, vyber jiný.',
              },
            });
          }
          throw err;
        }
      },
    );

    if (dto.notifyCustomer) {
      await this.sendBookingEmail(tenantId, result.booking, 'booking_rescheduled', {
        oldStartsAt: result.oldStartsAt.toISOString(),
      });
    }

    await this.reminders.scheduleForBooking(tenantId, result.booking);

    // Google Calendar — přesuň událost (dřív zůstala na starém čase).
    void this.calendars.bookingRescheduled(tenantId, result.booking);

    await this.emitBookingEvent(
      'booking_rescheduled',
      tenantId,
      result.booking,
      'admin',
      dto.reason,
    );

    return result.booking;
  }

  // ─── Mark no-show + completed (sprint 2.5 phase 2) ──────────────────

  async markNoShow(tenantId: string, userId: string, role: AppRole, bookingId: string) {
    return this.changeStatus(tenantId, userId, role, bookingId, 'no_show', 'booking_no_show');
  }

  /** Cena, interní poznámka a značka „zákazník dorazil" z detailu rezervace. */
  async updateDetails(
    tenantId: string,
    userId: string,
    role: AppRole,
    bookingId: string,
    dto: UpdateBookingDetailsDto,
  ) {
    return this.dbService.withRlsContext({ tenantId, userId, role }, async (tx) => {
      const [b] = await tx
        .select()
        .from(schema.bookings)
        .where(and(eq(schema.bookings.id, bookingId), eq(schema.bookings.tenantId, tenantId)))
        .limit(1);
      if (!b) {
        throw new NotFoundException({
          error: { code: 'BOOKING_NOT_FOUND', message: 'Rezervace nenalezena.' },
        });
      }
      if (dto.priceHellers !== undefined && b.status !== 'pending' && b.status !== 'confirmed') {
        // Po dokončení už z ceny vznikla tržba a provize — měnit jen přes refundaci.
        throw new BadRequestException({
          error: {
            code: 'PRICE_LOCKED',
            message: 'Cenu lze měnit jen u čekající nebo potvrzené rezervace.',
          },
        });
      }
      const meta = { ...((b.metadata as Record<string, unknown> | null) ?? {}) };
      if (dto.priceHellers !== undefined && dto.priceHellers !== b.pricePaidHellers) {
        if (meta.listPriceHellers === undefined) meta.listPriceHellers = b.pricePaidHellers;
        meta.manualPrice = true;
      }
      if (dto.arrived === true) meta.arrivedAt = new Date().toISOString();
      if (dto.arrived === false) delete meta.arrivedAt;
      const [updated] = await tx
        .update(schema.bookings)
        .set({
          ...(dto.priceHellers !== undefined && { pricePaidHellers: dto.priceHellers }),
          ...(dto.internalNote !== undefined && { internalNote: dto.internalNote }),
          metadata: meta,
          updatedAt: new Date(),
        })
        .where(eq(schema.bookings.id, bookingId))
        .returning();
      return updated!;
    });
  }

  /** Schválení online rezervace čekající na salon (ruční schvalování). */
  async approve(tenantId: string, userId: string, role: AppRole, bookingId: string) {
    assertCanManage(role);
    const updated = await this.dbService.withRlsContext(
      ctxFor(tenantId, userId, role),
      async (tx) => {
        const [existing] = await tx
          .select()
          .from(schema.bookings)
          .where(and(eq(schema.bookings.id, bookingId), eq(schema.bookings.tenantId, tenantId)))
          .limit(1);
        if (!existing) {
          throw new NotFoundException({
            error: { code: 'BOOKING_NOT_FOUND', message: 'Rezervace nenalezena.' },
          });
        }
        if (existing.status !== 'pending') {
          throw new BadRequestException({
            error: { code: 'INVALID_STATUS_CHANGE', message: 'Rezervace nečeká na schválení.' },
          });
        }
        const [row] = await tx
          .update(schema.bookings)
          .set({ status: 'confirmed', updatedAt: new Date() })
          .where(eq(schema.bookings.id, bookingId))
          .returning();
        await tx.insert(schema.bookingStatusHistory).values({
          tenantId,
          bookingId,
          fromStatus: 'pending',
          toStatus: 'confirmed',
          changedBy: userId,
          reason: 'admin_approved',
        });
        return row!;
      },
    );
    await this.sendBookingEmail(tenantId, updated, 'booking_confirmed');
    return updated;
  }

  /**
   * Hromadná rezervace 2–10 lidí na stejnou službu a čas (každý u svého
   * pracovníka). Všechny rezervace visí na kartě objednavatele, ten dostane
   * jedno shrnutí. Selže-li kterákoli, už založené se smažou (vše, nebo nic).
   */
  async adminCreateGroup(
    tenantId: string,
    userId: string,
    role: AppRole,
    dto: AdminGroupBookingDto,
  ) {
    assertCanManage(role);
    const parts = dto.organizerName.trim().split(/\s+/);
    // Karta objednavatele předem — jednotlivé rezervace ji pak najdou podle kontaktu.
    await this.dbService.withRlsContext(ctxFor(tenantId, userId, role), (tx) =>
      this.customers.findOrCreate(tx, tenantId, {
        firstName: parts[0] ?? dto.organizerName,
        lastName: parts.slice(1).join(' ') || (parts[0] ?? dto.organizerName),
        email: dto.organizerEmail ?? null,
        phone: dto.organizerPhone ?? null,
      }),
    );
    const groupId = randomUUID();
    const created: Array<typeof schema.bookings.$inferSelect> = [];
    try {
      for (const p of dto.people) {
        created.push(
          await this.adminCreate(tenantId, userId, role, {
            serviceId: dto.serviceId,
            employeeId: p.employeeId,
            startsAt: dto.startsAt,
            customerName: p.name.length >= 2 ? p.name : `${p.name} (${dto.organizerName})`,
            customerEmail: dto.organizerEmail ?? null,
            customerPhone: dto.organizerPhone ?? null,
            customerNote: dto.note ?? null,
            skipEmail: true,
            resourceIds: [],
            walkIn: false,
          }),
        );
      }
    } catch (err) {
      if (created.length > 0) {
        await this.dbService.withRlsContext(ctxFor(tenantId, userId, role), (tx) =>
          tx.delete(schema.bookings).where(
            inArray(
              schema.bookings.id,
              created.map((b) => b.id),
            ),
          ),
        );
      }
      throw err;
    }
    const group = { id: groupId, size: created.length, organizerName: dto.organizerName };
    await this.dbService.withRlsContext(ctxFor(tenantId, userId, role), (tx) =>
      tx
        .update(schema.bookings)
        .set({
          metadata: sql`${schema.bookings.metadata} || ${JSON.stringify({ group })}::jsonb`,
        })
        .where(
          inArray(
            schema.bookings.id,
            created.map((b) => b.id),
          ),
        ),
    );
    // Jedno shrnutí objednavateli (e-mailem, jinak nic — SMS by byla dlouhá).
    if (dto.organizerEmail) {
      const t = await this.dbService.withRlsContext(serviceContext(tenantId), async (tx) => {
        const [tenant] = await tx
          .select({ name: schema.tenants.name, timezone: schema.tenants.timezone })
          .from(schema.tenants)
          .where(eq(schema.tenants.id, tenantId))
          .limit(1);
        const [svc] = await tx
          .select({ name: schema.services.name })
          .from(schema.services)
          .where(eq(schema.services.id, dto.serviceId))
          .limit(1);
        return { tenant: tenant!, service: svc! };
      });
      const termin = new Date(dto.startsAt).toLocaleString('cs-CZ', {
        timeZone: t.tenant.timezone,
        dateStyle: 'full',
        timeStyle: 'short',
      });
      await this.email.enqueue({
        tenantId,
        templateCode: 'custom',
        recipient: dto.organizerEmail,
        relatedBookingId: created[0]!.id,
        vars: {
          __customSubject: `Skupinová rezervace (${created.length} osob) — ${t.tenant.name}`,
          __customBody: `Dobrý den ${dto.organizerName},\n\npotvrzujeme skupinovou rezervaci v ${t.tenant.name}.\n\nSlužba: ${t.service.name}\nTermín: ${termin}\n\n${created
            .map((b, i) => `${i + 1}. ${b.customerName} (č. ${b.referenceCode})`)
            .join('\n')}\n\nTým ${t.tenant.name}`,
        },
      });
    }
    return { groupId, bookings: created };
  }

  async markCompleted(tenantId: string, userId: string, role: AppRole, bookingId: string) {
    return this.changeStatus(tenantId, userId, role, bookingId, 'completed', 'booking_completed');
  }

  private async changeStatus(
    tenantId: string,
    userId: string,
    role: AppRole,
    bookingId: string,
    newStatus: 'no_show' | 'completed',
    eventType: TriggerEvent,
  ) {
    assertCanManage(role);
    let stampReward: { code: string; percent: number; required: number } | null = null;
    const result = await this.dbService.withRlsContext(
      ctxFor(tenantId, userId, role),
      async (tx) => {
        const rows = await tx
          .select()
          .from(schema.bookings)
          .where(and(eq(schema.bookings.id, bookingId), eq(schema.bookings.tenantId, tenantId)))
          .limit(1);
        const existing = rows[0];
        if (!existing) {
          throw new NotFoundException({
            error: { code: 'BOOKING_NOT_FOUND', message: 'Rezervace nenalezena.' },
          });
        }
        if (existing.status === newStatus) {
          throw new BadRequestException({
            error: {
              code: 'INVALID_STATUS_CHANGE',
              message: `Rezervace už má stav '${newStatus}'.`,
            },
          });
        }
        if (existing.status === 'cancelled') {
          throw new BadRequestException({
            error: {
              code: 'INVALID_STATUS_CHANGE',
              message: 'Zrušenou rezervaci nelze označit jako dokončenou/no-show.',
            },
          });
        }

        const [updated] = await tx
          .update(schema.bookings)
          .set({ status: newStatus, updatedAt: new Date() })
          .where(eq(schema.bookings.id, bookingId))
          .returning();

        await tx.insert(schema.bookingStatusHistory).values({
          tenantId,
          bookingId,
          fromStatus: existing.status,
          toStatus: newStatus,
          changedBy: userId,
          reason: newStatus === 'no_show' ? 'admin_marked_no_show' : 'admin_marked_completed',
        });

        // Věrnostní body za dokončenou rezervaci (sprint 10.8) — idempotentní.
        // Spotřeba materiálu služby ze skladu (Booksy mezera 11) — idempotentní.
        if (newStatus === 'completed') {
          await deductServiceUsage(tx, tenantId, bookingId, existing.serviceId);
        }
        if (newStatus === 'completed' && existing.customerId) {
          await this.loyalty.awardForBooking(tx, tenantId, existing.customerId, bookingId);
          stampReward = await this.loyalty.stampForBooking(
            tx,
            tenantId,
            existing.customerId,
            bookingId,
          );
        }

        return updated!;
      },
    );

    if (stampReward && result.customerEmail) {
      const reward = stampReward as { code: string; percent: number; required: number };
      const [t] = await this.dbService.withRlsContext(serviceContext(tenantId), (tx) =>
        tx
          .select({ name: schema.tenants.name })
          .from(schema.tenants)
          .where(eq(schema.tenants.id, tenantId))
          .limit(1),
      );
      const what = reward.percent === 100 ? 'služba zdarma' : `sleva ${reward.percent} %`;
      await this.email.enqueue({
        tenantId,
        templateCode: 'custom',
        recipient: result.customerEmail,
        relatedBookingId: result.id,
        vars: {
          __customSubject: `Plná razítková karta — ${what} (${t?.name ?? ''})`,
          __customBody: `Dobrý den ${result.customerName},\n\nděkujeme za ${reward.required}. návštěvu — vaše razítková karta je plná.\nOdměna: ${what} na příští návštěvu.\n\nKód: ${reward.code}\nZadejte ho při online rezervaci nebo ho řekněte na pokladně. Platí 6 měsíců.\n\nTým ${t?.name ?? ''}`,
        },
      });
    }

    await this.emitBookingEvent(eventType, tenantId, result, 'admin');
    return result;
  }

  // ─── Helper: email odeslání s lookup employee/tenant ────────────────

  private async sendBookingEmail(
    tenantId: string,
    booking: typeof schema.bookings.$inferSelect,
    templateCode: string,
    extraVars: { reason?: string | null; oldStartsAt?: string } = {},
  ): Promise<void> {
    const data = await this.dbService.withRlsContext(serviceContext(tenantId), async (tx) => {
      const empRows = booking.employeeId
        ? await tx
            .select()
            .from(schema.employees)
            .where(eq(schema.employees.id, booking.employeeId))
            .limit(1)
        : [];
      const svcRows = await tx
        .select()
        .from(schema.services)
        .where(eq(schema.services.id, booking.serviceId))
        .limit(1);
      const tenantRows = await tx
        .select()
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId))
        .limit(1);
      return {
        employee: empRows[0],
        service: svcRows[0]!,
        tenant: tenantRows[0]!,
      };
    });

    if (!booking.customerEmail) {
      await this.reminders.smsInsteadOfEmail({
        tenantId,
        bookingId: booking.id,
        phone: booking.customerPhone,
        templateCode,
        tenantName: data.tenant.name,
        serviceName: data.service.name,
        startsAt: booking.startsAt,
        timeZone: data.tenant.timezone,
        referenceCode: booking.referenceCode,
      });
      return;
    }
    await this.email.enqueue({
      tenantId,
      templateCode,
      recipient: booking.customerEmail,
      relatedBookingId: booking.id,
      vars: {
        customerName: booking.customerName,
        serviceName: data.service.name,
        employeeName: data.employee
          ? (data.employee.displayName ?? `${data.employee.firstName} ${data.employee.lastName}`)
          : 'Zaměstnanec',
        tenantName: data.tenant.name,
        startsAt: booking.startsAt.toISOString(),
        endsAt: booking.endsAt.toISOString(),
        referenceCode: booking.referenceCode,
        reason: extraVars.reason ?? undefined,
        oldStartsAt: extraVars.oldStartsAt,
      },
    });
  }

  // ─── Motor 1 (10.21): vícezdrojové navázání ──────────────────────────

  /** Naváže zdroje na rezervaci s ochranou proti překryvu (pre-check + DB EXCLUDE). */
  private async attachResources(
    tx: Database,
    tenantId: string,
    bookingId: string,
    resourceIds: string[],
    bufferStartsAt: Date,
    bufferEndsAt: Date,
  ): Promise<void> {
    const unique = [...new Set(resourceIds)];
    for (const resourceId of unique) {
      const [resource] = await tx
        .select({ id: schema.resources.id, name: schema.resources.name })
        .from(schema.resources)
        .where(
          and(
            eq(schema.resources.id, resourceId),
            eq(schema.resources.tenantId, tenantId),
            isNull(schema.resources.deletedAt),
          ),
        )
        .limit(1);
      if (!resource) {
        throw new NotFoundException({
          error: { code: 'RESOURCE_NOT_FOUND', message: 'Zdroj nenalezen.' },
        });
      }
      // Překryv: existující.start < nový.konec && existující.konec > nový.start.
      const clash = await tx
        .select({ id: schema.bookingResources.id })
        .from(schema.bookingResources)
        .where(
          and(
            eq(schema.bookingResources.tenantId, tenantId),
            eq(schema.bookingResources.resourceId, resourceId),
            eq(schema.bookingResources.status, 'active'),
            lt(schema.bookingResources.bufferStartsAt, bufferEndsAt),
            gt(schema.bookingResources.bufferEndsAt, bufferStartsAt),
          ),
        )
        .limit(1);
      if (clash.length > 0) {
        throw new BadRequestException({
          error: {
            code: 'RESOURCE_BUSY',
            message: `Zdroj „${resource.name}" je v daném čase obsazený.`,
          },
        });
      }
      await tx.insert(schema.bookingResources).values({
        tenantId,
        bookingId,
        resourceId,
        bufferStartsAt,
        bufferEndsAt,
        status: 'active',
      });
    }
  }

  /** Vrátí zdroje navázané na rezervaci. */
  async listResources(tenantId: string, userId: string, role: AppRole, bookingId: string) {
    assertCanManage(role);
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      return tx
        .select({
          id: schema.bookingResources.id,
          resourceId: schema.bookingResources.resourceId,
          resourceName: schema.resources.name,
          role: schema.bookingResources.role,
          startsAt: schema.bookingResources.bufferStartsAt,
          endsAt: schema.bookingResources.bufferEndsAt,
          status: schema.bookingResources.status,
        })
        .from(schema.bookingResources)
        .leftJoin(schema.resources, eq(schema.resources.id, schema.bookingResources.resourceId))
        .where(
          and(
            eq(schema.bookingResources.bookingId, bookingId),
            eq(schema.bookingResources.tenantId, tenantId),
          ),
        );
    });
  }
}
