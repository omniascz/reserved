// Hromadná práce se zákazníky: import ze souboru (CSV z jiného systému),
// export všech zákazníků a sloučení duplicitních karet.

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { schema } from '@reserved/db';
import type { AppRole } from '@reserved/rls-multitenancy';
import { DbService } from '../db/db.service.js';
import type { ImportCustomersDto } from './dto/customer-io.dto.js';

const MANAGE_ROLES: AppRole[] = ['owner', 'manager'];

function assertCanManage(role: AppRole): void {
  if (!MANAGE_ROLES.includes(role)) {
    throw new ForbiddenException({
      error: {
        code: 'INSUFFICIENT_ROLE',
        message: 'Import, export a slučování smí majitel/manažer.',
      },
    });
  }
}

/** Telefon na jednotný tvar (bez mezer); bez předvolby → +420. */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let p = raw.replace(/[\s().-]/g, '');
  if (p.startsWith('00')) p = `+${p.slice(2)}`;
  if (/^\d{9}$/.test(p)) p = `+420${p}`;
  return p || null;
}

@Injectable()
export class CustomerIoService {
  constructor(@Inject(DbService) private readonly dbService: DbService) {}

  /**
   * Import zákazníků. Duplicity (stejný e-mail, jinak stejný telefon) se
   * nezakládají znovu — jen se doplní chybějící telefon/e-mail/narozeniny.
   * Souhlas s nabídkami se NEnastavuje automaticky: jen když ho řádek výslovně má.
   */
  async importRows(tenantId: string, userId: string, role: AppRole, dto: ImportCustomersDto) {
    assertCanManage(role);
    return this.dbService.withRlsContext({ tenantId, userId, role }, async (tx) => {
      let created = 0;
      let updated = 0;
      let skipped = 0;
      const errors: { row: number; message: string }[] = [];

      for (const [i, r] of dto.rows.entries()) {
        const email = r.email?.trim().toLowerCase() || null;
        const phone = normalizePhone(r.phone);
        const firstName = r.firstName.trim();
        const lastName = r.lastName?.trim() || '';
        if (!firstName) {
          errors.push({ row: i + 1, message: 'Chybí jméno.' });
          continue;
        }
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          errors.push({ row: i + 1, message: `Neplatný e-mail „${r.email}“.` });
          continue;
        }
        const match = email
          ? eq(schema.customers.email, email)
          : phone
            ? eq(schema.customers.phone, phone)
            : null;
        const [existing] = match
          ? await tx
              .select({
                id: schema.customers.id,
                email: schema.customers.email,
                phone: schema.customers.phone,
                dateOfBirth: schema.customers.dateOfBirth,
              })
              .from(schema.customers)
              .where(
                and(
                  eq(schema.customers.tenantId, tenantId),
                  match,
                  isNull(schema.customers.deletedAt),
                ),
              )
              .limit(1)
          : [];
        const dob = r.dateOfBirth ? new Date(r.dateOfBirth) : null;

        if (existing) {
          const set: Partial<typeof schema.customers.$inferInsert> = {};
          if (!existing.phone && phone) set.phone = phone;
          if (!existing.email && email) set.email = email;
          if (!existing.dateOfBirth && dob) set.dateOfBirth = dob;
          if (Object.keys(set).length === 0) {
            skipped++;
            continue;
          }
          await tx
            .update(schema.customers)
            .set({ ...set, updatedAt: new Date() })
            .where(eq(schema.customers.id, existing.id));
          updated++;
          continue;
        }

        const [c] = await tx
          .insert(schema.customers)
          .values({
            tenantId,
            firstName,
            lastName,
            email,
            phone,
            dateOfBirth: dob,
            marketingOptIn: r.marketingOptIn === true,
            metadata: {
              importedAt: new Date().toISOString(),
              ...(r.marketingOptIn === true
                ? { marketingConsent: { at: new Date().toISOString(), source: 'import' } }
                : {}),
            },
          })
          .returning({ id: schema.customers.id });
        if (r.note?.trim()) {
          await tx.insert(schema.customerNotes).values({
            tenantId,
            customerId: c!.id,
            note: r.note.trim().slice(0, 5000),
            category: 'general',
            visibility: 'all',
            createdBy: userId,
          });
        }
        created++;
      }
      return { created, updated, skipped, errors };
    });
  }

  /** Všichni (nesmazaní) zákazníci pro export do tabulky. */
  async exportAll(tenantId: string, userId: string, role: AppRole) {
    assertCanManage(role);
    return this.dbService.withRlsContext({ tenantId, userId, role }, async (tx) => {
      return tx
        .select({
          firstName: schema.customers.firstName,
          lastName: schema.customers.lastName,
          email: schema.customers.email,
          phone: schema.customers.phone,
          dateOfBirth: schema.customers.dateOfBirth,
          customerType: schema.customers.customerType,
          marketingOptIn: schema.customers.marketingOptIn,
          createdAt: schema.customers.createdAt,
          visits: sql<number>`(SELECT count(*)::int FROM bookings b WHERE b.customer_id = customers.id AND b.status = 'completed')`,
          lastVisitAt: sql<
            string | null
          >`(SELECT max(b.starts_at) FROM bookings b WHERE b.customer_id = customers.id AND b.status = 'completed')`,
        })
        .from(schema.customers)
        .where(and(eq(schema.customers.tenantId, tenantId), isNull(schema.customers.deletedAt)))
        .orderBy(asc(schema.customers.lastName), asc(schema.customers.firstName));
    });
  }

  /**
   * Sloučí kartu `duplicateId` do `keepId`: všechny odkazy (rezervace,
   * permanentky, platby, poznámky…) se přepíšou na `keepId`, chybějící
   * kontakty se doplní a duplicitní karta se smaže (soft delete, bez kontaktů,
   * aby ji už nic nespárovalo).
   */
  async merge(
    tenantId: string,
    userId: string,
    role: AppRole,
    keepId: string,
    duplicateId: string,
  ) {
    assertCanManage(role);
    if (keepId === duplicateId) {
      throw new BadRequestException({
        error: { code: 'SAME_CUSTOMER', message: 'Nelze sloučit kartu samu se sebou.' },
      });
    }
    return this.dbService.withRlsContext({ tenantId, userId, role }, async (tx) => {
      const rows = await tx
        .select()
        .from(schema.customers)
        .where(
          and(
            eq(schema.customers.tenantId, tenantId),
            isNull(schema.customers.deletedAt),
            sql`${schema.customers.id} IN (${keepId}, ${duplicateId})`,
          ),
        );
      const keep = rows.find((r) => r.id === keepId);
      const dup = rows.find((r) => r.id === duplicateId);
      if (!keep || !dup) {
        throw new NotFoundException({
          error: { code: 'CUSTOMER_NOT_FOUND', message: 'Zákazník nenalezen.' },
        });
      }

      // Všechny sloupce, které ukazují na customers.id (cizí klíče) — nový modul
      // s odkazem na zákazníka se tak sloučí bez úpravy tohoto kódu.
      const fks = (await tx.execute(sql`
        SELECT cl.relname AS table_name, att.attname AS column_name
        FROM pg_constraint con
        JOIN pg_class cl ON cl.oid = con.conrelid
        JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY (con.conkey)
        WHERE con.contype = 'f' AND con.confrelid = 'customers'::regclass
      `)) as unknown as { table_name: string; column_name: string }[];

      // Uvolni unikátní e-mail duplicitní karty dřív, než ho případně převezme `keep`.
      await tx
        .update(schema.customers)
        .set({ email: null, phone: null, deletedAt: new Date(), updatedAt: new Date() })
        .where(eq(schema.customers.id, duplicateId));

      // Štítky, které už má i ponechaná karta, by narazily na unikátní index.
      await tx.execute(sql`
        DELETE FROM customer_tags d
        WHERE d.customer_id = ${duplicateId}
          AND EXISTS (SELECT 1 FROM customer_tags k WHERE k.customer_id = ${keepId} AND k.tag = d.tag)
      `);

      let moved = 0;
      for (const fk of fks) {
        try {
          const res = await tx.transaction(async (sp) =>
            sp.execute(
              sql`UPDATE ${sql.identifier(fk.table_name)} SET ${sql.identifier(fk.column_name)} = ${keepId} WHERE ${sql.identifier(fk.column_name)} = ${duplicateId}`,
            ),
          );
          moved += (res as unknown as { count?: number }).count ?? 0;
        } catch (err) {
          const e = err as { code?: string; cause?: { code?: string } };
          if ((e.code ?? e.cause?.code) === '23505') {
            throw new ConflictException({
              error: {
                code: 'MERGE_CONFLICT',
                message: `Karty nejde sloučit automaticky: obě mají záznam v „${fk.table_name}“, který smí být jen jeden. Vyřešte ho ručně.`,
              },
            });
          }
          throw err;
        }
      }

      const set: Partial<typeof schema.customers.$inferInsert> = { updatedAt: new Date() };
      if (!keep.email && dup.email) set.email = dup.email;
      if (!keep.phone && dup.phone) set.phone = dup.phone;
      if (!keep.dateOfBirth && dup.dateOfBirth) set.dateOfBirth = dup.dateOfBirth;
      if (!keep.marketingOptIn && dup.marketingOptIn) set.marketingOptIn = true;
      await tx.update(schema.customers).set(set).where(eq(schema.customers.id, keepId));

      return { keptId: keepId, removedId: duplicateId, movedRecords: moved };
    });
  }
}
