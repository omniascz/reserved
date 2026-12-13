// ReportsService — agregovane statistiky pro admin dashboard.
//
// Vsechny dotazy filtruji datumovym rozsahem [from, to) + volitelne branchId.
// SQL aggregaty s drizzle (COUNT, SUM, AVG, date_trunc).

import { BadRequestException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { and, count, desc, eq, gte, isNotNull, isNull, lt, sql, sum } from 'drizzle-orm';
import { schema } from '@reserved/db';
import { type AppRole, type TenantContext } from '@reserved/rls-multitenancy';
import { DbService } from '../db/db.service.js';
import { EmailService } from '../email/email.service.js';

const VIEW_ROLES: AppRole[] = ['owner', 'manager'];

function ctxFor(tenantId: string, userId: string, role: AppRole): TenantContext {
  return { tenantId, userId, role };
}

function assertCanView(role: AppRole): void {
  if (!VIEW_ROLES.includes(role)) {
    throw new ForbiddenException({
      error: {
        code: 'INSUFFICIENT_ROLE',
        message: 'Reporty vidí jen owner nebo manager.',
      },
    });
  }
}

export interface ReportFilters {
  from: Date;
  to: Date;
  branchId?: string | null;
}

@Injectable()
export class ReportsService {
  constructor(
    @Inject(DbService) private readonly dbService: DbService,
    @Inject(EmailService) private readonly email: EmailService,
  ) {}

  /**
   * Výkon holičů za období: návštěvy, nepřišli/zrušeno, tržba (dokončené), průměrná
   * útrata, noví vs. vracející se klienti, kolik klientů si už objednalo další termín
   * (rebooking), odpracované hodiny a hodnocení z recenzí návštěv v období.
   */
  async staffPerformance(tenantId: string, userId: string, role: AppRole, f: ReportFilters) {
    assertCanView(role);
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const fromIso = f.from.toISOString();
      const toIso = f.to.toISOString();
      const branch = f.branchId ? sql`AND b.branch_id = ${f.branchId}` : sql``;
      const rows = (await tx.execute(sql`
        WITH b AS (
          SELECT b.* FROM bookings b
          WHERE b.tenant_id = ${tenantId} AND b.employee_id IS NOT NULL
            AND b.starts_at >= ${fromIso}::timestamptz AND b.starts_at < ${toIso}::timestamptz ${branch}
        ), done AS (
          SELECT * FROM b WHERE status = 'completed'
        ), firsts AS (
          SELECT customer_id, min(starts_at) AS first_at FROM bookings
          WHERE tenant_id = ${tenantId} AND status = 'completed' AND customer_id IS NOT NULL
          GROUP BY customer_id
        )
        SELECT e.id AS "employeeId", e.first_name || ' ' || e.last_name AS name, e.email,
          (SELECT count(*) FROM b WHERE b.employee_id = e.id)::int AS bookings,
          (SELECT count(*) FROM done d WHERE d.employee_id = e.id)::int AS completed,
          (SELECT count(*) FROM b WHERE b.employee_id = e.id AND b.status = 'no_show')::int AS "noShow",
          (SELECT count(*) FROM b WHERE b.employee_id = e.id AND b.status = 'cancelled')::int AS cancelled,
          (SELECT coalesce(sum(price_paid_hellers), 0) FROM done d WHERE d.employee_id = e.id)::int AS "revenueHellers",
          (SELECT coalesce(sum(extract(epoch FROM ends_at - starts_at) / 60), 0) FROM done d WHERE d.employee_id = e.id)::int AS "workedMinutes",
          (SELECT count(DISTINCT d.customer_id) FROM done d JOIN firsts fi ON fi.customer_id = d.customer_id
             WHERE d.employee_id = e.id AND fi.first_at = d.starts_at)::int AS "newClients",
          (SELECT count(DISTINCT d.customer_id) FROM done d JOIN firsts fi ON fi.customer_id = d.customer_id
             WHERE d.employee_id = e.id AND fi.first_at < d.starts_at)::int AS "returningClients",
          (SELECT count(DISTINCT d.customer_id) FROM done d WHERE d.employee_id = e.id AND EXISTS (
             SELECT 1 FROM bookings n WHERE n.tenant_id = d.tenant_id AND n.customer_id = d.customer_id
               AND n.starts_at > d.starts_at AND n.status IN ('pending', 'confirmed', 'completed')))::int AS "rebookedClients",
          (SELECT count(DISTINCT d.customer_id) FROM done d WHERE d.employee_id = e.id)::int AS "distinctClients",
          (SELECT round(avg(r.rating), 1) FROM reviews r JOIN b rb ON rb.id = r.booking_id
             WHERE r.employee_id = e.id AND r.status = 'published')::float AS rating,
          (SELECT count(*) FROM reviews r JOIN b rb ON rb.id = r.booking_id
             WHERE r.employee_id = e.id AND r.status = 'published')::int AS "reviewCount"
        FROM employees e
        WHERE e.tenant_id = ${tenantId} AND e.deleted_at IS NULL
        ORDER BY "revenueHellers" DESC, name`)) as unknown as Array<{
        employeeId: string;
        name: string;
        email: string | null;
        bookings: number;
        completed: number;
        noShow: number;
        cancelled: number;
        revenueHellers: number;
        workedMinutes: number;
        newClients: number;
        returningClients: number;
        rebookedClients: number;
        distinctClients: number;
        rating: number | null;
        reviewCount: number;
      }>;
      return rows.map((r) => ({
        ...r,
        avgTicketHellers: r.completed ? Math.round(r.revenueHellers / r.completed) : 0,
        /** % klientů z období, kteří už mají objednaný další termín. */
        rebookRate: r.distinctClients
          ? Math.round((r.rebookedClients / r.distinctClients) * 100)
          : 0,
      }));
    });
  }

  /** Pošle holiči jeho výkon za období e-mailem (na e-mail z karty zaměstnance). */
  async sendStaffPerformance(
    tenantId: string,
    userId: string,
    role: AppRole,
    f: ReportFilters,
    employeeId: string,
  ) {
    const all = await this.staffPerformance(tenantId, userId, role, f);
    const me = all.find((r) => r.employeeId === employeeId);
    if (!me) {
      throw new BadRequestException({
        error: { code: 'EMPLOYEE_NOT_FOUND', message: 'Pracovník nenalezen.' },
      });
    }
    if (!me.email) {
      throw new BadRequestException({
        error: { code: 'EMPLOYEE_NO_EMAIL', message: 'Pracovník nemá v kartě vyplněný e-mail.' },
      });
    }
    const kc = (h: number) => `${(h / 100).toLocaleString('cs-CZ')} Kč`;
    const d = (x: Date) => x.toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague' });
    const toIncl = new Date(f.to.getTime() - 1);
    const lines = [
      `Dokončené návštěvy: ${me.completed} (z ${me.bookings} rezervací)`,
      `Nepřišli: ${me.noShow}, zrušeno: ${me.cancelled}`,
      `Tržba: ${kc(me.revenueHellers)}, průměrná útrata: ${kc(me.avgTicketHellers)}`,
      `Odpracováno u klientů: ${Math.floor(me.workedMinutes / 60)} h ${me.workedMinutes % 60} min`,
      `Noví klienti: ${me.newClients}, vracející se: ${me.returningClients}`,
      `Další termín si objednalo: ${me.rebookRate} % klientů`,
      me.rating !== null
        ? `Hodnocení: ${me.rating.toLocaleString('cs-CZ')} ★ (${me.reviewCount} recenzí)`
        : 'Hodnocení: zatím žádné recenze',
    ];
    await this.email.enqueue({
      tenantId,
      templateCode: 'custom',
      recipient: me.email,
      vars: {
        __customSubject: `Tvůj výkon ${d(f.from)} – ${d(toIncl)}`,
        __customBody: `Ahoj ${me.name},\n\ntady je přehled za ${d(f.from)} – ${d(toIncl)}:\n\n${lines.join('\n')}\n\nDíky za práci!`,
      },
    });
    return { sentTo: me.email };
  }

  // ─── Overview KPI s trend comparison ───────────────────────────────

  /**
   * Vraci aktuální období + předchozí stejně dlouhé období pro porovnání.
   * Pokud filter je 30 dní, previous = 30 dní pred tím.
   */
  async overviewWithComparison(
    tenantId: string,
    userId: string,
    role: AppRole,
    filters: ReportFilters,
  ) {
    const current = await this.overview(tenantId, userId, role, filters);
    const periodMs = filters.to.getTime() - filters.from.getTime();
    const previousFilters: ReportFilters = {
      from: new Date(filters.from.getTime() - periodMs),
      to: filters.from,
      branchId: filters.branchId,
    };
    const previous = await this.overview(tenantId, userId, role, previousFilters);
    return { current, previous };
  }

  async overview(tenantId: string, userId: string, role: AppRole, filters: ReportFilters) {
    assertCanView(role);
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const baseConditions = [
        eq(schema.bookings.tenantId, tenantId),
        gte(schema.bookings.startsAt, filters.from),
        lt(schema.bookings.startsAt, filters.to),
      ];
      if (filters.branchId) {
        baseConditions.push(eq(schema.bookings.branchId, filters.branchId));
      }

      const [totals] = await tx
        .select({
          total: count(),
          revenueHellers: sum(schema.bookings.pricePaidHellers).mapWith(Number),
          completedCount: sql<number>`COUNT(*) FILTER (WHERE status = 'completed')`.mapWith(Number),
          cancelledCount: sql<number>`COUNT(*) FILTER (WHERE status = 'cancelled')`.mapWith(Number),
          noShowCount: sql<number>`COUNT(*) FILTER (WHERE status = 'no_show')`.mapWith(Number),
          confirmedCount: sql<number>`COUNT(*) FILTER (WHERE status = 'confirmed')`.mapWith(Number),
        })
        .from(schema.bookings)
        .where(and(...baseConditions));

      // Unique customers v obdobi
      const uniqueRows = await tx
        .selectDistinct({ customerId: schema.bookings.customerId })
        .from(schema.bookings)
        .where(and(...baseConditions));
      const uniqueCustomers = uniqueRows.filter((r) => r.customerId !== null).length;

      // Pocet aktivnich balicku (jen relevantni pro tenanta, ignoruj filtr branch)
      const creditRows = await tx
        .select({ c: count() })
        .from(schema.customerCreditPacks)
        .where(
          and(
            eq(schema.customerCreditPacks.tenantId, tenantId),
            eq(schema.customerCreditPacks.status, 'active'),
          ),
        );
      const activeCreditPacks = creditRows[0]?.c ?? 0;

      return {
        totalBookings: totals?.total ?? 0,
        revenueHellers: totals?.revenueHellers ?? 0,
        completedCount: totals?.completedCount ?? 0,
        cancelledCount: totals?.cancelledCount ?? 0,
        noShowCount: totals?.noShowCount ?? 0,
        confirmedCount: totals?.confirmedCount ?? 0,
        uniqueCustomers,
        activeCreditPacks,
      };
    });
  }

  // ─── Bookings per day (chart data) ────────────────────────────────

  async bookingsPerDay(tenantId: string, userId: string, role: AppRole, filters: ReportFilters) {
    assertCanView(role);
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const conditions = [
        eq(schema.bookings.tenantId, tenantId),
        gte(schema.bookings.startsAt, filters.from),
        lt(schema.bookings.startsAt, filters.to),
      ];
      if (filters.branchId) conditions.push(eq(schema.bookings.branchId, filters.branchId));

      const rows = await tx
        .select({
          day: sql<string>`TO_CHAR(DATE_TRUNC('day', starts_at AT TIME ZONE 'Europe/Prague'), 'YYYY-MM-DD')`,
          count: count(),
          revenueHellers: sum(schema.bookings.pricePaidHellers).mapWith(Number),
        })
        .from(schema.bookings)
        .where(and(...conditions))
        .groupBy(sql`DATE_TRUNC('day', starts_at AT TIME ZONE 'Europe/Prague')`)
        .orderBy(sql`DATE_TRUNC('day', starts_at AT TIME ZONE 'Europe/Prague')`);

      return rows.map((r) => ({
        day: r.day,
        count: r.count,
        revenueHellers: r.revenueHellers ?? 0,
      }));
    });
  }

  // ─── Top services ─────────────────────────────────────────────────

  async topServices(
    tenantId: string,
    userId: string,
    role: AppRole,
    filters: ReportFilters,
    limit = 10,
  ) {
    assertCanView(role);
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const conditions = [
        eq(schema.bookings.tenantId, tenantId),
        gte(schema.bookings.startsAt, filters.from),
        lt(schema.bookings.startsAt, filters.to),
      ];
      if (filters.branchId) conditions.push(eq(schema.bookings.branchId, filters.branchId));

      const rows = await tx
        .select({
          serviceId: schema.bookings.serviceId,
          serviceName: schema.services.name,
          bookings: count(),
          revenueHellers: sum(schema.bookings.pricePaidHellers).mapWith(Number),
        })
        .from(schema.bookings)
        .leftJoin(schema.services, eq(schema.bookings.serviceId, schema.services.id))
        .where(and(...conditions))
        .groupBy(schema.bookings.serviceId, schema.services.name)
        .orderBy(desc(count()))
        .limit(limit);

      return rows.map((r) => ({
        serviceId: r.serviceId,
        serviceName: r.serviceName ?? '(smazaná služba)',
        bookings: r.bookings,
        revenueHellers: r.revenueHellers ?? 0,
      }));
    });
  }

  // ─── Top employees ────────────────────────────────────────────────

  async topEmployees(
    tenantId: string,
    userId: string,
    role: AppRole,
    filters: ReportFilters,
    limit = 10,
  ) {
    assertCanView(role);
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const conditions = [
        eq(schema.bookings.tenantId, tenantId),
        gte(schema.bookings.startsAt, filters.from),
        lt(schema.bookings.startsAt, filters.to),
      ];
      if (filters.branchId) conditions.push(eq(schema.bookings.branchId, filters.branchId));

      const rows = await tx
        .select({
          employeeId: schema.bookings.employeeId,
          firstName: schema.employees.firstName,
          lastName: schema.employees.lastName,
          bookings: count(),
          completedCount:
            sql<number>`COUNT(*) FILTER (WHERE ${schema.bookings.status} = 'completed')`.mapWith(
              Number,
            ),
          revenueHellers: sum(schema.bookings.pricePaidHellers).mapWith(Number),
        })
        .from(schema.bookings)
        .leftJoin(schema.employees, eq(schema.bookings.employeeId, schema.employees.id))
        .where(and(...conditions))
        .groupBy(schema.bookings.employeeId, schema.employees.firstName, schema.employees.lastName)
        .orderBy(desc(count()))
        .limit(limit);

      return rows.map((r) => ({
        employeeId: r.employeeId,
        name: r.firstName ? `${r.firstName} ${r.lastName ?? ''}`.trim() : '(bez zaměstnance)',
        bookings: r.bookings,
        completedCount: r.completedCount,
        revenueHellers: r.revenueHellers ?? 0,
      }));
    });
  }

  // ─── Top customers ────────────────────────────────────────────────

  async topCustomers(
    tenantId: string,
    userId: string,
    role: AppRole,
    filters: ReportFilters,
    limit = 20,
  ) {
    assertCanView(role);
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const conditions = [
        eq(schema.bookings.tenantId, tenantId),
        gte(schema.bookings.startsAt, filters.from),
        lt(schema.bookings.startsAt, filters.to),
      ];
      if (filters.branchId) conditions.push(eq(schema.bookings.branchId, filters.branchId));

      const rows = await tx
        .select({
          customerId: schema.bookings.customerId,
          firstName: schema.customers.firstName,
          lastName: schema.customers.lastName,
          email: schema.customers.email,
          bookings: count(),
          spentHellers: sum(schema.bookings.pricePaidHellers).mapWith(Number),
          noShowCount:
            sql<number>`COUNT(*) FILTER (WHERE ${schema.bookings.status} = 'no_show')`.mapWith(
              Number,
            ),
        })
        .from(schema.bookings)
        .leftJoin(schema.customers, eq(schema.bookings.customerId, schema.customers.id))
        .where(and(...conditions))
        .groupBy(
          schema.bookings.customerId,
          schema.customers.firstName,
          schema.customers.lastName,
          schema.customers.email,
        )
        .orderBy(desc(count()))
        .limit(limit);

      return rows
        .filter((r) => r.customerId !== null) // skip bookings bez customer reference
        .map((r) => ({
          customerId: r.customerId,
          name: `${r.firstName ?? ''} ${r.lastName ?? ''}`.trim() || '(neznamy)',
          email: r.email ?? '',
          bookings: r.bookings,
          spentHellers: r.spentHellers ?? 0,
          noShowCount: r.noShowCount,
        }));
    });
  }

  // ─── Email / notification stats ────────────────────────────────

  async emailStats(tenantId: string, userId: string, role: AppRole, filters: ReportFilters) {
    assertCanView(role);
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const conditions = [
        eq(schema.notifications.tenantId, tenantId),
        gte(schema.notifications.createdAt, filters.from),
        lt(schema.notifications.createdAt, filters.to),
      ];

      const rows = await tx
        .select({
          templateCode: schema.notifications.templateCode,
          status: schema.notifications.status,
          c: count(),
        })
        .from(schema.notifications)
        .where(and(...conditions))
        .groupBy(schema.notifications.templateCode, schema.notifications.status);

      // Agreguj per template
      const byTemplate = new Map<
        string,
        { template: string; total: number; sent: number; failed: number; pending: number }
      >();
      for (const r of rows) {
        const tpl = r.templateCode;
        let entry = byTemplate.get(tpl);
        if (!entry) {
          entry = { template: tpl, total: 0, sent: 0, failed: 0, pending: 0 };
          byTemplate.set(tpl, entry);
        }
        entry.total += r.c;
        if (r.status === 'sent') entry.sent += r.c;
        else if (r.status === 'failed') entry.failed += r.c;
        else if (r.status === 'pending') entry.pending += r.c;
      }

      const perTemplate = Array.from(byTemplate.values()).sort((a, b) => b.total - a.total);

      const totals = perTemplate.reduce(
        (acc, t) => ({
          total: acc.total + t.total,
          sent: acc.sent + t.sent,
          failed: acc.failed + t.failed,
          pending: acc.pending + t.pending,
        }),
        { total: 0, sent: 0, failed: 0, pending: 0 },
      );

      return { totals, perTemplate };
    });
  }

  // ─── Credit packs summary ────────────────────────────────────────

  async creditPacksSummary(tenantId: string, userId: string, role: AppRole) {
    assertCanView(role);
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const rows = await tx
        .select({
          status: schema.customerCreditPacks.status,
          count: count(),
          totalCreditsRemaining: sum(schema.customerCreditPacks.creditsRemaining).mapWith(Number),
          totalRevenueHellers: sum(schema.customerCreditPacks.pricePaidHellers).mapWith(Number),
        })
        .from(schema.customerCreditPacks)
        .where(eq(schema.customerCreditPacks.tenantId, tenantId))
        .groupBy(schema.customerCreditPacks.status);

      return rows.map((r) => ({
        status: r.status,
        count: r.count,
        totalCreditsRemaining: r.totalCreditsRemaining ?? 0,
        totalRevenueHellers: r.totalRevenueHellers ?? 0,
      }));
    });
  }

  // ─── Hloubka D (sprint 10.28): vytíženost lekcí + MRR ────────────────

  /** Vytíženost skupinových lekcí v období + docházka. */
  async classUtilization(tenantId: string, userId: string, role: AppRole, filters: ReportFilters) {
    assertCanView(role);
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const [s] = await tx
        .select({
          sessions: count(),
          totalCapacity: sum(schema.classSessions.capacity).mapWith(Number),
          totalBooked: sum(schema.classSessions.bookedCount).mapWith(Number),
        })
        .from(schema.classSessions)
        .where(
          and(
            eq(schema.classSessions.tenantId, tenantId),
            gte(schema.classSessions.startsAt, filters.from),
            lt(schema.classSessions.startsAt, filters.to),
            sql`${schema.classSessions.status} <> 'cancelled'`,
          ),
        );
      const sessions = s?.sessions ?? 0;
      const totalCapacity = s?.totalCapacity ?? 0;
      const totalBooked = s?.totalBooked ?? 0;

      // Docházka u lekcí (session bookings) v období.
      const att = await tx
        .select({ status: schema.bookings.status, c: count() })
        .from(schema.bookings)
        .where(
          and(
            eq(schema.bookings.tenantId, tenantId),
            isNotNull(schema.bookings.sessionId),
            gte(schema.bookings.startsAt, filters.from),
            lt(schema.bookings.startsAt, filters.to),
          ),
        )
        .groupBy(schema.bookings.status);
      const present = att.find((a) => a.status === 'completed')?.c ?? 0;
      const noShow = att.find((a) => a.status === 'no_show')?.c ?? 0;

      return {
        sessions,
        totalCapacity,
        totalBooked,
        fillRatePct: totalCapacity > 0 ? Math.round((totalBooked / totalCapacity) * 100) : 0,
        present,
        noShow,
        attendanceRatePct:
          present + noShow > 0 ? Math.round((present / (present + noShow)) * 100) : 0,
      };
    });
  }

  /** Měsíční opakující se tržba (MRR) z aktivních předplatných. */
  async mrr(tenantId: string, userId: string, role: AppRole) {
    assertCanView(role);
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const rows = await tx
        .select({
          interval: schema.customerSubscriptions.snapshotBillingInterval,
          price: schema.customerSubscriptions.snapshotPriceHellers,
        })
        .from(schema.customerSubscriptions)
        .where(
          and(
            eq(schema.customerSubscriptions.tenantId, tenantId),
            sql`${schema.customerSubscriptions.status} IN ('active', 'trialing')`,
          ),
        );
      let mrrHellers = 0;
      for (const r of rows) {
        const divisor = r.interval === 'yearly' ? 12 : r.interval === 'quarterly' ? 3 : 1;
        mrrHellers += Math.round(r.price / divisor);
      }
      return {
        activeSubscriptions: rows.length,
        mrrHellers,
        arrHellers: mrrHellers * 12,
      };
    });
  }

  // ─── Finance (C5): tržby podle metody, DPH, zrušení/nedostavení, spropitné ──

  async finance(tenantId: string, userId: string, role: AppRole, f: ReportFilters) {
    assertCanView(role);
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const rows = <T>(r: unknown) => r as T[];
      // Raw SQL: Date by ovladač poslal jako text, kterému Postgres nerozumí → ISO.
      const fromIso = f.from.toISOString();
      const toIso = f.to.toISOString();
      // Pokladna (pos_sales) + platby mimo pokladnu (online brány, zaznamenané platby).
      const byMethod = rows<{ source: string; method: string; count: number; total: number }>(
        await tx.execute(sql`
          SELECT 'pos' AS source, payment_method AS method, count(*)::int AS count,
                 coalesce(sum(total_hellers), 0)::int AS total
          FROM pos_sales
          WHERE tenant_id = ${tenantId} AND created_at >= ${fromIso}::timestamptz AND created_at < ${toIso}::timestamptz
          GROUP BY payment_method
          UNION ALL
          SELECT 'payments', method_type, count(*)::int, coalesce(sum(amount_hellers), 0)::int
          FROM payments
          WHERE tenant_id = ${tenantId} AND status = 'succeeded'
            AND coalesce(paid_at, created_at) >= ${fromIso}::timestamptz AND coalesce(paid_at, created_at) < ${toIso}::timestamptz
          GROUP BY method_type
          ORDER BY 1, 2`),
      );
      // DPH z účtenek: sleva účtenky se rozpočítá poměrem na položky; ceny jsou s DPH.
      const vat = rows<{ rate: number; gross: number; base: number; vat: number }>(
        await tx.execute(sql`
          WITH lines AS (
            SELECT i.vat_rate AS rate,
                   i.line_total_hellers::numeric * s.total_hellers
                     / nullif(s.total_hellers + s.discount_hellers, 0) AS gross
            FROM pos_sale_items i JOIN pos_sales s ON s.id = i.sale_id
            WHERE s.tenant_id = ${tenantId} AND s.created_at >= ${fromIso}::timestamptz AND s.created_at < ${toIso}::timestamptz
          )
          SELECT rate::int AS rate,
                 round(sum(gross))::int AS gross,
                 round(sum(gross / (1 + rate / 100.0)))::int AS base,
                 (round(sum(gross)) - round(sum(gross / (1 + rate / 100.0))))::int AS vat
          FROM lines WHERE gross IS NOT NULL
          GROUP BY rate ORDER BY rate DESC`),
      );
      const lost = rows<{ status: string; count: number; value: number }>(
        await tx.execute(sql`
          SELECT status, count(*)::int AS count, coalesce(sum(price_paid_hellers), 0)::int AS value
          FROM bookings
          WHERE tenant_id = ${tenantId} AND status IN ('cancelled', 'no_show')
            AND starts_at >= ${fromIso}::timestamptz AND starts_at < ${toIso}::timestamptz
          GROUP BY status`),
      );
      const reasons = rows<{ reason: string; count: number }>(
        await tx.execute(sql`
          SELECT coalesce(nullif(trim(cancelled_reason), ''), 'bez udání důvodu') AS reason, count(*)::int AS count
          FROM bookings
          WHERE tenant_id = ${tenantId} AND status = 'cancelled'
            AND starts_at >= ${fromIso}::timestamptz AND starts_at < ${toIso}::timestamptz
          GROUP BY 1 ORDER BY 2 DESC LIMIT 20`),
      );
      const tips = rows<{ employeeId: string | null; name: string; tips: number; count: number }>(
        await tx.execute(sql`
          SELECT s.tip_employee_id AS "employeeId",
                 coalesce(e.display_name, e.first_name || ' ' || e.last_name, 'nepřiřazeno') AS name,
                 sum(s.tip_hellers)::int AS tips, count(*)::int AS count
          FROM pos_sales s LEFT JOIN employees e ON e.id = s.tip_employee_id
          WHERE s.tenant_id = ${tenantId} AND s.tip_hellers > 0
            AND s.created_at >= ${fromIso}::timestamptz AND s.created_at < ${toIso}::timestamptz
          GROUP BY 1, 2 ORDER BY 3 DESC`),
      );
      const [totals] = rows<{ discounts: number; tips: number }>(
        await tx.execute(sql`
          SELECT coalesce(sum(discount_hellers), 0)::int AS discounts, coalesce(sum(tip_hellers), 0)::int AS tips
          FROM pos_sales
          WHERE tenant_id = ${tenantId} AND created_at >= ${fromIso}::timestamptz AND created_at < ${toIso}::timestamptz`),
      );
      return {
        from: f.from.toISOString(),
        to: f.to.toISOString(),
        byMethod,
        revenueHellers: byMethod.reduce((s, r) => s + r.total, 0),
        discountsHellers: totals?.discounts ?? 0,
        tipsHellers: totals?.tips ?? 0,
        vat,
        cancellations: {
          cancelled: lost.find((l) => l.status === 'cancelled') ?? {
            status: 'cancelled',
            count: 0,
            value: 0,
          },
          noShow: lost.find((l) => l.status === 'no_show') ?? {
            status: 'no_show',
            count: 0,
            value: 0,
          },
          reasons,
        },
        tips,
      };
    });
  }
}
