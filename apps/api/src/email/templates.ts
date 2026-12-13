// Jednoduché email šablony. {{var}} substituce — žádné HTML inženýrství.
// V budoucnu nahradíme React Email nebo MJML; pro MVP stačí plain text.
//
// ── NÁZEV PRODUKTU JE PROMĚNNÁ ──────────────────────────────────────────────
// Šablony píšou `{{productName}}`, ne „Reserved". Hodnotu dosazuje `renderEmail`
// z proměnné prostředí (`PRODUCT_NAME`), takže po přejmenování produktu se
// nemusí sahat do textů e-mailů. Bez nastavené proměnné vyjde „Reserved",
// tedy přesně dnešní stav.

import { nazevProduktu } from '@reserved/utils';

export interface BookingEmailVars {
  customerName: string;
  serviceName: string;
  employeeName: string;
  tenantName: string;
  startsAt: string;
  endsAt: string;
  referenceCode: string;
  /** Volitelná poznámka — důvod zrušení / přesunu. */
  reason?: string;
  /** Volitelný starý čas (pro reschedule). */
  oldStartsAt?: string;
  /** Online meeting URL (Zoom/Meet/Teams) pro online služby. */
  onlineMeetingUrl?: string | null;
  /** Predrenderovaná online meeting sekce — vlozi se do email body. */
  onlineMeetingSection?: string;
  /** Časové pásmo provozovny pro výpis časů (default Europe/Prague). */
  timeZone?: string;
}

/** Vars pro portal/auth e-maily (sprint 2.3). */
export interface PortalEmailVars {
  customerName: string;
  tenantName: string;
  /** Plný URL s ?token= — vygenerovaný v PortalAuthService. */
  magicLinkUrl?: string;
  /** Minut do expirace (typicky 15). */
  expiresInMinutes?: number;
}

/** Vars pro ověření e-mailu administrátora (majitele tenanta). */
export interface AdminVerifyEmailVars {
  userName: string;
  tenantName: string;
  /** Plný URL s ?token= — vygenerovaný v EmailVerificationService. */
  verifyUrl: string;
  /** Hodin do expirace odkazu. */
  expiresInHours: number;
}

/** Vars pro upozornění na dočasné uzamčení účtu po neúspěšných přihlášeních. */
export interface AccountLockedVars {
  userName: string;
  tenantName: string;
  /** Kolik neúspěšných pokusů zámek spustilo. */
  attempts: number;
  /** Na kolik minut je účet zamčený. */
  lockMinutes: number;
  /** IP posledního pokusu — ať majitel pozná, jestli to byl on. */
  lastIp: string;
}

/** Vars pro custom emaily (rules engine action). Libovolné klíče. */
export interface CustomEmailVars {
  /** Sub schéma overrides — když action zadá vlastní subject/body, použijeme je. */
  __customSubject?: string;
  __customBody?: string;
  [key: string]: unknown;
}

export type EmailVars =
  | BookingEmailVars
  | PortalEmailVars
  | AdminVerifyEmailVars
  | AccountLockedVars
  | CustomEmailVars;

export interface EmailTemplate {
  subject: string;
  body: string;
}

const ISO_DATUM = /^\d{4}-\d{2}-\d{2}T/;

/**
 * Čas termínu pro zákazníka v pásmu provozovny, např. „21. 12. 2026 9:00".
 * Hodnotu, která není ISO čas (už naformátovaná), vrátí beze změny.
 */
