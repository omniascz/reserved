// Načte vlastní text šablony salonu (tenants.settings.messageTemplates).

import { eq } from 'drizzle-orm';
import { schema } from '@reserved/db';
import { serviceContext } from '@reserved/rls-multitenancy';
import type { DbService } from '../db/db.service.js';
import {
  EDITABLE_TEMPLATES,
  templateOverrideFromSettings,
  type EmailTemplate,
} from './templates.js';

export async function loadTemplateOverride(
  db: DbService,
  tenantId: string,
  templateCode: string,
): Promise<EmailTemplate | null> {
  if (!(EDITABLE_TEMPLATES as readonly string[]).includes(templateCode)) return null;
  const [row] = await db.withRlsContext(serviceContext(tenantId), (tx) =>
    tx
      .select({ settings: schema.tenants.settings })
      .from(schema.tenants)
      .where(eq(schema.tenants.id, tenantId))
      .limit(1),
  );
  return templateOverrideFromSettings(row?.settings, templateCode);
}
