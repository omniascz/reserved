// SettingsService — čtení/zápis tenants.settings (booking rules, atd.)

import {
  EDITABLE_TEMPLATES,
  TEMPLATE_PLACEHOLDERS,
  defaultTemplate,
  templateOverrideFromSettings,
  type EditableTemplateCode,
} from '../email/templates.js';
import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { schema } from '@reserved/db';
import { type AppRole, type TenantContext } from '@reserved/rls-multitenancy';
import { DbService } from '../db/db.service.js';
import {
  BookingRulesSchema,
  DEFAULT_BOOKING_RULES,
  DEFAULT_NOTIFICATION_SETTINGS,
  LoyaltySettingsSchema,
  MeetingSettingsSchema,
  NotificationSettingsSchema,
  PaymentSettingsSchema,
  extractBookingRules,
  extractLoyaltySettings,
  extractRolePermissions,
  RolePermissionsSchema,
  type RolePermissions,
  extractMeetingSettings,
  extractNotificationSettings,
  extractPaymentSettings,
  type BookingRules,
  type LoyaltySettings,
  type MeetingSettings,
  type NotificationSettings,
  type PaymentSettings,
} from './settings.types.js';
import {
  CancellationPolicySchema,
  DEFAULT_CANCELLATION_POLICY,
  resolveCancellationPolicy,
  type CancellationPolicy,
} from './cancellation-policy.js';

/** Páčky storno politiky (mimo `preset`) — pro auto-přepnutí na `custom`. */
const CANCELLATION_KNOB_KEYS = [
  'freeCancelHours',
  'lateCancel',
  'makeupValidDays',
  'noShow',
  'rolloverEnabled',
  'rolloverMax',
  'rolloverUnlimited',
  'rolloverExtendDays',
] as const;

const MANAGE_ROLES: AppRole[] = ['owner', 'manager'];

function ctxFor(tenantId: string, userId: string, role: AppRole): TenantContext {
  return { tenantId, userId, role };
}

function assertCanManage(role: AppRole): void {
  if (!MANAGE_ROLES.includes(role)) {
    throw new ForbiddenException({
      error: {
        code: 'INSUFFICIENT_ROLE',
        message: 'Pouze owner nebo manager může měnit nastavení.',
      },
    });
  }
}

@Injectable()
export class SettingsService {
  constructor(@Inject(DbService) private readonly dbService: DbService) {}

