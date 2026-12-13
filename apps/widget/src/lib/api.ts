// API klient pro Reserved public endpointy.
// Žádný auth — tenant identifikován slug-em v URL.

import { notifyBookingSuccess } from './host-events';

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4010/api/v1';

export interface ApiError {
  code: string;
  message: string;
  details?: unknown;
}

export class ReservedApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, error: ApiError) {
    super(error.message);
    this.status = status;
    this.code = error.code;
    this.details = error.details;
  }
}

/**
 * true, když požadavek zrušil AbortController — tedy uživatel mezitím přepnul
 * den/týden/měsíc/službu. Takovou "chybu" nesmíme ukázat jako chybu.
 */
export function isAbortError(e: unknown): boolean {
  return (
    (e instanceof DOMException && e.name === 'AbortError') ||
    (e instanceof Error && e.name === 'AbortError')
  );
}

async function fetchApi<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const err = (body?.error as ApiError) ?? {
      code: 'UNKNOWN',
      message: `HTTP ${res.status}`,
    };
    throw new ReservedApiError(res.status, err);
  }

  if (res.status === 204) return undefined as T;
  return res.json();
}

// ─── Sdílená provozovna (pronájem křesla) ────────────────────────────

export interface SharedLocationView {
  name: string;
  address: string | null;
  businesses: Array<{ name: string; slug: string }>;
}

export async function getSharedLocation(code: string): Promise<SharedLocationView> {
  const { data } = await fetchApi<{ data: SharedLocationView }>(
    `/public-location/${encodeURIComponent(code)}`,
  );
  return data;
}

// ─── Tenant info ──────────────────────────────────────────────────────

export interface TenantTheme {
  primaryColor?: string;
  borderRadius?: 'none' | 'sm' | 'md' | 'lg' | 'xl';
  logoUrl?: string;
  fontFamily?: 'system' | 'serif' | 'sans';
  backgroundColor?: string;
  customCss?: string;
}

export interface TenantInfo {
  slug: string;
  name: string;
  theme?: TenantTheme;
}

export async function getTenantInfo(slug: string): Promise<TenantInfo> {
  const { data } = await fetchApi<{ data: TenantInfo }>(`/public/${slug}`);
  return data;
}

// ─── Pobočky (sprint 2.4) ────────────────────────────────────────────

export interface PublicBranch {
  id: string;
  slug: string;
  name: string;
  address: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  timezone: string | null;
  isDefault: string | null;
}

export async function listBranches(slug: string): Promise<PublicBranch[]> {
  const { data } = await fetchApi<{ data: PublicBranch[] }>(`/public/${slug}/branches`);
  return data;
}

// ─── Služby ────────────────────────────────────────────────────────────

export interface PublicService {
  id: string;
  categoryId: string | null;
  name: string;
  description: string | null;
  durationMinutes: number;
  priceHellers: number;
  currency: string;
  color: string | null;
  imageUrl: string | null;
  capacity: number;
  /** Zobrazení ceny: pevná / „od“ / zdarma. */
  priceType?: 'fixed' | 'from' | 'free';
  /** Volitelné doplňky (prodlouží termín a přičtou cenu). */
  addons?: { id: string; name: string; extraMinutes: number; extraPriceHellers: number }[];
  /** Varianty služby (vlastní délka a cena); je-li jich víc než 0, jedna se musí vybrat. */
  variants?: { id: string; name: string; durationMinutes: number; priceHellers: number }[];
  /** Výjezd ke klientovi (null = v salonu). */
  mobile?: { enabled: boolean; travelFeeHellers: number; areaNote?: string | null } | null;
}

export async function listServices(slug: string): Promise<PublicService[]> {
  const { data } = await fetchApi<{ data: PublicService[] }>(`/public/${slug}/services`);
  return data;
}

// ─── Zaměstnanci ──────────────────────────────────────────────────────

