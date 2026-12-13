// Reserved workers entry point.
//
// Spustí všechny pollery na předem nastavených intervalech:
//   - notifications:     emaily + SMS z fronty (tick každých 5s)
//   - slot-holds:        uvolnění expired holds (tick každých 30s)
//   - birthdays:         narozeninová přání (tick po hodině)
//   - rebook:            pozvánka „čas na další návštěvu“ (tick po hodině)
//   - pack-expiry:       propadlé permanentky → 'expired' (tick po hodině)
//   - verify-reminders:  připomínky k ověření e-mailu 48 h / 7 dní (tick po hodině)
//   - auth-cleanup:      úklid evidence neúspěšných přihlášení (tick jednou denně)
//   - webhook-deliveries: opakování nedoručených webhooků z fronty (tick každých 30s)
//   - calendar-sync:     kalendáře zaměstnanců → bloky dostupnosti + obnova push kanálů (60s)
//
// Graceful shutdown na SIGTERM / SIGINT.

import { loadConfig } from './config.js';
import { createDb } from './db.js';
import { EmailProvider } from './providers/email.provider.js';
import { createSmsProvider } from './providers/sms/index.js';
import { createWhatsAppProvider } from './providers/whatsapp/index.js';
import { Poller } from './lib/poller.js';
import { NotificationsWorker } from './workers/notifications.worker.js';
import { SlotHoldsWorker } from './workers/slot-holds.worker.js';
import { BirthdaysWorker } from './workers/birthdays.worker.js';
import { RebookWorker } from './workers/rebook.worker.js';
import { ReviewRequestsWorker } from './workers/review-requests.worker.js';
import { WaitlistWorker } from './workers/waitlist.worker.js';
import { PackExpiryWorker } from './workers/pack-expiry.worker.js';
import { VerifyRemindersWorker } from './workers/verify-reminders.worker.js';
import { AuthCleanupWorker } from './workers/auth-cleanup.worker.js';
import { WebhookDeliveriesWorker } from './workers/webhook-deliveries.worker.js';
import { calendarSyncConfig, CalendarSyncWorker } from './workers/calendar-sync.worker.js';

