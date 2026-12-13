// ClassSessionsService — skupinové lekce (sprint 10.0).
//
// Skupinová lekce = jeden trenér, kapacita N. Účastník = booking se session_id.
// Kapacitu hlídáme atomicky podmíněným UPDATE:
//   UPDATE class_sessions SET booked_count = booked_count + 1
//   WHERE id=? AND status='open' AND booked_count < capacity RETURNING ...
// UPDATE zamkne řádek a znovu vyhodnotí podmínku, takže dva souběžní zájemci
// o poslední místo nemohou projít oba (druhý dostane 0 řádků → SESSION_FULL).
// Dvojí přihlášení blokuje partial UNIQUE index bookings_session_customer_uniq.

import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, gt, gte, isNull, isNotNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import { schema } from '@reserved/db';
import { type AppRole, type TenantContext, serviceContext } from '@reserved/rls-multitenancy';
import { nazevProduktu } from '@reserved/utils';
import type { Database } from '../db/db.service.js';
import { randomBytes } from 'node:crypto';
import { DbService } from '../db/db.service.js';
import {
  extractBookingRules,
  extractDynamicPricing,
  computeDynamicClassPrice,
} from '../settings/settings.types.js';
import { CustomersService } from '../customers/customers.service.js';
import { TimePacksService } from '../time-packs/time-packs.service.js';
import { BundlePacksService } from '../bundle-packs/bundle-packs.service.js';
import { CreditPacksService } from '../credit-packs/credit-packs.service.js';
import { MakeupService } from '../makeup/makeup.service.js';
import { EmailService } from '../email/email.service.js';
import type {
  ClassSessionListStatus,
  CreateClassSessionDto,
  CreateRecurrenceDto,
  JoinClassSessionDto,
  UpdateClassSessionDto,
} from './dto/class-session.dto.js';
import { recurrenceOccurrences } from './recurrence-occurrences.js';

const MANAGE_ROLES: AppRole[] = ['owner', 'manager', 'employee', 'receptionist'];

function ctxFor(tenantId: string, userId: string, role: AppRole): TenantContext {
  return { tenantId, userId, role };
}

function assertCanManage(role: AppRole): void {
  if (!MANAGE_ROLES.includes(role)) {
    throw new ForbiddenException({
      error: {
        code: 'INSUFFICIENT_ROLE',
        message: 'Pouze zaměstnanec, recepce, manager nebo owner mohou spravovat lekce.',
      },
    });
  }
}

function generateReferenceCode(): string {
  const part = () =>
    randomBytes(2)
      .toString('hex')
      .toUpperCase()
      .replace(/[0OIL1]/g, 'X');
  return `L-${part()}-${part()}`;
}

@Injectable()
export class ClassSessionsService {
  constructor(
    @Inject(DbService) private readonly dbService: DbService,
    @Inject(CustomersService) private readonly customers: CustomersService,
    @Inject(TimePacksService) private readonly timePacks: TimePacksService,
    @Inject(BundlePacksService) private readonly bundlePacks: BundlePacksService,
    @Inject(CreditPacksService) private readonly creditPacks: CreditPacksService,
    @Inject(MakeupService) private readonly makeup: MakeupService,
    @Inject(EmailService) private readonly email: EmailService,
  ) {}

  // ─── Permanentky / balíčky na lekce (sprint 10.12) ──────────────────

  /** Odečte vhodný balíček za účast na lekci (priorita time → bundle → credit).
   *  Best-effort — selhání odečtu neblokuje rezervaci (klient platí jinak). */
  private async deductPacksForBooking(b: typeof schema.bookings.$inferSelect): Promise<void> {
    if (!b.customerId) return;
    try {
      const timeHit = await this.timePacks.deductForBooking({
        tenantId: b.tenantId,
        customerId: b.customerId,
        bookingId: b.id,
        serviceId: b.serviceId,
        branchId: b.branchId,
        bookingStartsAt: b.startsAt,
        performedBy: null,
      });
      if (!timeHit) {
        const bundleHit = await this.bundlePacks.deductForBooking({
          tenantId: b.tenantId,
          customerId: b.customerId,
          bookingId: b.id,
          serviceId: b.serviceId,
          branchId: b.branchId,
          performedBy: null,
        });
        if (!bundleHit) {
          await this.creditPacks.deductForBooking({
            tenantId: b.tenantId,
            customerId: b.customerId,
            bookingId: b.id,
            serviceId: b.serviceId,
            branchId: b.branchId,
            performedBy: null,
          });
        }
      }
    } catch {
      // odečet permanentky neblokuje přihlášení
    }
  }

  /** Vrátí dříve odečtený balíček při zrušení účasti (idempotentní per typ). */
  private async refundPacksForBooking(tenantId: string, bookingId: string): Promise<void> {
    try {
      await this.timePacks.refundForBooking({ tenantId, bookingId, performedBy: null });
    } catch {
      // ignoruj
    }
    try {
      await this.bundlePacks.refundForBooking({ tenantId, bookingId, performedBy: null });
    } catch {
      // ignoruj
    }
    try {
      await this.creditPacks.refundForBooking({ tenantId, bookingId, performedBy: null });
    } catch {
      // ignoruj
    }
  }

  // ─── Vypsání lekce ──────────────────────────────────────────────────