export interface PublicEmployee {
  id: string;
  firstName: string;
  lastName: string;
  displayName: string | null;
  title: string | null;
  bio: string | null;
  avatarUrl: string | null;
  color: string | null;
  /** Průměr zveřejněných recenzí (null = zatím bez hodnocení). */
  rating?: { average: number; count: number } | null;
}

/** Volba „kdokoli volný“ ve widgetu — konkrétního pracovníka určí až výběr času. */
export const ANY_EMPLOYEE: PublicEmployee = {
  id: 'any',
  firstName: '',
  lastName: '',
  displayName: null,
  title: null,
  bio: null,
  avatarUrl: null,
  color: null,
};

export async function listEmployees(slug: string, branchId?: string): Promise<PublicEmployee[]> {
  const qs = branchId ? `?branchId=${branchId}` : '';
  const { data } = await fetchApi<{ data: PublicEmployee[] }>(`/public/${slug}/employees${qs}`);
  return data;
}

// ─── Volné termíny ────────────────────────────────────────────────────

export interface AvailableSlot {
  startsAt: string;
  endsAt: string;
}

export interface AvailabilityForEmployee {
  employeeId: string;
  employeeName: string;
  slots: AvailableSlot[];
}

/** Měsíční přehled dostupnosti (sprint 10.18) — počet volných slotů per den. */
export interface AvailableDay {
  date: string; // YYYY-MM-DD
  slotCount: number;
}

export async function getAvailableDays(
  slug: string,
  serviceId: string,
  month: string, // YYYY-MM
  employeeId?: string,
  signal?: AbortSignal,
): Promise<AvailableDay[]> {
  const params = new URLSearchParams({ serviceId, month });
  if (employeeId) params.append('employeeId', employeeId);
  const { data } = await fetchApi<{ data: AvailableDay[] }>(
    `/public/${slug}/availability-days?${params.toString()}`,
    { signal },
  );
  return data;
}

// shortcut: zvolená varianta jede v seznamu doplňků jako „v:<id>“ (BookingFlow a
// DateTimeStep se nemusely měnit); oddělí se až tady před voláním API.
export function splitExtras(ids: string[]): { addonIds: string[]; variantId: string | null } {
  const v = ids.find((x) => x.startsWith('v:'));
  return { addonIds: ids.filter((x) => !x.startsWith('v:')), variantId: v ? v.slice(2) : null };
}

export async function getAvailability(
  slug: string,
  serviceId: string,
  date: string,
  employeeId?: string,
  signal?: AbortSignal,
  addonIds: string[] = [],
): Promise<AvailabilityForEmployee[]> {
  const params = new URLSearchParams({ serviceId, date });
  if (employeeId) params.append('employeeId', employeeId);
  const extras = splitExtras(addonIds);
  if (extras.addonIds.length) params.append('addonIds', extras.addonIds.join(','));
  if (extras.variantId) params.append('variantId', extras.variantId);
  const { data } = await fetchApi<{ data: AvailabilityForEmployee[] }>(
    `/public/${slug}/availability?${params.toString()}`,
    { signal },
  );
  return data;
}

// ─── Slot hold (10 min lock) ─────────────────────────────────────────

export interface HoldResult {
  holdId: string;
  sessionToken: string;
  startsAt: string;
  endsAt: string;
  expiresAt: string;
  /** Cena u zvoleného zaměstnance (může se lišit od ceny služby). */
  priceHellers?: number;
}

export async function createHold(
  slug: string,
  input: { serviceId: string; employeeId: string; startsAt: string; addonIds?: string[] },
): Promise<HoldResult> {
  const { data } = await fetchApi<{ data: HoldResult }>(`/public/${slug}/holds`, {
    method: 'POST',
    body: JSON.stringify({ ...input, ...splitExtras(input.addonIds ?? []) }),
  });
  return data;
}

// ─── Potvrzení rezervace ─────────────────────────────────────────────