async function bootstrap(): Promise<void> {
  const env = loadConfig();
  // eslint-disable-next-line no-console
  console.log(`[workers] starting in ${env.NODE_ENV} mode`);

  const { db, close: closeDb } = createDb(env.DATABASE_APP_URL ?? env.DATABASE_URL);
  const email = new EmailProvider(env);
  const sms = createSmsProvider(env);
  const whatsapp = createWhatsAppProvider(env);

  const notificationsWorker = new NotificationsWorker(db, email, sms, whatsapp, env.PORTAL_URL);
  const slotHoldsWorker = new SlotHoldsWorker(db);
  const birthdaysWorker = new BirthdaysWorker(db);
  const rebookWorker = new RebookWorker(db, env.WIDGET_URL);
  const reviewRequestsWorker = new ReviewRequestsWorker(db, env.PORTAL_URL);
  const waitlistWorker = new WaitlistWorker(db, env.WIDGET_URL);
  const packExpiryWorker = new PackExpiryWorker(db);
  const verifyRemindersWorker = new VerifyRemindersWorker(db, env.APP_URL);
  const authCleanupWorker = new AuthCleanupWorker(db);
  const webhookDeliveriesWorker = new WebhookDeliveriesWorker(db);
  const calendarCfg = calendarSyncConfig(env);
  const calendarSyncWorker = calendarCfg
    ? new CalendarSyncWorker(db, calendarCfg, env.CALENDAR_SYNC_INTERVAL_MINUTES)
    : null;
  if (!calendarSyncWorker) {
    // eslint-disable-next-line no-console
    console.warn('[workers] calendar-sync vypnutý: chybí PAYMENT_CONFIG_KEY (šifrování přístupů).');
  }

  const pollers: Poller[] = [
    new Poller({
      name: 'notifications',
      intervalSeconds: env.WORKER_NOTIFICATION_TICK_SECONDS,
      tick: () => notificationsWorker.tick(),
    }),
    new Poller({
      name: 'slot-holds',
      intervalSeconds: env.WORKER_HOLD_EXPIRY_TICK_SECONDS,
      tick: () => slotHoldsWorker.tick(),
    }),
    // Narozeniny — kontrola po hodině; idempotence zajistí max 1 přání/den/zákazník.
    new Poller({
      name: 'birthdays',
      intervalSeconds: 3600,
      tick: () => birthdaysWorker.tick(),
    }),
    // Čas na další návštěvu — po hodině; jedna pozvánka na jednu návštěvu.
    new Poller({
      name: 'rebook',
      intervalSeconds: 3600,
      tick: () => rebookWorker.tick(),
    }),
    // Čekací listina — uvolněný termín oznámit rychle (po 2 minutách).
    new Poller({
      name: 'waitlist',
      intervalSeconds: 120,
      tick: async () => {
        await waitlistWorker.tick();
      },
    }),
    // Žádost o hodnocení po návštěvě — po 15 minutách; jedna na rezervaci.
    new Poller({
      name: 'review-requests',
      intervalSeconds: 900,
      tick: async () => {
        await reviewRequestsWorker.tick();
      },
    }),
    // Expirace permanentek — úklid uloženého `status` u propadlých. Pozastavené
    // se nedotýká. Není časově citlivé, stačí po hodině.
    new Poller({
      name: 'pack-expiry',
      intervalSeconds: env.WORKER_PACK_EXPIRY_TICK_SECONDS,
      tick: async () => {
        await packExpiryWorker.tick();
      },
    }),
    // Připomínky k ověření e-mailu (48 h / 7 dní). Idempotence hlídá, že každá
    // odejde nejvýš jednou — jinak by při hodinovém tiku chodily dokola.
    new Poller({
      name: 'verify-reminders',
      intervalSeconds: env.WORKER_VERIFY_REMINDER_TICK_SECONDS,
      tick: async () => {
        await verifyRemindersWorker.tick();
      },
    }),
    // Úklid evidence neúspěšných přihlášení. Zámek se počítá jen z posledních
    // 15 minut, takže starší záznamy nic neovlivňují — drží se 30 dní kvůli
    // auditu a pak mizí. Bez úklidu by tabulka rostla donekonečna.
    new Poller({
      name: 'auth-cleanup',
      intervalSeconds: env.WORKER_AUTH_CLEANUP_TICK_SECONDS,
      tick: async () => {
        await authCleanupWorker.tick();
      },
    }),
    // Odchozí webhooky, které API napoprvé nedoručilo (1 min → 6 h).
    new Poller({
      name: 'webhook-deliveries',
      intervalSeconds: env.WORKER_WEBHOOK_TICK_SECONDS,
      tick: async () => {
        await webhookDeliveriesWorker.tick();
      },
    }),
    // Kalendáře zaměstnanců: změny z Google / Outlook / CalDAV → bloky.
    ...(calendarSyncWorker
      ? [
          new Poller({
            name: 'calendar-sync',
            intervalSeconds: env.WORKER_CALENDAR_TICK_SECONDS,
            tick: async () => {
              await calendarSyncWorker.tick();
            },
          }),
        ]
      : []),
  ];

  pollers.forEach((p) => p.start());

  // eslint-disable-next-line no-console
  console.log(`[workers] running (SMS: ${sms.name}, WhatsApp: ${whatsapp.name})`);

  // Graceful shutdown
  const shutdown = async (signal: string): Promise<void> => {
    // eslint-disable-next-line no-console
    console.log(`[workers] ${signal} received, shutting down...`);
    pollers.forEach((p) => p.stop());
    await closeDb();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

bootstrap().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('[workers] failed to start:', err);
  process.exit(1);
});