  async getBookingRules(tenantId: string, userId: string, role: AppRole): Promise<BookingRules> {
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const rows = await tx
        .select({ settings: schema.tenants.settings })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId))
        .limit(1);
      return extractBookingRules(rows[0]?.settings);
    });
  }

  async updateBookingRules(
    tenantId: string,
    userId: string,
    role: AppRole,
    input: Partial<BookingRules>,
  ): Promise<BookingRules> {
    assertCanManage(role);
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const rows = await tx
        .select({ settings: schema.tenants.settings })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId))
        .limit(1);
      const current = (rows[0]?.settings as Record<string, unknown> | null) ?? {};
      const currentRules = extractBookingRules(current);
      const merged = BookingRulesSchema.parse({ ...currentRules, ...input });
      // Jen vlastní klíč (atomicky v SQL): souběžné uložení jiné sekce ho nepřepíše.
      const newSettings = sql`coalesce(${schema.tenants.settings}, '{}'::jsonb) || ${JSON.stringify({ bookingRules: merged })}::jsonb`;

      await tx
        .update(schema.tenants)
        .set({ settings: newSettings, updatedAt: new Date() })
        .where(eq(schema.tenants.id, tenantId));

      return merged;
    });
  }

  // ─── Storno & bonus politika ────────────────────────────────────────

  async getCancellationPolicy(
    tenantId: string,
    userId: string,
    role: AppRole,
  ): Promise<CancellationPolicy> {
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const rows = await tx
        .select({ settings: schema.tenants.settings })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId))
        .limit(1);
      const raw = (rows[0]?.settings as Record<string, unknown> | null)?.cancellationPolicy;
      return resolveCancellationPolicy(raw ?? DEFAULT_CANCELLATION_POLICY);
    });
  }

  async updateCancellationPolicy(
    tenantId: string,
    userId: string,
    role: AppRole,
    input: Partial<CancellationPolicy>,
  ): Promise<CancellationPolicy> {
    assertCanManage(role);
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const rows = await tx
        .select({ settings: schema.tenants.settings })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId))
        .limit(1);
      const current = (rows[0]?.settings as Record<string, unknown> | null) ?? {};
      const storedRaw = current.cancellationPolicy;
      const base = CancellationPolicySchema.safeParse(storedRaw);
      const baseline = base.success ? base.data : DEFAULT_CANCELLATION_POLICY;

      const merged: Record<string, unknown> = { ...baseline, ...input };
      // Doladění páčky bez explicitního presetu = přechod na `custom`
      // (jinak by resolve páčku ignoroval ve prospěch hodnot presetu).
      const touchedKnob = CANCELLATION_KNOB_KEYS.some((k) => k in input);
      if (touchedKnob && input.preset === undefined) {
        merged.preset = 'custom';
      }

      const parsed = CancellationPolicySchema.parse(merged);
      // Jen vlastní klíč (atomicky v SQL): souběžné uložení jiné sekce ho nepřepíše.
      const newSettings = sql`coalesce(${schema.tenants.settings}, '{}'::jsonb) || ${JSON.stringify({ cancellationPolicy: parsed })}::jsonb`;

      await tx
        .update(schema.tenants)
        .set({ settings: newSettings, updatedAt: new Date() })
        .where(eq(schema.tenants.id, tenantId));

      // Vrať EFEKTIVNÍ politiku (preset → hodnoty presetu).
      return resolveCancellationPolicy(parsed);
    });
  }

  // ─── Notifications ──────────────────────────────────────────────────

  async getNotificationSettings(
    tenantId: string,
    userId: string,
    role: AppRole,
  ): Promise<NotificationSettings> {
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const rows = await tx
        .select({ settings: schema.tenants.settings })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId))
        .limit(1);
      return extractNotificationSettings(rows[0]?.settings);
    });
  }

  // ─── Texty zpráv zákazníkům (C6) ─────────────────────────────────────

  async getMessageTemplates(tenantId: string, userId: string, role: AppRole) {
    assertCanManage(role);
    const [row] = await this.dbService.withRlsContext(ctxFor(tenantId, userId, role), (tx) =>
      tx
        .select({ settings: schema.tenants.settings })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId))
        .limit(1),
    );
    return {
      placeholders: TEMPLATE_PLACEHOLDERS,
      templates: EDITABLE_TEMPLATES.map((code) => {
        const custom = templateOverrideFromSettings(row?.settings, code);
        return { code, default: defaultTemplate(code), custom, isCustom: !!custom };
      }),
    };
  }

  /** Uloží vlastní text (null = zpět na výchozí). Mění jen svůj klíč. */
  async setMessageTemplate(
    tenantId: string,
    userId: string,
    role: AppRole,
    code: EditableTemplateCode,
    value: { subject: string; body: string } | null,
  ) {
    assertCanManage(role);
    await this.dbService.withRlsContext(ctxFor(tenantId, userId, role), (tx) =>
      tx
        .update(schema.tenants)
        .set({
          settings: value
            ? sql`jsonb_set(coalesce(${schema.tenants.settings}, '{}'::jsonb) || jsonb_build_object('messageTemplates', coalesce(${schema.tenants.settings}->'messageTemplates', '{}'::jsonb)), ${`{messageTemplates,${code}}`}::text[], ${JSON.stringify(value)}::jsonb)`
            : sql`coalesce(${schema.tenants.settings}, '{}'::jsonb) #- ${`{messageTemplates,${code}}`}::text[]`,
          updatedAt: new Date(),
        })
        .where(eq(schema.tenants.id, tenantId)),
    );
    return this.getMessageTemplates(tenantId, userId, role);
  }

  async updateNotificationSettings(
    tenantId: string,
    userId: string,
    role: AppRole,
    input: Partial<NotificationSettings>,
  ): Promise<NotificationSettings> {
    assertCanManage(role);
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const rows = await tx
        .select({ settings: schema.tenants.settings })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId))
        .limit(1);
      const current = (rows[0]?.settings as Record<string, unknown> | null) ?? {};
      const currentSettings = extractNotificationSettings(current);
      const merged = NotificationSettingsSchema.parse({ ...currentSettings, ...input });
      // Jen vlastní klíč (atomicky v SQL): souběžné uložení jiné sekce ho nepřepíše.
      const newSettings = sql`coalesce(${schema.tenants.settings}, '{}'::jsonb) || ${JSON.stringify({ notifications: merged })}::jsonb`;

      await tx
        .update(schema.tenants)
        .set({ settings: newSettings, updatedAt: new Date() })
        .where(eq(schema.tenants.id, tenantId));

      return merged;
    });
  }

  // ─── Loyalty (sprint 10.8) ──────────────────────────────────────────

  async getRolePermissions(tenantId: string, userId: string, role: AppRole) {
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const [t] = await tx
        .select({ settings: schema.tenants.settings })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId))
        .limit(1);
      return extractRolePermissions(t?.settings);
    });
  }

  async updateRolePermissions(
    tenantId: string,
    userId: string,
    role: AppRole,
    input: RolePermissions,
  ): Promise<RolePermissions> {
    assertCanManage(role);
    const parsed = RolePermissionsSchema.parse(input);
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      await tx
        .update(schema.tenants)
        .set({
          settings: sql`coalesce(${schema.tenants.settings}, '{}'::jsonb) || ${JSON.stringify({ permissions: parsed })}::jsonb`,
          updatedAt: new Date(),
        })
        .where(eq(schema.tenants.id, tenantId));
      return parsed;
    });
  }

  async getLoyaltySettings(
    tenantId: string,
    userId: string,
    role: AppRole,
  ): Promise<LoyaltySettings> {
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const rows = await tx
        .select({ settings: schema.tenants.settings })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId))
        .limit(1);
      return extractLoyaltySettings(rows[0]?.settings);
    });
  }

  async updateLoyaltySettings(
    tenantId: string,
    userId: string,
    role: AppRole,
    input: Partial<LoyaltySettings>,
  ): Promise<LoyaltySettings> {
    assertCanManage(role);
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const rows = await tx
        .select({ settings: schema.tenants.settings })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId))
        .limit(1);
      const current = (rows[0]?.settings as Record<string, unknown> | null) ?? {};
      const merged = LoyaltySettingsSchema.parse({ ...extractLoyaltySettings(current), ...input });
      // Jen vlastní klíč (atomicky v SQL): souběžné uložení jiné sekce ho nepřepíše.
      const newSettings = sql`coalesce(${schema.tenants.settings}, '{}'::jsonb) || ${JSON.stringify({ loyalty: merged })}::jsonb`;
      await tx
        .update(schema.tenants)
        .set({ settings: newSettings, updatedAt: new Date() })
        .where(eq(schema.tenants.id, tenantId));
      return merged;
    });
  }

  async getMeetingSettings(
    tenantId: string,
    userId: string,
    role: AppRole,
  ): Promise<MeetingSettings> {
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const rows = await tx
        .select({ settings: schema.tenants.settings })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId))
        .limit(1);
      return extractMeetingSettings(rows[0]?.settings);
    });
  }

  async updateMeetingSettings(
    tenantId: string,
    userId: string,
    role: AppRole,
    input: Partial<MeetingSettings>,
  ): Promise<MeetingSettings> {
    assertCanManage(role);
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const rows = await tx
        .select({ settings: schema.tenants.settings })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId))
        .limit(1);
      const current = (rows[0]?.settings as Record<string, unknown> | null) ?? {};
      const merged = MeetingSettingsSchema.parse({ ...extractMeetingSettings(current), ...input });
      // Jen vlastní klíč (atomicky v SQL): souběžné uložení jiné sekce ho nepřepíše.
      const newSettings = sql`coalesce(${schema.tenants.settings}, '{}'::jsonb) || ${JSON.stringify({ meeting: merged })}::jsonb`;
      await tx
        .update(schema.tenants)
        .set({ settings: newSettings, updatedAt: new Date() })
        .where(eq(schema.tenants.id, tenantId));
      return merged;
    });
  }

  // ─── Platby (onboarding) ────────────────────────────────────────────
  // `cashOnly` = provozovna vědomě nechce online platby (hotovost, terminál,
  // QR na místě). Onboarding díky tomu nezůstane navždy nedokončený.

  async getPaymentSettings(
    tenantId: string,
    userId: string,
    role: AppRole,
  ): Promise<PaymentSettings> {
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const rows = await tx
        .select({ settings: schema.tenants.settings })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId))
        .limit(1);
      return extractPaymentSettings(rows[0]?.settings);
    });
  }

  async updatePaymentSettings(
    tenantId: string,
    userId: string,
    role: AppRole,
    input: Partial<PaymentSettings>,
  ): Promise<PaymentSettings> {
    assertCanManage(role);
    return this.dbService.withRlsContext(ctxFor(tenantId, userId, role), async (tx) => {
      const rows = await tx
        .select({ settings: schema.tenants.settings })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId))
        .limit(1);
      const current = (rows[0]?.settings as Record<string, unknown> | null) ?? {};
      const merged = PaymentSettingsSchema.parse({ ...extractPaymentSettings(current), ...input });
      // Jen vlastní klíč (atomicky v SQL): souběžné uložení jiné sekce ho nepřepíše.
      const newSettings = sql`coalesce(${schema.tenants.settings}, '{}'::jsonb) || ${JSON.stringify({ payments: merged })}::jsonb`;
      await tx
        .update(schema.tenants)
        .set({ settings: newSettings, updatedAt: new Date() })
        .where(eq(schema.tenants.id, tenantId));
      return merged;
    });
  }
}

export { DEFAULT_BOOKING_RULES, DEFAULT_NOTIFICATION_SETTINGS };