export interface BookingConfirmation {
  id: string;
  referenceCode: string;
  startsAt: string;
  endsAt: string;
  status: string;
  /** Pro měření konverzí (starší API je nevrací). */
  serviceId?: string | null;
  priceHellers?: number | null;
  currency?: string | null;
  /** Záloha k zaplacení online (null = bez zálohy / salon nemá online platby). */
  deposit?: { depositHellers: number; checkoutUrl: string } | null;
  /** Doplní widget (e-mail z kontaktního kroku) — pro vstupní dotazník. */
  customerEmail?: string;
}

function reportSuccess(kind: 'appointment' | 'class', b: BookingConfirmation): void {
  notifyBookingSuccess({
    version: 1,
    kind,
    bookingId: b.id,
    referenceCode: b.referenceCode,
    serviceId: b.serviceId ?? null,
    startsAt: b.startsAt,
    endsAt: b.endsAt,
    status: b.status,
    priceHellers: b.priceHellers ?? null,
    currency: b.currency ?? null,
  });
}

export async function confirmBooking(
  slug: string,
  input: {
    sessionToken: string;
    customerName: string;
    /** null = jen telefon. */
    customerEmail: string | null;
    customerPhone?: string | null;
    customerNote?: string | null;
    /** Souhlas s novinkami a nabídkami (nezaškrtnuto = nic se nemění). */
    marketingOptIn?: boolean;
    /** Slevový kód (ověřený přes getPriceQuote). */
    promoCode?: string | null;
    /** Rezervace pro člena rodiny / kamaráda. */
    forPerson?: {
      name: string;
      relation: 'child' | 'partner' | 'parent' | 'friend' | 'other';
    } | null;
    /** Adresa klienta u služby s výjezdem. */
    visitAddress?: string | null;
  },
): Promise<BookingConfirmation> {
  const { data } = await fetchApi<{ data: BookingConfirmation }>(`/public/${slug}/bookings`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  reportSuccess('appointment', data);
  return data;
}

// ─── Skupinové lekce (sprint 10.0) ────────────────────────────────────

export interface PublicClassSession {
  id: string;
  serviceId: string;
  branchId: string;
  employeeId: string | null;
  employeeName: string | null;
  startsAt: string;
  endsAt: string;
  capacity: number;
  bookedCount: number;
  freeSpots: number;
}

export async function listClassSessions(
  slug: string,
  serviceId: string,
  range?: { from?: string; to?: string },
): Promise<PublicClassSession[]> {
  const params = new URLSearchParams({ serviceId });
  if (range?.from) params.append('from', range.from);
  if (range?.to) params.append('to', range.to);
  const { data } = await fetchApi<{ data: PublicClassSession[] }>(
    `/public/${slug}/class-sessions?${params.toString()}`,
  );
  return data;
}

export async function joinClassSession(
  slug: string,
  sessionId: string,
  input: {
    customerName: string;
    customerEmail: string;
    customerPhone?: string | null;
    customerNote?: string | null;
    spotLabel?: string | null;
  },
): Promise<BookingConfirmation> {
  const { data } = await fetchApi<{ data: BookingConfirmation }>(
    `/public/${slug}/class-sessions/${sessionId}/join`,
    { method: 'POST', body: JSON.stringify(input) },
  );
  reportSuccess('class', data);
  return data;
}

export interface SessionSpots {
  spotCount: number;
  taken: string[];
  free: string[];
}

/** Mapa míst v sále (spot booking) — která jsou volná/obsazená. */
export async function getSessionSpots(slug: string, sessionId: string): Promise<SessionSpots> {
  const { data } = await fetchApi<{ data: SessionSpots }>(
    `/public/${slug}/class-sessions/${sessionId}/spots`,
  );
  return data;
}

/** Rozvrh (sprint 10.17) — všechny otevřené lekce v období, napříč službami. */
export async function listAllClassSessions(
  slug: string,
  range: { from: string; to: string },
  signal?: AbortSignal,
): Promise<PublicClassSession[]> {
  const params = new URLSearchParams({ from: range.from, to: range.to });
  const { data } = await fetchApi<{ data: PublicClassSession[] }>(
    `/public/${slug}/class-sessions?${params.toString()}`,
    { signal },
  );
  return data;
}

export interface WaitlistEntry {
  id: string;
  position: number;
  status: string;
}

export async function joinClassWaitlist(
  slug: string,
  sessionId: string,
  input: { customerName: string; customerEmail: string; customerPhone?: string | null },
): Promise<WaitlistEntry> {
  const { data } = await fetchApi<{ data: WaitlistEntry }>(
    `/public/${slug}/class-sessions/${sessionId}/waitlist`,
    { method: 'POST', body: JSON.stringify(input) },
  );
  return data;
}

export async function joinWaitlist(
  slug: string,
  input: {
    serviceId: string;
    employeeId: string | null;
    desiredDate: string;
    customerName: string;
    customerEmail: string | null;
    customerPhone: string | null;
  },
): Promise<{ id: string }> {
  const { data } = await fetchApi<{ data: { id: string } }>(`/public/${slug}/waitlist`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export interface PriceQuote {
  codeValid: boolean | null;
  /** Příplatek za termín (prémiové hodiny). */
  surcharge: { label: string; surchargeHellers: number } | null;
  discount: {
    kind: 'promo' | 'last_minute' | 'early_bird' | 'time_discount';
    label: string;
    discountHellers: number;
  } | null;
  /** Nejnižší cena za posledních 30 dní (jen když je sleva). */
  lowest30dHellers: number | null;
  finalPriceHellers: number;
}

/** Náhled ceny se slevou (kód / last-minute / early bird); závazně počítá API při potvrzení. */
export async function getPriceQuote(
  slug: string,
  input: {
    serviceId: string;
    startsAt: string;
    priceHellers: number;
    code?: string;
    variantId?: string | null;
  },
): Promise<PriceQuote> {
  const q = new URLSearchParams({
    serviceId: input.serviceId,
    startsAt: input.startsAt,
    priceHellers: String(input.priceHellers),
    ...(input.code ? { code: input.code } : {}),
    ...(input.variantId ? { variantId: input.variantId } : {}),
  });
  const { data } = await fetchApi<{ data: PriceQuote }>(`/public/${slug}/pricing/quote?${q}`);
  return data;
}

/** Online nákup dárkového poukazu → odkaz na platební bránu. */
export async function purchaseVoucher(
  slug: string,
  input: {
    valueHellers: number;
    recipientName: string | null;
    recipientEmail: string | null;
    purchaserEmail: string;
  },
): Promise<{ code: string; checkoutUrl: string }> {
  const { data } = await fetchApi<{ data: { code: string; checkoutUrl: string } }>(
    `/public/${slug}/vouchers/purchase`,
    { method: 'POST', body: JSON.stringify({ ...input, currency: 'CZK' }) },
  );
  return data;
}

/** Uplatní doporučovací kód (REF-…) po první rezervaci nového zákazníka. */
export async function redeemReferral(
  slug: string,
  code: string,
  refereeEmail: string,
): Promise<void> {
  await fetchApi(`/public/${slug}/referral/redeem`, {
    method: 'POST',
    body: JSON.stringify({ code, refereeEmail }),
  });
}

export interface IntakeFormField {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'select' | 'checkbox' | 'date' | 'signature';
  required: boolean;
  options?: string[];
}
export interface PublicIntakeForm {
  id: string;
  name: string;
  description: string | null;
  serviceId: string | null;
  fields: IntakeFormField[];
}

export async function getIntakeForms(slug: string, serviceId: string): Promise<PublicIntakeForm[]> {
  const { data } = await fetchApi<{ data: PublicIntakeForm[] }>(
    `/public/${slug}/intake-forms?serviceId=${encodeURIComponent(serviceId)}`,
  );
  return data;
}

export async function submitIntakeForm(
  slug: string,
  formId: string,
  input: { bookingId: string; customerEmail: string; answers: Record<string, string | boolean> },
): Promise<void> {
  await fetchApi(`/public/${slug}/intake-forms/${formId}/submit`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}