export function formatTermin(value: unknown, timeZone = 'Europe/Prague'): unknown {
  const iso = value instanceof Date ? value.toISOString() : value;
  if (typeof iso !== 'string' || !ISO_DATUM.test(iso)) return value;
  return new Date(iso).toLocaleString('cs-CZ', {
    timeZone,
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function render(template: string, vars: Record<string, unknown>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    const value = vars[key];
    return value === undefined || value === null ? '' : String(value);
  });
}

const TEMPLATES: Record<string, { subject: string; body: string }> = {
  admin_email_verify: {
    subject: 'Ověřte svůj e-mail — {{tenantName}}',
    body: `Dobrý den {{userName}},

pro provoz {{tenantName}} byl založen účet v {{productName}} s touto e-mailovou
adresou. Potvrďte ji prosím kliknutím na odkaz:

  {{verifyUrl}}

Odkaz platí {{expiresInHours}} hodin a lze ho použít jen jednou.

Dokud adresu nepotvrdíte, nebude váš rezervační formulář přijímat rezervace
od klientů a nepůjde rozesílat e-maily zákazníkům. Do administrace se ale
dostanete normálně a můžete si všechno nastavit.

Pokud jste si účet nezakládali, tento e-mail ignorujte — bez potvrzení
nebude účet nikomu k užitku.

Tým {{productName}}`,
  },
  admin_password_reset: {
    subject: 'Nové heslo — {{tenantName}}',
    body: `Dobrý den {{userName}},

někdo (nejspíš vy) požádal o nové heslo k administraci {{tenantName}}.
Nové heslo si nastavíte zde:

  {{resetUrl}}

Odkaz platí {{expiresInHours}} hodiny a lze ho použít jen jednou.
Pokud jste o nové heslo nežádali, e-mail ignorujte — staré heslo dál platí.

Tým {{productName}}`,
  },
  admin_team_invite: {
    subject: 'Pozvánka do administrace — {{tenantName}}',
    body: `Dobrý den {{userName}},

{{tenantName}} vás zve do rezervačního systému {{productName}}.
Heslo si nastavíte zde:

  {{inviteUrl}}

Odkaz platí {{expiresInHours}} hodin a lze ho použít jen jednou. Pak se přihlásíte
svým e-mailem a nastaveným heslem.

Tým {{productName}}`,
  },
  booking_confirmed: {
    subject: 'Potvrzení rezervace — {{tenantName}}',
    body: `Dobrý den {{customerName}},

děkujeme za rezervaci v {{tenantName}}.

Detaily:
  Služba:       {{serviceName}}
  Zaměstnanec:  {{employeeName}}
  Začátek:      {{startsAt}}
  Konec:        {{endsAt}}
  Číslo rezervace: {{referenceCode}}
{{onlineMeetingSection}}
Pokud potřebujete cokoliv změnit, kontaktujte nás.

Tým {{tenantName}}`,
  },
  booking_pending: {
    subject: 'Rezervace přijata, čeká na potvrzení — {{tenantName}}',
    body: `Dobrý den {{customerName}},

děkujeme za rezervaci v {{tenantName}}. Salon ji ještě musí potvrdit — jakmile
to udělá, pošleme vám potvrzení.

Detaily:
  Služba:       {{serviceName}}
  Zaměstnanec:  {{employeeName}}
  Začátek:      {{startsAt}}
  Konec:        {{endsAt}}
  Číslo rezervace: {{referenceCode}}
{{onlineMeetingSection}}
Tým {{tenantName}}`,
  },
  booking_cancelled: {
    subject: 'Vaše rezervace byla zrušena — {{tenantName}}',
    body: `Dobrý den {{customerName}},

vaše rezervace č. {{referenceCode}} ({{serviceName}}, {{startsAt}}) byla zrušena.

{{reason}}

Tým {{tenantName}}`,
  },
  booking_reminder: {
    subject: 'Připomínka rezervace — {{tenantName}} ({{startsAt}})',
    body: `Dobrý den {{customerName}},

připomínáme vaši rezervaci v {{tenantName}}:

  Služba:       {{serviceName}}
  Zaměstnanec:  {{employeeName}}
  Začátek:      {{startsAt}}
  Konec:        {{endsAt}}
  Číslo:        {{referenceCode}}
{{onlineMeetingSection}}
Pokud se nemůžete dostavit, prosíme dejte nám vědět co nejdříve.

Těšíme se na vás.

Tým {{tenantName}}`,
  },
  booking_rescheduled: {
    subject: 'Vaše rezervace byla přesunuta — {{tenantName}}',
    body: `Dobrý den {{customerName}},

vaše rezervace č. {{referenceCode}} byla přesunuta.

Nový termín:
  Začátek:  {{startsAt}}
  Konec:    {{endsAt}}
  Služba:   {{serviceName}}
{{onlineMeetingSection}}
Předchozí termín ({{oldStartsAt}}) byl zrušen.

Tým {{tenantName}}`,
  },
  magic_link: {
    subject: 'Přihlašovací odkaz — {{tenantName}}',
    body: `Dobrý den {{customerName}},

klikněte na odkaz níže a budete přihlášen/a do svého účtu v {{tenantName}}.
Žádné heslo nepotřebujete.

  {{magicLinkUrl}}

Odkaz vyprší za {{expiresInMinutes}} minut. Pokud jste o přihlášení nežádali,
e-mail můžete ignorovat.

Tým {{tenantName}}`,
  },
  password_set_confirm: {
    subject: 'Heslo bylo nastaveno — {{tenantName}}',
    body: `Dobrý den {{customerName}},

vaše heslo pro účet v {{tenantName}} bylo úspěšně nastaveno. Příště
se můžete přihlásit e-mailem a heslem bez čekání na odkaz.

Pokud jste heslo neměnili, okamžitě kontaktujte salon.

Tým {{tenantName}}`,
  },
  account_locked: {
    subject: 'Účet byl dočasně uzamčen — {{tenantName}}',
    body: `Dobrý den {{userName}},

k vašemu účtu v {{tenantName}} se někdo {{attempts}}× neúspěšně pokusil
přihlásit, proto jsme ho na {{lockMinutes}} minut uzamkli.

Poslední pokus přišel z adresy {{lastIp}}.

Co s tím:
  - Pokud jste to byli vy (překlep nebo zapnutý Caps Lock), počkejte
    {{lockMinutes}} minut a přihlaste se znovu. Nic dalšího dělat nemusíte.
  - Pokud jste se nepřihlašovali, někdo zkouší uhodnout vaše heslo. Po
    odemčení si ho prosím změňte.

Tým {{productName}}`,
  },
};

/**
 * Pro booking emaily: pokud vars obsahuji onlineMeetingUrl, vyrenderuj
 * sekci s linkem. Jinak prazdny string (placeholder se ztrati).
 */
function buildOnlineMeetingSection(vars: EmailVars): string {
  const bookingVars = vars as BookingEmailVars;
  if (!bookingVars.onlineMeetingUrl) return '';
  return `
🎥 Online schůzka:
  ${bookingVars.onlineMeetingUrl}
`;
}

/** Zprávy zákazníkům, jejichž text si salon může upravit (tenants.settings.messageTemplates). */
export const EDITABLE_TEMPLATES = [
  'booking_confirmed',
  'booking_reminder',
  'booking_rescheduled',
  'booking_cancelled',
] as const;
export type EditableTemplateCode = (typeof EDITABLE_TEMPLATES)[number];

/** Proměnné, které lze v upravitelných šablonách použít. */
export const TEMPLATE_PLACEHOLDERS = [
  'customerName',
  'serviceName',
  'employeeName',
  'tenantName',
  'startsAt',
  'endsAt',
  'referenceCode',
  'onlineMeetingSection',
  'oldStartsAt',
  'reason',
] as const;

export function defaultTemplate(code: EditableTemplateCode): EmailTemplate {
  return TEMPLATES[code]!;
}

/** Vlastní text salonu pro šablonu (nebo null = výchozí). */
export function templateOverrideFromSettings(
  settings: unknown,
  templateCode: string,
): EmailTemplate | null {
  if (!(EDITABLE_TEMPLATES as readonly string[]).includes(templateCode)) return null;
  const all = (settings as { messageTemplates?: Record<string, Partial<EmailTemplate>> } | null)
    ?.messageTemplates;
  const o = all?.[templateCode];
  return o && typeof o.subject === 'string' && typeof o.body === 'string'
    ? { subject: o.subject, body: o.body }
    : null;
}

export function renderEmail(
  templateCode: string,
  vars: EmailVars,
  override?: EmailTemplate | null,
): EmailTemplate {
  // Název produktu je k dispozici ve VŠECH šablonách, i ve vlastních z rules
  // engine — ty ho tím pádem můžou používat taky, aniž by ho někdo psal ručně.
  const znacka = { productName: nazevProduktu() };

  // 'custom' template: subject + body přicházejí v __customSubject / __customBody.
  // Rules engine action 'send_email' to využívá pro ad-hoc emaily.
  if (templateCode === 'custom') {
    const cv = vars as CustomEmailVars;
    const subject = cv.__customSubject ?? '(bez předmětu)';
    const body = cv.__customBody ?? '';
    const customVars = { ...znacka, ...(vars as unknown as Record<string, unknown>) };
    return {
      subject: render(subject, customVars),
      body: render(body, customVars),
    };
  }

  const tpl = override ?? TEMPLATES[templateCode];
  if (!tpl) {
    throw new Error(`Unknown email template: ${templateCode}`);
  }
  // Pre-render online meeting section pro booking template-y
  const raw = vars as unknown as Record<string, unknown>;
  const tz = typeof raw.timeZone === 'string' ? raw.timeZone : undefined;
  const enrichedVars = {
    ...znacka,
    ...raw,
    // Callery posílají ISO (UTC) — zákazník musí vidět místní čas provozovny.
    startsAt: formatTermin(raw.startsAt, tz),
    endsAt: formatTermin(raw.endsAt, tz),
    oldStartsAt: formatTermin(raw.oldStartsAt, tz),
    onlineMeetingSection: buildOnlineMeetingSection(vars),
  };
  return {
    subject: render(tpl.subject, enrichedVars),
    body: render(tpl.body, enrichedVars),
  };
}
