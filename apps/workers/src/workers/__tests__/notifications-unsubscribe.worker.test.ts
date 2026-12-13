// Marketingová zpráva (kampaň, narozeniny, pozvánka) musí nést odkaz na
// odhlášení s id zprávy; běžná zpráva k rezervaci ho mít nesmí (protikontrola).

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { schema } from '@reserved/db';
import { NotificationsWorker } from '../notifications.worker.js';
import type { EmailProvider } from '../../providers/email.provider.js';
import type { SmsProvider } from '../../providers/sms/index.js';
import type { WhatsAppProvider } from '../../providers/whatsapp/index.js';

const DB_URL = process.env.DATABASE_URL ?? 'postgresql://dev:dev@localhost:5433/reserved_dev';
const client = postgres(DB_URL, { max: 3 });
const db = drizzle(client, { schema });

const znacka = `unsub-${Date.now().toString(36)}`;
let tenantId: string;
const bodies = new Map<string, string>();

const email = {
  send: async (input: { to: string; body: string }) => {
    bodies.set(input.to, input.body);
    return { messageId: `test-${bodies.size}` };
  },
} as unknown as EmailProvider;
const sms = {
  name: 'test',
  send: async (input: { to: string; body: string }) => {
    bodies.set(input.to, input.body);
    return { messageId: 'x' };
  },
} as unknown as SmsProvider;
const whatsapp = {
  name: 'test',
  send: async () => ({ messageId: 'x' }),
} as unknown as WhatsAppProvider;

async function vloz(channel: string, recipient: string, metadata: object): Promise<string> {
  const [r] = await client`
    INSERT INTO notifications (tenant_id, channel, template_code, recipient, subject, body, status, scheduled_at, metadata)
    VALUES (${tenantId}, ${channel}, 'test', ${recipient}, 'Předmět', 'Text zprávy', 'pending', now(), ${JSON.stringify(metadata)}::jsonb)
    RETURNING id`;
  return (r as { id: string }).id;
}

describe('NotificationsWorker — odkaz na odhlášení', () => {
  beforeAll(async () => {
    const [t] = await client`
      INSERT INTO tenants (slug, name, plan, status)
      VALUES (${znacka}, ${'Unsub ' + znacka}, 'starter', 'active') RETURNING id`;
    tenantId = (t as { id: string }).id;
  });

  afterAll(async () => {
    await client`DELETE FROM notifications WHERE tenant_id = ${tenantId}`;
    await client`DELETE FROM tenants WHERE id = ${tenantId}`;
    await client.end();
  });

  it('přidá odkaz jen marketingovým zprávám (e-mail i SMS)', async () => {
    const kampan = await vloz('email', `kampan@${znacka}.cz`, { kind: 'marketing' });
    const pozvanka = await vloz('sms', `+420${Date.now().toString().slice(-9)}`, {
      kind: 'rebook',
    });
    await vloz('email', `potvrzeni@${znacka}.cz`, {});

    await new NotificationsWorker(db, email, sms, whatsapp, 'https://portal.test/').tick();

    expect(bodies.get(`kampan@${znacka}.cz`)).toBe(
      `Text zprávy\n\n—\nNechcete už tyto zprávy dostávat? Odhlásit se můžete zde: https://portal.test/odhlaseni/${kampan}`,
    );
    const smsBody = [...bodies.entries()].find(([to]) => to.startsWith('+420'))?.[1];
    expect(smsBody).toBe(`Text zprávy\nOdhlásit: https://portal.test/odhlaseni/${pozvanka}`);
    expect(bodies.get(`potvrzeni@${znacka}.cz`)).toBe('Text zprávy');
  });
});