  async create(tenantId: string, userId: string, role: AppRole, dto: CreateClassSessionDto) {
    assertCanManage(role);
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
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

      const capacity = dto.capacity ?? service.capacity;
      const isEms = !!dto.resourceId;
      if (capacity < 2 && !isEms) {
        throw new BadRequestException({
          error: {
            code: 'CAPACITY_TOO_LOW',
            message:
              'Skupinová lekce potřebuje kapacitu ≥ 2. EMS lekci vytvoř s přístrojem (resourceId); ' +
              'pro individuální termín 1:1 použij běžnou rezervaci.',
          },
        });
      }

      // EMS: ověř, že přístroj patří tenantovi a je aktivní.
      let resourceBranchId: string | null = null;
      if (dto.resourceId) {
        const r = await tx
          .select({ branchId: schema.resources.branchId })
          .from(schema.resources)
          .where(
            and(
              eq(schema.resources.id, dto.resourceId),
              eq(schema.resources.tenantId, tenantId),
              isNull(schema.resources.deletedAt),
            ),
          )
          .limit(1);
        if (!r[0]) {
          throw new NotFoundException({
            error: { code: 'RESOURCE_NOT_FOUND', message: 'Přístroj/zdroj nenalezen.' },
          });
        }
        resourceBranchId = r[0].branchId;
      }

      // Resolve branch: explicitní > pobočka trenéra > pobočka přístroje > default tenanta.
      let branchId = dto.branchId ?? null;
      if (!branchId && dto.employeeId) {
        const empBranch = await tx
          .select({ branchId: schema.employeeBranches.branchId })
          .from(schema.employeeBranches)
          .where(eq(schema.employeeBranches.employeeId, dto.employeeId))
          .limit(1);
        branchId = empBranch[0]?.branchId ?? null;
      }
      if (!branchId) branchId = resourceBranchId;
      if (!branchId) {
        const def = await tx
          .select({ id: schema.branches.id })
          .from(schema.branches)
          .where(eq(schema.branches.tenantId, tenantId))
          .limit(1);
        branchId = def[0]?.id ?? null;
      }
      if (!branchId) {
        throw new BadRequestException({
          error: { code: 'BRANCH_REQUIRED', message: 'Nelze určit pobočku — vyber.' },
        });
      }

      const startsAt = new Date(dto.startsAt);
      const endsAt = new Date(startsAt.getTime() + service.durationMinutes * 60_000);
      const bufferStartsAt = new Date(startsAt.getTime() - service.bufferBeforeMinutes * 60_000);
      const bufferEndsAt = new Date(endsAt.getTime() + service.bufferAfterMinutes * 60_000);

      // Překryv trenéra — vždy (trenér nemůže vést dvě lekce naráz). Jen pro
      // lekce bez přístroje; DB EXCLUDE class_sessions_employee_no_overlap je
      // tvrdá pojistka proti souběhu, tohle dává hezkou hlášku.
      if (dto.employeeId && !dto.resourceId) {
        const clash = await tx
          .select({ id: schema.classSessions.id })
          .from(schema.classSessions)
          .where(
            and(
              eq(schema.classSessions.tenantId, tenantId),
              eq(schema.classSessions.employeeId, dto.employeeId),
              eq(schema.classSessions.status, 'open'),
              isNull(schema.classSessions.resourceId),
              // překryv půlotevřených intervalů: existující.start < nový.konec && existující.konec > nový.start
              lt(schema.classSessions.bufferStartsAt, bufferEndsAt),
              gt(schema.classSessions.bufferEndsAt, bufferStartsAt),
            ),
          )
          .limit(1);
        if (clash.length > 0) {
          throw new BadRequestException({
            error: {
              code: 'TRAINER_BUSY',
              message: 'Tento trenér má v daném čase už vypsanou lekci. Vyber jiný čas.',
            },
          });
        }
      }

      // Pobočková ochrana proti překryvu (přepínač oneTrainingPerBranch).
      // Platí jen pro skupinové lekce bez konkrétního přístroje (EMS sdílené stroje).
      // Per-přístrojový model (resourceId) běží paralelně → nehlídáme.
      if (!dto.resourceId) {
        const [t] = await tx
          .select({ settings: schema.tenants.settings })
          .from(schema.tenants)
          .where(eq(schema.tenants.id, tenantId))
          .limit(1);
        const rules = extractBookingRules(t?.settings);
        if (rules.oneTrainingPerBranch) {
          const overlap = await tx
            .select({ id: schema.classSessions.id })
            .from(schema.classSessions)
            .where(
              and(
                eq(schema.classSessions.tenantId, tenantId),
                eq(schema.classSessions.branchId, branchId),
                eq(schema.classSessions.status, 'open'),
                isNull(schema.classSessions.resourceId),
                lt(schema.classSessions.bufferStartsAt, bufferEndsAt),
                gt(schema.classSessions.bufferEndsAt, bufferStartsAt),
              ),
            )
            .limit(1);
          if (overlap.length > 0) {
            throw new BadRequestException({
              error: {
                code: 'BRANCH_BUSY',
                message: 'Provozovna má v tomto čase už vypsaný jiný trénink.',
              },
            });
          }
        }
      }

      try {
        const [session] = await tx
          .insert(schema.classSessions)
          .values({
            tenantId,
            branchId,
            serviceId: dto.serviceId,
            employeeId: dto.employeeId ?? null,
            resourceId: dto.resourceId ?? null,
            startsAt,
            endsAt,
            bufferStartsAt,
            bufferEndsAt,
            capacity,
            bookedCount: 0,
            status: 'open',
            spotCount: dto.spotCount ?? 0,
            minAge: dto.minAge ?? null,
            maxAge: dto.maxAge ?? null,
            prerequisiteServiceId: dto.prerequisiteServiceId ?? null,
          })
          .returning();

        return session!;
      } catch (err) {
        const e = err as {
          code?: string;
          constraint_name?: string;
          cause?: { code?: string; constraint_name?: string };
        };
        const pgCode = e.code ?? e.cause?.code;
        if (pgCode === '23P01') {
          const constraint = e.constraint_name ?? e.cause?.constraint_name ?? '';
          if (constraint.includes('employee')) {
            // EXCLUDE class_sessions_employee_no_overlap — trenér už v tom čase lekci má.
            throw new BadRequestException({
              error: {
                code: 'TRAINER_BUSY',
                message: 'Tento trenér má v daném čase už vypsanou lekci. Vyber jiný čas.',
              },
            });
          }
          // EXCLUDE class_sessions_resource_no_overlap — přístroj je v tom čase obsazený.
          throw new BadRequestException({
            error: {
              code: 'MACHINE_TAKEN',
              message:
                'Tento přístroj má v daném čase už vypsanou lekci. Vyber jiný čas nebo přístroj.',
            },
          });
        }
        throw err;
      }
    });
  }

  // ─── Editace vypsané lekce ──────────────────────────────────────────

  /**
   * Upraví vypsanou lekci (čas, trenér, přístroj, kapacita, věk, prerekvizita).
   *
   * Kolize (trenér, přístroj, pobočka) se vyhodnocují znovu v aplikaci — DB
   * EXCLUDE omezení jsou jen pojistka a vracela by neurčitou 23P01.
   *
   * Při změně času se MUSÍ posunout i rezervace účastníků. To je bezpečné:
   * `bookings_no_overlap` je od migrace 0050 částečný a platí jen pro
   * `session_id IS NULL`, takže rezervace účastníků lekce pod něj nepadají
   * (jinak by dvě lekce téhož trenéra v řadě shodily posun na 23P01).
   */
  async update(
    tenantId: string,
    userId: string,
    role: AppRole,
    sessionId: string,
    dto: UpdateClassSessionDto,
  ) {
    assertCanManage(role);

    const result = await this.dbService.withRlsContext(
      ctxFor(tenantId, userId, role),
      async (tx) => {
        const [session] = await tx
          .select()
          .from(schema.classSessions)
          .where(
            and(
              eq(schema.classSessions.id, sessionId),
              eq(schema.classSessions.tenantId, tenantId),
            ),
          )
          .limit(1);
        if (!session) {
          throw new NotFoundException({
            error: { code: 'SESSION_NOT_FOUND', message: 'Lekce nenalezena.' },
          });
        }
        if (session.status !== 'open') {
          throw new BadRequestException({
            error: {
              code: 'SESSION_NOT_EDITABLE',
              message:
                session.status === 'cancelled'
                  ? 'Zrušenou lekci nelze upravit. Vypiš novou.'
                  : 'Dokončenou lekci nelze upravit.',
            },
          });
        }

        // Cílové hodnoty: co nepřišlo, zůstává. `null` = odebrat.
        const employeeId =
          dto.employeeId !== undefined ? dto.employeeId : (session.employeeId ?? null);
        const resourceId =
          dto.resourceId !== undefined ? dto.resourceId : (session.resourceId ?? null);
        const capacity = dto.capacity ?? session.capacity;
        const minAge = dto.minAge !== undefined ? dto.minAge : (session.minAge ?? null);
        const maxAge = dto.maxAge !== undefined ? dto.maxAge : (session.maxAge ?? null);
        const prerequisiteServiceId =
          dto.prerequisiteServiceId !== undefined
            ? dto.prerequisiteServiceId
            : (session.prerequisiteServiceId ?? null);

        // Kapacitu nelze snížit pod počet už přihlášených.
        if (capacity < session.bookedCount) {
          throw new BadRequestException({
            error: {
              code: 'CAPACITY_BELOW_BOOKED',
              message: `Lekci už má zarezervováno ${session.bookedCount} klientů — kapacitu nelze snížit na ${capacity}.`,
            },
          });
        }
        // Stejné pravidlo jako při vypsání: skupinová lekce ≥ 2, kapacita 1 jen s přístrojem.
        if (capacity < 2 && !resourceId) {
          throw new BadRequestException({
            error: {
              code: 'CAPACITY_TOO_LOW',
              message:
                'Skupinová lekce potřebuje kapacitu ≥ 2. Kapacitu 1 lze nastavit jen lekci s přístrojem.',
            },
          });
        }

        const [service] = await tx
          .select()
          .from(schema.services)
          .where(eq(schema.services.id, session.serviceId))
          .limit(1);
        if (!service) {
          throw new NotFoundException({
            error: { code: 'SERVICE_NOT_FOUND', message: 'Služba lekce nenalezena.' },
          });
        }

        const timeChanged = dto.startsAt !== undefined;
        const startsAt = timeChanged ? new Date(dto.startsAt!) : session.startsAt;
        const endsAt = new Date(startsAt.getTime() + service.durationMinutes * 60_000);
        const bufferStartsAt = new Date(startsAt.getTime() - service.bufferBeforeMinutes * 60_000);
        const bufferEndsAt = new Date(endsAt.getTime() + service.bufferAfterMinutes * 60_000);

        // Nový termín nesmí ležet v minulosti — posunout lekci dozadu by posunulo
        // dozadu i rezervace účastníků, což nedává smysl.
        if (timeChanged && startsAt.getTime() < Date.now()) {
          throw new BadRequestException({
            error: {
              code: 'SESSION_STARTS_IN_PAST',
              message: 'Nový začátek lekce leží v minulosti. Vyber budoucí termín.',
            },
          });
        }

        // Přístroj: ověř, že patří tenantovi a není smazaný.
        let resourceBranchId: string | null = null;
        if (resourceId) {
          const [r] = await tx
            .select({ branchId: schema.resources.branchId })
            .from(schema.resources)
            .where(
              and(
                eq(schema.resources.id, resourceId),
                eq(schema.resources.tenantId, tenantId),
                isNull(schema.resources.deletedAt),
              ),
            )
            .limit(1);
          if (!r) {
            throw new NotFoundException({
              error: { code: 'RESOURCE_NOT_FOUND', message: 'Přístroj/zdroj nenalezen.' },
            });
          }
          resourceBranchId = r.branchId;
        }
        const branchId = resourceBranchId ?? session.branchId;

        // ─── Kolize (stejná pravidla jako POST, ale bez sebe sama) ───
        if (employeeId && !resourceId) {
          const clash = await tx
            .select({ id: schema.classSessions.id })
            .from(schema.classSessions)
            .where(
              and(
                eq(schema.classSessions.tenantId, tenantId),
                eq(schema.classSessions.employeeId, employeeId),
                eq(schema.classSessions.status, 'open'),
                isNull(schema.classSessions.resourceId),
                ne(schema.classSessions.id, sessionId),
                lt(schema.classSessions.bufferStartsAt, bufferEndsAt),
                gt(schema.classSessions.bufferEndsAt, bufferStartsAt),
              ),
            )
            .limit(1);
          if (clash.length > 0) {
            throw new BadRequestException({
              error: {
                code: 'TRAINER_BUSY',
                message: 'Tento trenér má v daném čase už vypsanou lekci. Vyber jiný čas.',
              },
            });
          }
        }

        if (resourceId) {
          const clash = await tx
            .select({ id: schema.classSessions.id })
            .from(schema.classSessions)
            .where(
              and(
                eq(schema.classSessions.tenantId, tenantId),
                eq(schema.classSessions.resourceId, resourceId),
                eq(schema.classSessions.status, 'open'),
                ne(schema.classSessions.id, sessionId),
                lt(schema.classSessions.bufferStartsAt, bufferEndsAt),
                gt(schema.classSessions.bufferEndsAt, bufferStartsAt),
              ),
            )
            .limit(1);
          if (clash.length > 0) {
            throw new BadRequestException({
              error: {
                code: 'MACHINE_TAKEN',
                message:
                  'Tento přístroj má v daném čase už vypsanou lekci. Vyber jiný čas nebo přístroj.',
              },
            });
          }
        }

        if (!resourceId) {
          const [t] = await tx
            .select({ settings: schema.tenants.settings })
            .from(schema.tenants)
            .where(eq(schema.tenants.id, tenantId))
            .limit(1);
          if (extractBookingRules(t?.settings).oneTrainingPerBranch) {
            const overlap = await tx
              .select({ id: schema.classSessions.id })
              .from(schema.classSessions)
              .where(
                and(
                  eq(schema.classSessions.tenantId, tenantId),
                  eq(schema.classSessions.branchId, branchId),
                  eq(schema.classSessions.status, 'open'),
                  isNull(schema.classSessions.resourceId),
                  ne(schema.classSessions.id, sessionId),
                  lt(schema.classSessions.bufferStartsAt, bufferEndsAt),
                  gt(schema.classSessions.bufferEndsAt, bufferStartsAt),
                ),
              )
              .limit(1);
            if (overlap.length > 0) {
              throw new BadRequestException({
                error: {
                  code: 'BRANCH_BUSY',
                  message: 'Provozovna má v tomto čase už vypsaný jiný trénink.',
                },
              });
            }
          }
        }

        // ─── Zápis ───────────────────────────────────────────────────
        let updated;
        try {
          [updated] = await tx
            .update(schema.classSessions)
            .set({
              employeeId,
              resourceId,
              branchId,
              capacity,
              minAge,
              maxAge,
              prerequisiteServiceId,
              startsAt,
              endsAt,
              bufferStartsAt,
              bufferEndsAt,
              updatedAt: new Date(),
            })
            .where(eq(schema.classSessions.id, sessionId))
            .returning();
        } catch (err) {
          // Pojistka: kdyby kolize proklouzla mezi kontrolou a zápisem (souběh).
          const e = err as {
            code?: string;
            constraint_name?: string;
            cause?: { code?: string; constraint_name?: string };
          };
          if ((e.code ?? e.cause?.code) === '23P01') {
            const constraint = e.constraint_name ?? e.cause?.constraint_name ?? '';
            throw new BadRequestException({
              error: {
                code: constraint.includes('employee') ? 'TRAINER_BUSY' : 'MACHINE_TAKEN',
                message: 'Termín se mezitím obsadil. Zkus jiný čas.',
              },
            });
          }
          throw err;
        }

        // Posun rezervací účastníků — musí jít ruku v ruce se změnou času lekce,
        // jinak by účastníkům zůstal starý termín v kalendáři i v připomínkách.
        let movedParticipants: Array<{
          id: string;
          customerName: string;
          customerEmail: string | null;
          referenceCode: string;
        }> = [];
        if (timeChanged && startsAt.getTime() !== session.startsAt.getTime()) {
          movedParticipants = await tx
            .update(schema.bookings)
            .set({ startsAt, endsAt, bufferStartsAt, bufferEndsAt, updatedAt: new Date() })
            .where(
              and(
                eq(schema.bookings.tenantId, tenantId),
                eq(schema.bookings.sessionId, sessionId),
                sql`${schema.bookings.status} NOT IN ('cancelled', 'no_show')`,
              ),
            )
            .returning({
              id: schema.bookings.id,
              customerName: schema.bookings.customerName,
              customerEmail: schema.bookings.customerEmail,
              referenceCode: schema.bookings.referenceCode,
            });
        }

        // Kolize účastníků: kdo má v NOVÉM čase jinou nezrušenou rezervaci —
        // individuální termín i jinou lekci. Posun ZÁMĚRNĚ neblokujeme (provoz
        // pro to může mít důvod), jen to vrátíme, aby to provozovatel viděl.
        // Párujeme přes e-mail, stejně jako ostatní kontroly v tomto modulu
        // (admin rezervace nemusí mít vyplněný customer_id).
        const participantConflicts: Array<{
          bookingId: string;
          customerName: string;
          conflictingBookingId: string;
          conflictStartsAt: Date;
        }> = [];
        if (movedParticipants.length > 0) {
          const byEmail = new Map(
            movedParticipants.flatMap((p) =>
              p.customerEmail ? [[p.customerEmail.toLowerCase(), p] as const] : [],
            ),
          );
          const overlapping = await tx
            .select({
              id: schema.bookings.id,
              customerEmail: schema.bookings.customerEmail,
              startsAt: schema.bookings.startsAt,
            })
            .from(schema.bookings)
            .where(
              and(
                eq(schema.bookings.tenantId, tenantId),
                // Účastníky téhle lekce přeskoč — ti se právě posunuli s ní.
                or(isNull(schema.bookings.sessionId), ne(schema.bookings.sessionId, sessionId)),
                sql`${schema.bookings.status} NOT IN ('cancelled', 'no_show')`,
                lt(schema.bookings.bufferStartsAt, bufferEndsAt),
                gt(schema.bookings.bufferEndsAt, bufferStartsAt),
              ),
            );
          for (const other of overlapping) {
            if (!other.customerEmail) continue;
            const participant = byEmail.get(other.customerEmail.toLowerCase());
            if (!participant) continue;
            participantConflicts.push({
              bookingId: participant.id,
              customerName: participant.customerName,
              conflictingBookingId: other.id,
              conflictStartsAt: other.startsAt,
            });
          }
        }

        return {
          session: updated!,
          movedParticipants,
          participantConflicts,
          oldStartsAt: session.startsAt,
          serviceName: service.name,
        };
      },
    );

    // Notifikace až po commitu — používáme existující šablonu booking_rescheduled.
    if (result.movedParticipants.length > 0) {
      await this.notifyParticipantsOfReschedule(tenantId, result);
    }

    return { ...result.session, participantConflicts: result.participantConflicts };
  }

  /** Pošle účastníkům e-mail o posunutém termínu (šablona booking_rescheduled). */
  private async notifyParticipantsOfReschedule(
    tenantId: string,
    result: {
      session: typeof schema.classSessions.$inferSelect;
      movedParticipants: Array<{
        id: string;
        customerName: string;
        customerEmail: string | null;
        referenceCode: string;
      }>;
      oldStartsAt: Date;
      serviceName: string;
    },
  ): Promise<void> {
    const meta = await this.dbService.withRlsContext(serviceContext(tenantId), async (tx) => {
      const [tenant] = await tx
        .select({ name: schema.tenants.name })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId))
        .limit(1);
      const employee = result.session.employeeId
        ? (
            await tx
              .select({
                firstName: schema.employees.firstName,
                lastName: schema.employees.lastName,
                displayName: schema.employees.displayName,
              })
              .from(schema.employees)
              .where(eq(schema.employees.id, result.session.employeeId))
              .limit(1)
          )[0]
        : undefined;
      return { tenantName: tenant?.name ?? nazevProduktu(), employee };
    });

    const employeeName = meta.employee
      ? (meta.employee.displayName ?? `${meta.employee.firstName} ${meta.employee.lastName}`.trim())
      : 'Zaměstnanec';

    for (const participant of result.movedParticipants) {
      // Lekce se rezervují s e-mailem; účastník bez něj (ruční zápis) zprávu nedostane.
      if (!participant.customerEmail) continue;
      try {
        await this.email.enqueue({
          tenantId,
          templateCode: 'booking_rescheduled',
          recipient: participant.customerEmail,
          relatedBookingId: participant.id,
          vars: {
            customerName: participant.customerName,
            serviceName: result.serviceName,
            employeeName,
            tenantName: meta.tenantName,
            startsAt: result.session.startsAt.toISOString(),
            endsAt: result.session.endsAt.toISOString(),
            referenceCode: participant.referenceCode,
            oldStartsAt: result.oldStartsAt.toISOString(),
          },
        });
      } catch {
        // Nedoručený e-mail nesmí shodit už provedenou změnu lekce.
      }
    }
  }

  // ─── Opakované rozvrhy — výpis ──────────────────────────────────────

  /** Rozvrhy s počtem vygenerovaných lekcí a rozsahem termínů. */
  async listRecurrences(
    tenantId: string,
    userId: string,
    role: AppRole,
    filters: { status?: 'active' | 'cancelled' | 'all' } = {},
  ) {
    assertCanManage(role);
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const conditions = [eq(schema.classRecurrences.tenantId, tenantId)];
      const status = filters.status ?? 'all';
      if (status !== 'all') {
        conditions.push(eq(schema.classRecurrences.status, status));
      }
      const recurrences = await tx
        .select()
        .from(schema.classRecurrences)
        .where(and(...conditions))
        .orderBy(desc(schema.classRecurrences.createdAt));

      if (recurrences.length === 0) return [];

      const counts = await tx
        .select({
          recurrenceId: schema.classSessions.recurrenceId,
          sessionCount: sql<number>`count(*)::int`,
          openCount: sql<number>`count(*) filter (where ${schema.classSessions.status} = 'open')::int`,
          cancelledCount: sql<number>`count(*) filter (where ${schema.classSessions.status} = 'cancelled')::int`,
          firstSessionAt: sql<string | null>`min(${schema.classSessions.startsAt})`,
          lastSessionAt: sql<string | null>`max(${schema.classSessions.startsAt})`,
        })
        .from(schema.classSessions)
        .where(
          and(
            eq(schema.classSessions.tenantId, tenantId),
            isNotNull(schema.classSessions.recurrenceId),
          ),
        )
        .groupBy(schema.classSessions.recurrenceId);
      const byId = new Map(counts.map((c) => [c.recurrenceId, c]));

      return recurrences.map((r) => {
        const c = byId.get(r.id);
        return {
          ...r,
          sessionCount: c?.sessionCount ?? 0,
          openCount: c?.openCount ?? 0,
          cancelledCount: c?.cancelledCount ?? 0,
          firstSessionAt: c?.firstSessionAt ?? null,
          lastSessionAt: c?.lastSessionAt ?? null,
        };
      });
    });
  }

  // ─── Docházka / check-in (sprint 10.27) ─────────────────────────────

  /** Účastníci lekce + jejich stav docházky. */
  async listParticipants(tenantId: string, userId: string, role: AppRole, sessionId: string) {
    assertCanManage(role);
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      return tx
        .select({
          bookingId: schema.bookings.id,
          customerName: schema.bookings.customerName,
          customerEmail: schema.bookings.customerEmail,
          status: schema.bookings.status,
        })
        .from(schema.bookings)
        .where(
          and(
            eq(schema.bookings.tenantId, tenantId),
            eq(schema.bookings.sessionId, sessionId),
            sql`${schema.bookings.status} <> 'cancelled'`,
          ),
        )
        .orderBy(asc(schema.bookings.customerName));
    });
  }

  /** Check-in: označí účastníka jako přítomen (completed) / nepřišel (no_show). */
  async markAttendance(
    tenantId: string,
    userId: string,
    role: AppRole,
    sessionId: string,
    bookingId: string,
    attended: boolean,
  ) {
    assertCanManage(role);
    const newStatus = attended ? 'completed' : 'no_show';
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const [updated] = await tx
        .update(schema.bookings)
        .set({
          status: newStatus,
          completedAt: attended ? new Date() : null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(schema.bookings.id, bookingId),
            eq(schema.bookings.tenantId, tenantId),
            eq(schema.bookings.sessionId, sessionId),
            sql`${schema.bookings.status} NOT IN ('cancelled')`,
          ),
        )
        .returning();
      if (!updated) {
        throw new NotFoundException({
          error: { code: 'PARTICIPANT_NOT_FOUND', message: 'Účastník nenalezen.' },
        });
      }
      await tx.insert(schema.bookingStatusHistory).values({
        tenantId,
        bookingId,
        fromStatus: 'confirmed',
        toStatus: newStatus,
        changedBy: userId,
        reason: 'attendance',
      });
      return updated;
    });
  }

  /** Souhrn docházky lekce. */
  async sessionAttendance(tenantId: string, userId: string, role: AppRole, sessionId: string) {
    assertCanManage(role);
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const rows = await tx
        .select({ status: schema.bookings.status })
        .from(schema.bookings)
        .where(
          and(
            eq(schema.bookings.tenantId, tenantId),
            eq(schema.bookings.sessionId, sessionId),
            sql`${schema.bookings.status} <> 'cancelled'`,
          ),
        );
      return {
        total: rows.length,
        present: rows.filter((r) => r.status === 'completed').length,
        noShow: rows.filter((r) => r.status === 'no_show').length,
        pending: rows.filter((r) => r.status === 'confirmed' || r.status === 'pending').length,
      };
    });
  }

  // ─── Opakovaný rozvrh (sprint 10.25) ─────────────────────────────────

  /** Vygeneruje opakovaný rozvrh lekcí. Kolizní výskyty přeskočí a nahlásí. */
  async createRecurrence(
    tenantId: string,
    userId: string,
    role: AppRole,
    dto: CreateRecurrenceDto,
  ) {
    assertCanManage(role);

    // 1. Záznam pravidla.
    const recurrence = await this.dbService.withRlsContext(
      ctxFor(tenantId, userId, role),
      async (tx) => {
        const [r] = await tx
          .insert(schema.classRecurrences)
          .values({
            tenantId,
            serviceId: dto.serviceId,
            employeeId: dto.employeeId ?? null,
            resourceId: dto.resourceId ?? null,
            branchId: dto.branchId ?? null,
            capacity: dto.capacity ?? null,
            daysOfWeek: dto.daysOfWeek,
            time: dto.time,
            startDate: dto.startDate,
            endDate: dto.endDate,
            status: 'active',
          })
          .returning();
        return r!;
      },
    );

    // 2. Vygeneruj výskyty (max 366 dní). Čas z formuláře je MÍSTNÍ čas
    //    pobočky (jinak tenanta), ne UTC.
    const timezone = await this.dbService.withRlsContext(
      ctxFor(tenantId, userId, role),
      async (tx) => {
        if (dto.branchId) {
          const [b] = await tx
            .select({ timezone: schema.branches.timezone })
            .from(schema.branches)
            .where(
              and(eq(schema.branches.id, dto.branchId), eq(schema.branches.tenantId, tenantId)),
            )
            .limit(1);
          if (b?.timezone) return b.timezone;
        }
        const [t] = await tx
          .select({ timezone: schema.tenants.timezone })
          .from(schema.tenants)
          .where(eq(schema.tenants.id, tenantId))
          .limit(1);
        return t?.timezone ?? 'Europe/Prague';
      },
    );
    const occurrences = recurrenceOccurrences(dto, timezone);

    // 3. Vytvoř lekce (reuse create() vč. všech kontrol překryvu); kolize přeskoč.
    const createdIds: string[] = [];
    const skipped: Array<{ startsAt: string; reason: string }> = [];
    for (const startsAt of occurrences) {
      try {
        const session = await this.create(tenantId, userId, role, {
          serviceId: dto.serviceId,
          employeeId: dto.employeeId ?? null,
          resourceId: dto.resourceId ?? null,
          branchId: dto.branchId ?? undefined,
          capacity: dto.capacity,
          startsAt,
        });
        createdIds.push(session.id);
      } catch (err) {
        const code =
          (err as { response?: { error?: { code?: string } } })?.response?.error?.code ??
          'CONFLICT';
        skipped.push({ startsAt, reason: code });
      }
    }

    // 4. Označ vygenerované lekce recurrence_id.
    if (createdIds.length > 0) {
      await this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
        await tx
          .update(schema.classSessions)
          .set({ recurrenceId: recurrence.id })
          .where(
            and(
              eq(schema.classSessions.tenantId, tenantId),
              sql`${schema.classSessions.id} IN (${sql.join(
                createdIds.map((id) => sql`${id}`),
                sql`, `,
              )})`,
            ),
          );
      });
    }

    return {
      recurrenceId: recurrence.id,
      requested: occurrences.length,
      created: createdIds.length,
      skipped,
    };
  }

  /** Zruší opakovaný rozvrh — všechny budoucí lekce dané řady. */
  async cancelRecurrence(tenantId: string, userId: string, role: AppRole, recurrenceId: string) {
    assertCanManage(role);
    const now = new Date();

    const futureIds = await this.dbService.withRlsContext(
      ctxFor(tenantId, userId, role),
      async (tx) => {
        const [rec] = await tx
          .select({ id: schema.classRecurrences.id })
          .from(schema.classRecurrences)
          .where(
            and(
              eq(schema.classRecurrences.id, recurrenceId),
              eq(schema.classRecurrences.tenantId, tenantId),
            ),
          )
          .limit(1);
        if (!rec) {
          throw new NotFoundException({
            error: { code: 'RECURRENCE_NOT_FOUND', message: 'Rozvrh nenalezen.' },
          });
        }
        await tx
          .update(schema.classRecurrences)
          .set({ status: 'cancelled', updatedAt: now })
          .where(eq(schema.classRecurrences.id, recurrenceId));

        const rows = await tx
          .select({ id: schema.classSessions.id })
          .from(schema.classSessions)
          .where(
            and(
              eq(schema.classSessions.tenantId, tenantId),
              eq(schema.classSessions.recurrenceId, recurrenceId),
              eq(schema.classSessions.status, 'open'),
              gte(schema.classSessions.startsAt, now),
            ),
          );
        return rows.map((r) => r.id);
      },
    );

    // Zruš každou budoucí lekci (uvolní účastníky + vrátí permanentky).
    for (const id of futureIds) {
      await this.cancelSession(tenantId, userId, role, id);
    }
    return { cancelledSessions: futureIds.length };
  }

  // ─── Spot booking (10.33) — mapa míst v sále ────────────────────────

  /** Která místa jsou obsazená / volná (pro výběr místa). Veřejné (widget). */
  async sessionSpots(tenantId: string, sessionId: string) {
    return this.dbService.withRlsContext(serviceContext(tenantId), async (tx) => {
      const [s] = await tx
        .select({ spotCount: schema.classSessions.spotCount })
        .from(schema.classSessions)
        .where(
          and(eq(schema.classSessions.id, sessionId), eq(schema.classSessions.tenantId, tenantId)),
        )
        .limit(1);
      if (!s) {
        throw new NotFoundException({
          error: { code: 'SESSION_NOT_FOUND', message: 'Lekce nenalezena.' },
        });
      }
      const takenRows = await tx
        .select({ spotLabel: schema.bookings.spotLabel })
        .from(schema.bookings)
        .where(
          and(
            eq(schema.bookings.tenantId, tenantId),
            eq(schema.bookings.sessionId, sessionId),
            isNotNull(schema.bookings.spotLabel),
            sql`${schema.bookings.status} NOT IN ('cancelled', 'no_show')`,
          ),
        );
      const taken = takenRows.map((t) => t.spotLabel).filter((l): l is string => !!l);
      const all = Array.from({ length: s.spotCount }, (_, i) => String(i + 1));
      return { spotCount: s.spotCount, taken, free: all.filter((l) => !taken.includes(l)) };
    });
  }

  // ─── Dynamická cena lekce (10.39) ───────────────────────────────────

  /** Aktuální cena lekce (off-peak / poptávka) — veřejné, pro widget. */
  async quoteSessionPrice(tenantId: string, sessionId: string) {
    return this.dbService.withRlsContext(serviceContext(tenantId), async (tx) => {
      const [s] = await tx
        .select({
          startsAt: schema.classSessions.startsAt,
          bookedCount: schema.classSessions.bookedCount,
          capacity: schema.classSessions.capacity,
          serviceId: schema.classSessions.serviceId,
        })
        .from(schema.classSessions)
        .where(
          and(eq(schema.classSessions.id, sessionId), eq(schema.classSessions.tenantId, tenantId)),
        )
        .limit(1);
      if (!s) {
        throw new NotFoundException({
          error: { code: 'SESSION_NOT_FOUND', message: 'Lekce nenalezena.' },
        });
      }
      const [svc] = await tx
        .select({ priceHellers: schema.services.priceHellers, currency: schema.services.currency })
        .from(schema.services)
        .where(eq(schema.services.id, s.serviceId))
        .limit(1);
      const [t] = await tx
        .select({ settings: schema.tenants.settings })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId))
        .limit(1);
      const base = svc?.priceHellers ?? 0;
      const { effectiveHellers, adjustments } = computeDynamicClassPrice(
        base,
        s.startsAt.getUTCHours(),
        s.bookedCount,
        s.capacity,
        extractDynamicPricing(t?.settings),
      );
      return {
        basePriceHellers: base,
        effectivePriceHellers: effectiveHellers,
        currency: svc?.currency ?? 'CZK',
        adjustments,
      };
    });
  }

  // ─── Čtení ──────────────────────────────────────────────────────────

  async get(tenantId: string, userId: string, role: AppRole, sessionId: string) {
    const rows = await this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      return tx
        .select()
        .from(schema.classSessions)
        .where(
          and(eq(schema.classSessions.id, sessionId), eq(schema.classSessions.tenantId, tenantId)),
        )
        .limit(1);
    });
    if (!rows[0]) {
      throw new NotFoundException({
        error: { code: 'SESSION_NOT_FOUND', message: 'Lekce nenalezena.' },
      });
    }
    return rows[0];
  }

  /**
   * Lekce v daném období. Výchozí `status: 'open'` = otevřené a nezaplněné
   * (dosavadní chování). Ostatní stavy zpřístupní i plné, zrušené a dokončené
   * lekce — admin UI je potřebuje (u plné lekce se řeší pořadník).
   */
  async listOpen(
    tenantId: string,
    userId: string,
    role: AppRole,
    filters: {
      serviceId?: string;
      from?: string;
      to?: string;
      status?: ClassSessionListStatus;
      recurrenceId?: string;
    },
  ) {
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const conditions = [eq(schema.classSessions.tenantId, tenantId)];
      switch (filters.status ?? 'open') {
        case 'open':
          conditions.push(
            eq(schema.classSessions.status, 'open'),
            sql`${schema.classSessions.bookedCount} < ${schema.classSessions.capacity}`,
          );
          break;
        case 'full':
          conditions.push(
            eq(schema.classSessions.status, 'open'),
            sql`${schema.classSessions.bookedCount} >= ${schema.classSessions.capacity}`,
          );
          break;
        case 'cancelled':
          conditions.push(eq(schema.classSessions.status, 'cancelled'));
          break;
        case 'completed':
          conditions.push(eq(schema.classSessions.status, 'completed'));
          break;
        case 'all':
          break;
      }
      if (filters.recurrenceId) {
        conditions.push(eq(schema.classSessions.recurrenceId, filters.recurrenceId));
      }
      if (filters.serviceId) {
        conditions.push(eq(schema.classSessions.serviceId, filters.serviceId));
      }
      if (filters.from) {
        conditions.push(gte(schema.classSessions.startsAt, new Date(filters.from)));
      }
      if (filters.to) {
        conditions.push(lte(schema.classSessions.startsAt, new Date(filters.to)));
      }
      return tx
        .select()
        .from(schema.classSessions)
        .where(and(...conditions))
        .orderBy(asc(schema.classSessions.startsAt))
        .limit(200);
    });
  }

  // ─── Přihlášení účastníka (atomicky) ────────────────────────────────

  /**
   * Jádro přihlášení — atomicky rezervuje místo a vloží účastníka. Sdílené
   * admin i veřejnou cestou. Musí běžet uvnitř withRlsContext transakce.
   */
  private async performJoin(
    tx: Database,
    tenantId: string,
    sessionId: string,
    dto: JoinClassSessionDto,
    opts: { changedBy: string; source: 'admin' | 'public_widget' },
  ) {
    const sessRows = await tx
      .select()
      .from(schema.classSessions)
      .where(
        and(eq(schema.classSessions.id, sessionId), eq(schema.classSessions.tenantId, tenantId)),
      )
      .limit(1);
    const session = sessRows[0];
    if (!session) {
      return { ok: false as const, reason: 'not_found' as const };
    }

    // Už je klient v lekci? Zjisti DŘÍV než kontrolu kapacity — i u plné lekce
    // chceme vrátit „už jsi přihlášený", ne „plno".
    const existing = await tx
      .select({ id: schema.bookings.id })
      .from(schema.bookings)
      .where(
        and(
          eq(schema.bookings.tenantId, tenantId),
          eq(schema.bookings.sessionId, sessionId),
          sql`lower(${schema.bookings.customerEmail}) = lower(${dto.customerEmail})`,
          sql`${schema.bookings.status} NOT IN ('cancelled', 'no_show')`,
        ),
      )
      .limit(1);
    if (existing.length > 0) {
      return { ok: false as const, reason: 'already' as const };
    }

    // Tvrdé podmínky lekce (10.33): věk + prerekvizita. Kontrola PŘED rezervací
    // místa, aby neúspěch nenechal obsazené místo.
    if (session.minAge != null || session.maxAge != null || session.prerequisiteServiceId) {
      const [cust] = await tx
        .select({ id: schema.customers.id, dob: schema.customers.dateOfBirth })
        .from(schema.customers)
        .where(
          and(
            eq(schema.customers.tenantId, tenantId),
            sql`lower(${schema.customers.email}) = lower(${dto.customerEmail})`,
          ),
        )
        .limit(1);

      if (session.minAge != null || session.maxAge != null) {
        if (!cust?.dob) {
          // Tvrdá brána: bez data narození nelze ověřit věk.
          return { ok: false as const, reason: 'age_unknown' as const };
        }
        const ref = session.startsAt;
        let age = ref.getFullYear() - cust.dob.getFullYear();
        const m = ref.getMonth() - cust.dob.getMonth();
        if (m < 0 || (m === 0 && ref.getDate() < cust.dob.getDate())) age--;
        if (
          (session.minAge != null && age < session.minAge) ||
          (session.maxAge != null && age > session.maxAge)
        ) {
          return { ok: false as const, reason: 'age_restricted' as const };
        }
      }

      if (session.prerequisiteServiceId) {
        // Párujeme přes e-mail (stabilní identifikátor — admin rezervace nemusí
        // mít vyplněný customer_id), stejně jako kontrola „už je v lekci".
        const done = await tx
          .select({ id: schema.bookings.id })
          .from(schema.bookings)
          .where(
            and(
              eq(schema.bookings.tenantId, tenantId),
              eq(schema.bookings.serviceId, session.prerequisiteServiceId),
              eq(schema.bookings.status, 'completed'),
              sql`lower(${schema.bookings.customerEmail}) = lower(${dto.customerEmail})`,
            ),
          )
          .limit(1);
        if (done.length === 0) {
          return { ok: false as const, reason: 'prerequisite_missing' as const };
        }
      }
    }

    // Spot booking (10.33): ověř rozsah zvoleného místa (1..spotCount).
    let spotLabel: string | null = null;
    if (session.spotCount > 0 && dto.spotLabel != null && dto.spotLabel !== '') {
      const n = Number(dto.spotLabel);
      if (!Number.isInteger(n) || n < 1 || n > session.spotCount) {
        return { ok: false as const, reason: 'invalid_spot' as const };
      }
      spotLabel = dto.spotLabel;
    }

    // Atomická rezervace místa: projde jen pokud je lekce otevřená a má volno.
    const reserved = await tx
      .update(schema.classSessions)
      .set({ bookedCount: sql`${schema.classSessions.bookedCount} + 1`, updatedAt: new Date() })
      .where(
        and(
          eq(schema.classSessions.id, sessionId),
          eq(schema.classSessions.tenantId, tenantId),
          eq(schema.classSessions.status, 'open'),
          sql`${schema.classSessions.bookedCount} < ${schema.classSessions.capacity}`,
        ),
      )
      .returning({ bookedCount: schema.classSessions.bookedCount });

    if (reserved.length === 0) {
      return { ok: false as const, reason: 'full' as const };
    }

    // Resolve customer (find-or-create) — účastník musí mít customer entitu.
    const nameParts = dto.customerName.trim().split(/\s+/);
    const firstName = nameParts[0] ?? dto.customerName;
    const lastName = nameParts.slice(1).join(' ') || firstName;
    const { id: customerId } = await this.customers.findOrCreate(tx, tenantId, {
      firstName,
      lastName,
      email: dto.customerEmail,
      phone: dto.customerPhone ?? null,
    });

    const svcRows = await tx
      .select()
      .from(schema.services)
      .where(eq(schema.services.id, session.serviceId))
      .limit(1);
    const service = svcRows[0]!;

    // Dynamická cena lekce (10.39) — off-peak / poptávka dle naplněnosti
    // (počítáno z fill PŘED tímto přihlášením = co klient viděl).
    const [tenantRow] = await tx
      .select({ settings: schema.tenants.settings })
      .from(schema.tenants)
      .where(eq(schema.tenants.id, tenantId))
      .limit(1);
    const { effectiveHellers } = computeDynamicClassPrice(
      service.priceHellers,
      session.startsAt.getUTCHours(),
      session.bookedCount,
      session.capacity,
      extractDynamicPricing(tenantRow?.settings),
    );

    try {
      // Vnořená transakce = SAVEPOINT: kolize „klient už v lekci" se vrátí jen sem,
      // vnější transakce zůstane použitelná pro korekci obsazenosti.
      const booking = await tx.transaction(async (sp) => {
        const [b] = await sp
          .insert(schema.bookings)
          .values({
            tenantId,
            branchId: session.branchId,
            serviceId: session.serviceId,
            employeeId: session.employeeId,
            sessionId: session.id,
            customerId,
            customerName: dto.customerName,
            customerEmail: dto.customerEmail,
            customerPhone: dto.customerPhone ?? null,
            startsAt: session.startsAt,
            endsAt: session.endsAt,
            bufferStartsAt: session.bufferStartsAt,
            bufferEndsAt: session.bufferEndsAt,
            status: 'confirmed',
            pricePaidHellers: effectiveHellers,
            currency: service.currency,
            customerNote: dto.customerNote ?? null,
            referenceCode: generateReferenceCode(),
            spotLabel,
            metadata: { source: opts.source, kind: 'class_session' },
          })
          .returning();

        await sp.insert(schema.bookingStatusHistory).values({
          tenantId,
          bookingId: b!.id,
          fromStatus: null,
          toStatus: 'confirmed',
          changedBy: opts.changedBy,
          metadata: { source: opts.source, kind: 'class_session' },
        });

        return b!;
      });

      // Náhrada (10.40): pokud klient chce použít make-up credit a má dostupný,
      // spotřebuj ho a lekce je zdarma (cena 0).
      if (dto.useMakeupCredit) {
        const consumed = await this.makeup.consumeForBooking(
          tx,
          tenantId,
          dto.customerEmail,
          booking.id,
        );
        if (consumed) {
          await tx
            .update(schema.bookings)
            .set({ pricePaidHellers: 0, updatedAt: new Date() })
            .where(eq(schema.bookings.id, booking.id));
          booking.pricePaidHellers = 0;
        }
      }

      return { ok: true as const, booking };
    } catch (err) {
      const e = err as {
        code?: string;
        constraint_name?: string;
        cause?: { code?: string; constraint_name?: string };
      };
      const pgCode = e.code ?? e.cause?.code;
      if (pgCode === '23505') {
        // Kolize unique indexu → vrať obsazené místo zpět.
        await tx
          .update(schema.classSessions)
          .set({
            bookedCount: sql`GREATEST(${schema.classSessions.bookedCount} - 1, 0)`,
            updatedAt: new Date(),
          })
          .where(eq(schema.classSessions.id, sessionId));
        const constraint = e.constraint_name ?? e.cause?.constraint_name ?? '';
        if (constraint.includes('spot')) {
          // (session_id, spot_label) — místo už obsadil někdo jiný.
          return { ok: false as const, reason: 'spot_taken' as const };
        }
        // (session_id, customer_id): klient už v lekci je.
        return { ok: false as const, reason: 'already' as const };
      }
      throw err;
    }
  }

  /** Admin přihlásí klienta do lekce. */
  async join(
    tenantId: string,
    userId: string,
    role: AppRole,
    sessionId: string,
    dto: JoinClassSessionDto,
  ) {
    assertCanManage(role);
    const outcome = await this.dbService.withRlsContext(ctxFor(tenantId, userId, role), (tx) =>
      this.performJoin(tx, tenantId, sessionId, dto, { changedBy: userId, source: 'admin' }),
    );
    const booking = this.unwrapJoin(outcome);
    await this.deductPacksForBooking(booking); // odečti permanentku (po commitu)
    return booking;
  }

  /** Veřejné self-service přihlášení z widgetu (bez admin role). */
  async joinPublic(tenantId: string, sessionId: string, dto: JoinClassSessionDto) {
    const outcome = await this.dbService.withRlsContext(serviceContext(tenantId), (tx) =>
      this.performJoin(tx, tenantId, sessionId, dto, {
        changedBy: 'customer',
        source: 'public_widget',
      }),
    );
    const booking = this.unwrapJoin(outcome);
    await this.deductPacksForBooking(booking); // odečti permanentku (po commitu)
    return booking;
  }

  /**
   * Převede výsledek performJoin na HTTP odpověď. Výjimky se vyhazují AŽ ZDE,
   * mimo DB transakci — vyhození skrz hranici postgres-js transakce shazuje proces.
   */
  private unwrapJoin(
    outcome:
      | { ok: true; booking: typeof schema.bookings.$inferSelect }
      | {
          ok: false;
          reason:
            | 'not_found'
            | 'full'
            | 'already'
            | 'age_unknown'
            | 'age_restricted'
            | 'prerequisite_missing'
            | 'invalid_spot'
            | 'spot_taken';
        },
  ) {
    if (outcome.ok) return outcome.booking;
    if (outcome.reason === 'not_found') {
      throw new NotFoundException({
        error: { code: 'SESSION_NOT_FOUND', message: 'Lekce nenalezena.' },
      });
    }
    if (outcome.reason === 'full') {
      throw new BadRequestException({
        error: { code: 'SESSION_FULL', message: 'Lekce je plná nebo už není otevřená.' },
      });
    }
    if (outcome.reason === 'age_unknown') {
      throw new BadRequestException({
        error: {
          code: 'AGE_UNKNOWN',
          message: 'Tato lekce má věkové omezení — u klienta chybí datum narození.',
        },
      });
    }
    if (outcome.reason === 'age_restricted') {
      throw new BadRequestException({
        error: { code: 'AGE_RESTRICTED', message: 'Klient nesplňuje věkové omezení lekce.' },
      });
    }
    if (outcome.reason === 'prerequisite_missing') {
      throw new BadRequestException({
        error: {
          code: 'PREREQUISITE_MISSING',
          message: 'Lekce vyžaduje dříve absolvovanou službu (prerekvizita).',
        },
      });
    }
    if (outcome.reason === 'invalid_spot') {
      throw new BadRequestException({
        error: { code: 'INVALID_SPOT', message: 'Zvolené místo v sále neexistuje.' },
      });
    }
    if (outcome.reason === 'spot_taken') {
      throw new BadRequestException({
        error: { code: 'SPOT_TAKEN', message: 'Zvolené místo už je obsazené. Vyber jiné.' },
      });
    }
    throw new BadRequestException({
      error: { code: 'ALREADY_JOINED', message: 'Tento klient už je v lekci přihlášený.' },
    });
  }

  /** Otevřené lekce s volnými místy — veřejná varianta (pro widget). */
  async listOpenPublic(
    tenantId: string,
    filters: { serviceId?: string; from?: string; to?: string },
  ) {
    return this.dbService.withRlsContext(serviceContext(tenantId), async (tx) => {
      const conditions = [
        eq(schema.classSessions.tenantId, tenantId),
        eq(schema.classSessions.status, 'open'),
        sql`${schema.classSessions.bookedCount} < ${schema.classSessions.capacity}`,
      ];
      if (filters.serviceId) {
        conditions.push(eq(schema.classSessions.serviceId, filters.serviceId));
      }
      if (filters.from) {
        conditions.push(gte(schema.classSessions.startsAt, new Date(filters.from)));
      }
      if (filters.to) {
        conditions.push(lte(schema.classSessions.startsAt, new Date(filters.to)));
      }
      const rows = await tx
        .select({
          id: schema.classSessions.id,
          serviceId: schema.classSessions.serviceId,
          branchId: schema.classSessions.branchId,
          employeeId: schema.classSessions.employeeId,
          employeeFirstName: schema.employees.firstName,
          employeeLastName: schema.employees.lastName,
          employeeDisplayName: schema.employees.displayName,
          startsAt: schema.classSessions.startsAt,
          endsAt: schema.classSessions.endsAt,
          capacity: schema.classSessions.capacity,
          bookedCount: schema.classSessions.bookedCount,
        })
        .from(schema.classSessions)
        .leftJoin(schema.employees, eq(schema.classSessions.employeeId, schema.employees.id))
        .where(and(...conditions))
        .orderBy(asc(schema.classSessions.startsAt))
        .limit(200);

      return rows.map((r) => ({
        id: r.id,
        serviceId: r.serviceId,
        branchId: r.branchId,
        employeeId: r.employeeId,
        employeeName:
          r.employeeDisplayName ??
          ([r.employeeFirstName, r.employeeLastName].filter(Boolean).join(' ') || null),
        startsAt: r.startsAt,
        endsAt: r.endsAt,
        capacity: r.capacity,
        bookedCount: r.bookedCount,
        freeSpots: r.capacity - r.bookedCount,
      }));
    });
  }

  // ─── Odhlášení účastníka ────────────────────────────────────────────

  async leave(
    tenantId: string,
    userId: string,
    role: AppRole,
    sessionId: string,
    bookingId: string,
  ) {
    assertCanManage(role);
    const result = await this.dbService.withRlsContext(
      ctxFor(tenantId, userId, role),
      async (tx) => {
        const [updated] = await tx
          .update(schema.bookings)
          .set({ status: 'cancelled', cancelledAt: new Date(), updatedAt: new Date() })
          .where(
            and(
              eq(schema.bookings.id, bookingId),
              eq(schema.bookings.tenantId, tenantId),
              eq(schema.bookings.sessionId, sessionId),
              sql`${schema.bookings.status} NOT IN ('cancelled', 'no_show')`,
            ),
          )
          .returning();

        if (!updated) {
          throw new NotFoundException({
            error: {
              code: 'PARTICIPANT_NOT_FOUND',
              message: 'Účastník v této lekci nenalezen nebo už je odhlášený.',
            },
          });
        }

        // Uvolni místo (nikdy pod 0).
        await tx
          .update(schema.classSessions)
          .set({
            bookedCount: sql`GREATEST(${schema.classSessions.bookedCount} - 1, 0)`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(schema.classSessions.id, sessionId),
              eq(schema.classSessions.tenantId, tenantId),
            ),
          );

        await tx.insert(schema.bookingStatusHistory).values({
          tenantId,
          bookingId,
          fromStatus: updated.status === 'cancelled' ? 'confirmed' : updated.status,
          toStatus: 'cancelled',
          changedBy: userId,
          reason: 'left_class_session',
        });

        // Auto-promote z pořadníku — uvolnilo se místo, povýš prvního čekajícího.
        const [sessionRow] = await tx
          .select()
          .from(schema.classSessions)
          .where(
            and(
              eq(schema.classSessions.id, sessionId),
              eq(schema.classSessions.tenantId, tenantId),
            ),
          )
          .limit(1);
        let promoted: typeof schema.bookings.$inferSelect | null = null;
        if (sessionRow) {
          promoted = await this.promoteFromWaitlist(tx, tenantId, sessionRow);
        }

        return { left: updated, promoted };
      },
    );

    // Po commitu: vrať permanentku odhlášenému, odečti případně povýšenému z pořadníku.
    await this.refundPacksForBooking(tenantId, result.left.id);
    if (result.promoted) {
      await this.deductPacksForBooking(result.promoted);
    }

    return result.left;
  }

  /**
   * Systémové odhlášení účastníka (smart vrstva 10.13) — bez usera/role,
   * pod serviceContext. Uvolní místo, vrátí permanentku, povýší z pořadníku.
   * Vrací true, pokud bylo co odhlásit. Idempotentní (na zrušené vrací false).
   */
  async leaveSystem(
    tenantId: string,
    sessionId: string,
    bookingId: string,
    reason: string,
  ): Promise<boolean> {
    const result = await this.dbService.withRlsContext(serviceContext(tenantId), async (tx) => {
      const [updated] = await tx
        .update(schema.bookings)
        .set({
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelledReason: reason,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(schema.bookings.id, bookingId),
            eq(schema.bookings.tenantId, tenantId),
            eq(schema.bookings.sessionId, sessionId),
            sql`${schema.bookings.status} NOT IN ('cancelled', 'no_show')`,
          ),
        )
        .returning();
      if (!updated) return null;

      await tx
        .update(schema.classSessions)
        .set({
          bookedCount: sql`GREATEST(${schema.classSessions.bookedCount} - 1, 0)`,
          updatedAt: new Date(),
        })
        .where(
          and(eq(schema.classSessions.id, sessionId), eq(schema.classSessions.tenantId, tenantId)),
        );

      await tx.insert(schema.bookingStatusHistory).values({
        tenantId,
        bookingId,
        fromStatus: updated.status === 'cancelled' ? 'confirmed' : updated.status,
        toStatus: 'cancelled',
        changedBy: 'system',
        reason,
      });

      const [sessionRow] = await tx
        .select()
        .from(schema.classSessions)
        .where(
          and(eq(schema.classSessions.id, sessionId), eq(schema.classSessions.tenantId, tenantId)),
        )
        .limit(1);
      let promoted: typeof schema.bookings.$inferSelect | null = null;
      if (sessionRow) {
        promoted = await this.promoteFromWaitlist(tx, tenantId, sessionRow);
      }
      return { left: updated, promoted };
    });

    if (!result) return false;
    await this.refundPacksForBooking(tenantId, result.left.id);
    if (result.promoted) {
      await this.deductPacksForBooking(result.promoted);
    }
    return true;
  }

  // ─── Zrušení celé lekce ─────────────────────────────────────────────

  async cancelSession(tenantId: string, userId: string, role: AppRole, sessionId: string) {
    assertCanManage(role);
    const result = await this.dbService.withRlsContext(
      ctxFor(tenantId, userId, role),
      async (tx) => {
        const sessRows = await tx
          .select()
          .from(schema.classSessions)
          .where(
            and(
              eq(schema.classSessions.id, sessionId),
              eq(schema.classSessions.tenantId, tenantId),
            ),
          )
          .limit(1);
        const session = sessRows[0];
        if (!session) {
          throw new NotFoundException({
            error: { code: 'SESSION_NOT_FOUND', message: 'Lekce nenalezena.' },
          });
        }
        if (session.status === 'cancelled') {
          throw new BadRequestException({
            error: { code: 'ALREADY_CANCELLED', message: 'Lekce už je zrušená.' },
          });
        }

        // Zachyť účastníky PRO náhrady i vrácení permanentek (před zrušením).
        const activeParticipants = await tx
          .select({
            id: schema.bookings.id,
            customerId: schema.bookings.customerId,
            customerName: schema.bookings.customerName,
            customerEmail: schema.bookings.customerEmail,
          })
          .from(schema.bookings)
          .where(
            and(
              eq(schema.bookings.tenantId, tenantId),
              eq(schema.bookings.sessionId, sessionId),
              sql`${schema.bookings.status} NOT IN ('cancelled', 'no_show')`,
            ),
          );

        // Zruš všechny aktivní účastníky.
        const cancelledParticipants = await tx
          .update(schema.bookings)
          .set({
            status: 'cancelled',
            cancelledAt: new Date(),
            cancelledReason: 'class_session_cancelled',
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(schema.bookings.tenantId, tenantId),
              eq(schema.bookings.sessionId, sessionId),
              sql`${schema.bookings.status} NOT IN ('cancelled', 'no_show')`,
            ),
          )
          .returning({ id: schema.bookings.id });

        // Náhrady: studio zrušilo lekci → každý účastník dostane make-up credit.
        await this.makeup.issueForParticipants(tx, tenantId, activeParticipants);

        const [updated] = await tx
          .update(schema.classSessions)
          .set({
            status: 'cancelled',
            bookedCount: 0,
            cancelledAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(schema.classSessions.id, sessionId))
          .returning();

        return { session: updated!, cancelledIds: cancelledParticipants.map((p) => p.id) };
      },
    );

    // Po commitu: vrať permanentku každému zrušenému účastníkovi.
    for (const id of result.cancelledIds) {
      await this.refundPacksForBooking(tenantId, id);
    }

    return result.session;
  }

  // ─── Pořadník / waitlist (sprint 10.5) ──────────────────────────────

  /** Jádro zařazení do pořadníku. Běží uvnitř withRlsContext transakce. */
  private async performWaitlistJoin(
    tx: Database,
    tenantId: string,
    sessionId: string,
    dto: JoinClassSessionDto,
  ) {
    const [session] = await tx
      .select()
      .from(schema.classSessions)
      .where(
        and(eq(schema.classSessions.id, sessionId), eq(schema.classSessions.tenantId, tenantId)),
      )
      .limit(1);
    if (!session) return { ok: false as const, reason: 'not_found' as const };
    if (session.status !== 'open') return { ok: false as const, reason: 'closed' as const };
    if (session.bookedCount < session.capacity)
      return { ok: false as const, reason: 'has_space' as const };

    // Už je účastníkem? Pak nemá smysl pořadník.
    const participant = await tx
      .select({ id: schema.bookings.id })
      .from(schema.bookings)
      .where(
        and(
          eq(schema.bookings.tenantId, tenantId),
          eq(schema.bookings.sessionId, sessionId),
          sql`lower(${schema.bookings.customerEmail}) = lower(${dto.customerEmail})`,
          sql`${schema.bookings.status} NOT IN ('cancelled', 'no_show')`,
        ),
      )
      .limit(1);
    if (participant.length > 0) return { ok: false as const, reason: 'already_joined' as const };

    const nameParts = dto.customerName.trim().split(/\s+/);
    const firstName = nameParts[0] ?? dto.customerName;
    const lastName = nameParts.slice(1).join(' ') || firstName;
    const { id: customerId } = await this.customers.findOrCreate(tx, tenantId, {
      firstName,
      lastName,
      email: dto.customerEmail,
      phone: dto.customerPhone ?? null,
    });

    const posRows = await tx
      .select({
        maxPos: sql<number>`COALESCE(MAX(${schema.classSessionWaitlist.position}), 0)`,
      })
      .from(schema.classSessionWaitlist)
      .where(
        and(
          eq(schema.classSessionWaitlist.sessionId, sessionId),
          eq(schema.classSessionWaitlist.status, 'waiting'),
        ),
      );
    const nextPos = Number(posRows[0]?.maxPos ?? 0) + 1;

    try {
      const [entry] = await tx
        .insert(schema.classSessionWaitlist)
        .values({
          tenantId,
          sessionId,
          customerId,
          customerName: dto.customerName,
          customerEmail: dto.customerEmail,
          customerPhone: dto.customerPhone ?? null,
          position: nextPos,
          status: 'waiting',
        })
        .returning();
      return { ok: true as const, entry: entry! };
    } catch (err) {
      const e = err as { code?: string; cause?: { code?: string } };
      if ((e.code ?? e.cause?.code) === '23505') {
        return { ok: false as const, reason: 'already_waitlisted' as const };
      }
      throw err;
    }
  }

  private unwrapWaitlist(
    outcome:
      | { ok: true; entry: typeof schema.classSessionWaitlist.$inferSelect }
      | {
          ok: false;
          reason: 'not_found' | 'closed' | 'has_space' | 'already_joined' | 'already_waitlisted';
        },
  ) {
    if (outcome.ok) return outcome.entry;
    switch (outcome.reason) {
      case 'not_found':
        throw new NotFoundException({
          error: { code: 'SESSION_NOT_FOUND', message: 'Lekce nenalezena.' },
        });
      case 'closed':
        throw new BadRequestException({
          error: { code: 'SESSION_CLOSED', message: 'Lekce není otevřená.' },
        });
      case 'has_space':
        throw new BadRequestException({
          error: {
            code: 'SESSION_HAS_SPACE',
            message: 'Lekce má volná místa — přihlas se přímo, pořadník není potřeba.',
          },
        });
      case 'already_joined':
        throw new BadRequestException({
          error: { code: 'ALREADY_JOINED', message: 'Tento klient už je v lekci přihlášený.' },
        });
      default:
        throw new BadRequestException({
          error: { code: 'ALREADY_WAITLISTED', message: 'Tento klient už je v pořadníku.' },
        });
    }
  }

  /** Admin zařadí klienta do pořadníku. */
  async joinWaitlist(
    tenantId: string,
    userId: string,
    role: AppRole,
    sessionId: string,
    dto: JoinClassSessionDto,
  ) {
    assertCanManage(role);
    const outcome = await this.dbService.withRlsContext(ctxFor(tenantId, userId, role), (tx) =>
      this.performWaitlistJoin(tx, tenantId, sessionId, dto),
    );
    return this.unwrapWaitlist(outcome);
  }

  /** Veřejné self-service zařazení do pořadníku z widgetu. */
  async joinWaitlistPublic(tenantId: string, sessionId: string, dto: JoinClassSessionDto) {
    const outcome = await this.dbService.withRlsContext(serviceContext(tenantId), (tx) =>
      this.performWaitlistJoin(tx, tenantId, sessionId, dto),
    );
    return this.unwrapWaitlist(outcome);
  }

  /** Seznam čekajících v pořadníku (admin). */
  async listWaitlist(tenantId: string, userId: string, role: AppRole, sessionId: string) {
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      return tx
        .select()
        .from(schema.classSessionWaitlist)
        .where(
          and(
            eq(schema.classSessionWaitlist.tenantId, tenantId),
            eq(schema.classSessionWaitlist.sessionId, sessionId),
            eq(schema.classSessionWaitlist.status, 'waiting'),
          ),
        )
        .orderBy(asc(schema.classSessionWaitlist.position));
    });
  }

  /** Odebrání z pořadníku (admin). */
  async leaveWaitlist(
    tenantId: string,
    userId: string,
    role: AppRole,
    sessionId: string,
    waitlistId: string,
  ) {
    assertCanManage(role);
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const [updated] = await tx
        .update(schema.classSessionWaitlist)
        .set({ status: 'cancelled', updatedAt: new Date() })
        .where(
          and(
            eq(schema.classSessionWaitlist.id, waitlistId),
            eq(schema.classSessionWaitlist.sessionId, sessionId),
            eq(schema.classSessionWaitlist.tenantId, tenantId),
            eq(schema.classSessionWaitlist.status, 'waiting'),
          ),
        )
        .returning();
      if (!updated) {
        throw new NotFoundException({
          error: { code: 'WAITLIST_ENTRY_NOT_FOUND', message: 'Záznam v pořadníku nenalezen.' },
        });
      }
      return updated;
    });
  }

  /**
   * Povýší prvního čekajícího z pořadníku na rezervaci, pokud je volné místo.
   * Volá se uvnitř transakce po uvolnění místa (leave). Vrací true, pokud povýšil.
   */
  private async promoteFromWaitlist(
    tx: Database,
    tenantId: string,
    session: typeof schema.classSessions.$inferSelect,
  ): Promise<typeof schema.bookings.$inferSelect | null> {
    if (session.status !== 'open') return null;

    const [entry] = await tx
      .select()
      .from(schema.classSessionWaitlist)
      .where(
        and(
          eq(schema.classSessionWaitlist.tenantId, tenantId),
          eq(schema.classSessionWaitlist.sessionId, session.id),
          eq(schema.classSessionWaitlist.status, 'waiting'),
        ),
      )
      .orderBy(asc(schema.classSessionWaitlist.position))
      .limit(1);
    if (!entry) return null;

    // Atomicky zarezervuj uvolněné místo.
    const reserved = await tx
      .update(schema.classSessions)
      .set({ bookedCount: sql`${schema.classSessions.bookedCount} + 1`, updatedAt: new Date() })
      .where(
        and(
          eq(schema.classSessions.id, session.id),
          eq(schema.classSessions.tenantId, tenantId),
          eq(schema.classSessions.status, 'open'),
          sql`${schema.classSessions.bookedCount} < ${schema.classSessions.capacity}`,
        ),
      )
      .returning({ bookedCount: schema.classSessions.bookedCount });
    if (reserved.length === 0) return null;

    const nameParts = entry.customerName.trim().split(/\s+/);
    const firstName = nameParts[0] ?? entry.customerName;
    const lastName = nameParts.slice(1).join(' ') || firstName;
    const { id: customerId } = await this.customers.findOrCreate(tx, tenantId, {
      firstName,
      lastName,
      email: entry.customerEmail,
      phone: entry.customerPhone ?? null,
    });

    const [service] = await tx
      .select()
      .from(schema.services)
      .where(eq(schema.services.id, session.serviceId))
      .limit(1);

    try {
      const promoted = await tx.transaction(async (sp) => {
        const [b] = await sp
          .insert(schema.bookings)
          .values({
            tenantId,
            branchId: session.branchId,
            serviceId: session.serviceId,
            employeeId: session.employeeId,
            sessionId: session.id,
            customerId,
            customerName: entry.customerName,
            customerEmail: entry.customerEmail,
            customerPhone: entry.customerPhone ?? null,
            startsAt: session.startsAt,
            endsAt: session.endsAt,
            bufferStartsAt: session.bufferStartsAt,
            bufferEndsAt: session.bufferEndsAt,
            status: 'confirmed',
            pricePaidHellers: service?.priceHellers ?? 0,
            currency: service?.currency ?? 'CZK',
            referenceCode: generateReferenceCode(),
            metadata: { source: 'waitlist_promote', kind: 'class_session' },
          })
          .returning();
        await sp.insert(schema.bookingStatusHistory).values({
          tenantId,
          bookingId: b!.id,
          fromStatus: null,
          toStatus: 'confirmed',
          changedBy: 'system',
          metadata: { source: 'waitlist_promote', kind: 'class_session' },
        });
        return b!;
      });

      await tx
        .update(schema.classSessionWaitlist)
        .set({ status: 'promoted', updatedAt: new Date() })
        .where(eq(schema.classSessionWaitlist.id, entry.id));
      return promoted;
    } catch (err) {
      const e = err as { code?: string; cause?: { code?: string } };
      if ((e.code ?? e.cause?.code) === '23505') {
        // Čekající je už účastníkem — vrať místo a vyřaď ho z pořadníku.
        await tx
          .update(schema.classSessions)
          .set({
            bookedCount: sql`GREATEST(${schema.classSessions.bookedCount} - 1, 0)`,
            updatedAt: new Date(),
          })
          .where(eq(schema.classSessions.id, session.id));
        await tx
          .update(schema.classSessionWaitlist)
          .set({ status: 'cancelled', updatedAt: new Date() })
          .where(eq(schema.classSessionWaitlist.id, entry.id));
        return null;
      }
      throw err;
    }
  }
}
