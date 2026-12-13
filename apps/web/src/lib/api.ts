// API klient pro admin endpointy. JWT token v paměti + localStorage.

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4010/api/v1';

const TOKEN_KEY = 'reserved_access_token';
const REFRESH_KEY = 'reserved_refresh_token';
const TENANT_KEY = 'reserved_tenant_slug';

export function getAccessToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function setAuth(access: string, refresh: string, slug: string): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(TOKEN_KEY, access);
  localStorage.setItem(REFRESH_KEY, refresh);
  localStorage.setItem(TENANT_KEY, slug);
}

export function clearAuth(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(REFRESH_KEY);
  localStorage.removeItem(TENANT_KEY);
}

export function getTenantSlug(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(TENANT_KEY);
}

/**
 * Dekoduje JWT a vrati impersonatedBy claim (UUID master admina), pokud existuje.
 * Pouziva se k zobrazeni impersonace banneru.
 */
export function getImpersonatedBy(): string | null {
  const token = getAccessToken();
  if (!token) return null;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const payloadJson = atob(parts[1]!.replace(/-/g, '+').replace(/_/g, '/'));
    const payload = JSON.parse(payloadJson) as { impersonatedBy?: string };
    return payload.impersonatedBy ?? null;
  } catch {
    return null;
  }
}

export class AdminApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function fetchApi<T>(path: string, init?: RequestInit, withAuth = true): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string>) ?? {}),
  };
  if (withAuth) {
    const token = getAccessToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const err = body?.error ?? { code: 'UNKNOWN', message: `HTTP ${res.status}` };
    throw new AdminApiError(res.status, err.code, err.message);
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

// ─── Auth ─────────────────────────────────────────────────────────────

export async function login(
  tenantSlug: string,
  email: string,
  password: string,
  totpCode?: string,
): Promise<{ accessToken: string; refreshToken: string }> {
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Tenant-ID': tenantSlug,
    },
    body: JSON.stringify(totpCode ? { email, password, totpCode } : { email, password }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new AdminApiError(
      res.status,
      body?.error?.code ?? 'LOGIN_FAILED',
      body?.error?.message ?? 'Přihlášení selhalo',
    );
  }
  return res.json();
}

/** Pošle odkaz pro nové heslo (odpověď je vždy stejná). */
export async function requestPasswordReset(tenantSlug: string, email: string): Promise<void> {
  const res = await fetch(`${API_BASE}/auth/password-reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Tenant-ID': tenantSlug },
    body: JSON.stringify({ email }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new AdminApiError(
      res.status,
      body?.error?.code ?? 'RESET_FAILED',
      body?.error?.message ?? 'Odeslání se nepovedlo.',
    );
  }
}

/** Nastaví heslo z odkazu (obnova hesla i přijetí pozvánky). */
export async function setPasswordWithToken(token: string, password: string): Promise<string> {
  const res = await fetch(`${API_BASE}/auth/password-set`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, password }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new AdminApiError(
      res.status,
      body?.error?.code ?? 'SET_PASSWORD_FAILED',
      body?.error?.message ?? 'Heslo se nepodařilo nastavit.',
    );
  }
  return body.data.email as string;
}

// ─── Účty týmu ────────────────────────────────────────────────────────

export type TeamRole = 'manager' | 'employee' | 'receptionist';

export interface TeamUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: 'owner' | TeamRole;
  isActive: boolean;
  invitePending: boolean;
  lastLoginAt: string | null;
  employeeId: string | null;
}

export async function getMe(): Promise<{ id: string; role: string; employeeId: string | null }> {
  const { data } = await fetchApi<{
    data: { id: string; role: string; employeeId: string | null };
  }>('/admin/users/me');
  return data;
}

export async function listTeamUsers(): Promise<TeamUser[]> {
  const { data } = await fetchApi<{ data: TeamUser[] }>('/admin/users');
  return data;
}

export async function inviteTeamUser(input: {
  email: string;
  firstName: string;
  lastName: string;
  role: TeamRole;
  employeeId?: string | null;
}): Promise<TeamUser> {
  const { data } = await fetchApi<{ data: TeamUser }>('/admin/users', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function resendTeamInvite(id: string): Promise<void> {
  await fetchApi(`/admin/users/${id}/resend-invite`, { method: 'POST' });
}

export async function updateTeamUser(
  id: string,
  input: { role?: TeamRole; isActive?: boolean; employeeId?: string | null },
): Promise<TeamUser> {
  const { data } = await fetchApi<{ data: TeamUser }>(`/admin/users/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  return data;
}

// ─── Bookings ─────────────────────────────────────────────────────────

export interface AdminBooking {
  id: string;
  tenantId: string;
  branchId: string;
  serviceId: string;
  employeeId: string | null;
  customerId: string | null;
  customerName: string;
  /** null = zákazník zadal jen telefon. */
  customerEmail: string | null;
  customerPhone: string | null;
  startsAt: string;
  endsAt: string;
  bufferStartsAt: string;
  bufferEndsAt: string;
  status: string;
  pricePaidHellers: number;
  currency: string;
  customerNote: string | null;
  internalNote: string | null;
  metadata?: Record<string, unknown> | null;
  cancelledReason?: string | null;
  seriesId: string | null;
  referenceCode: string;
  onlineMeetingUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export async function listBookings(filters: {
  from?: string;
  to?: string;
  status?: string;
}): Promise<AdminBooking[]> {
  const params = new URLSearchParams();
  if (filters.from) params.append('from', filters.from);
  if (filters.to) params.append('to', filters.to);
  if (filters.status) params.append('status', filters.status);
  const { data } = await fetchApi<{ data: AdminBooking[] }>(`/admin/bookings?${params.toString()}`);
  return data;
}

export async function rescheduleBooking(
  id: string,
  newStartsAt: string,
  newEmployeeId?: string,
  opts: { newDurationMinutes?: number; notifyCustomer?: boolean } = {},
): Promise<AdminBooking> {
  const body: Record<string, unknown> = {
    newStartsAt,
    notifyCustomer: opts.notifyCustomer ?? true,
  };
  if (newEmployeeId) body.newEmployeeId = newEmployeeId;
  if (opts.newDurationMinutes) body.newDurationMinutes = opts.newDurationMinutes;
  const { data } = await fetchApi<{ data: AdminBooking }>(`/admin/bookings/${id}/reschedule`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  return data;
}

/** Ruční rezervace z administrace (zákazník volá / přijde osobně). */
export async function createAdminBooking(input: {
  serviceId: string;
  employeeId: string;
  startsAt: string;
  durationMinutes?: number;
  customerName: string;
  customerEmail: string | null;
  customerPhone?: string | null;
  internalNote?: string | null;
  skipEmail?: boolean;
  walkIn?: boolean;
  priceHellers?: number;
}): Promise<AdminBooking> {
  const { data } = await fetchApi<{ data: AdminBooking }>('/admin/bookings', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function cancelBooking(id: string, reason: string): Promise<AdminBooking> {
  const { data } = await fetchApi<{ data: AdminBooking }>(`/admin/bookings/${id}/cancel`, {
    method: 'POST',
    body: JSON.stringify({ reason, notifyCustomer: true }),
  });
  return data;
}

export async function markBookingNoShow(id: string): Promise<AdminBooking> {
  const { data } = await fetchApi<{ data: AdminBooking }>(`/admin/bookings/${id}/mark-no-show`, {
    method: 'POST',
  });
  return data;
}

export async function sendPayLink(
  bookingId: string,
  channels: Array<'email' | 'sms'>,
): Promise<{ amountHellers: number; checkoutUrl: string; sentTo: Array<'email' | 'sms'> }> {
  const { data } = await fetchApi<{
    data: { amountHellers: number; checkoutUrl: string; sentTo: Array<'email' | 'sms'> };
  }>(`/admin/payments/pay-link`, { method: 'POST', body: JSON.stringify({ bookingId, channels }) });
  return data;
}

export async function approveBooking(id: string): Promise<AdminBooking> {
  const { data } = await fetchApi<{ data: AdminBooking }>(`/admin/bookings/${id}/approve`, {
    method: 'POST',
  });
  return data;
}

/** Hromadná rezervace 2–10 lidí (každý u svého holiče, stejný čas a služba). */
export async function createGroupBooking(input: {
  serviceId: string;
  startsAt: string;
  organizerName: string;
  organizerEmail: string | null;
  organizerPhone: string | null;
  people: Array<{ name: string; employeeId: string }>;
  note: string | null;
}): Promise<{ groupId: string; bookings: AdminBooking[] }> {
  const { data } = await fetchApi<{ data: { groupId: string; bookings: AdminBooking[] } }>(
    `/admin/bookings/group`,
    { method: 'POST', body: JSON.stringify(input) },
  );
  return data;
}

export async function markBookingCompleted(id: string): Promise<AdminBooking> {
  const { data } = await fetchApi<{ data: AdminBooking }>(`/admin/bookings/${id}/mark-completed`, {
    method: 'POST',
  });
  return data;
}

// ─── Services + Employees (pro decorating events) ────────────────────

export interface AdminService {
  id: string;
  name: string;
  color: string | null;
  durationMinutes: number;
  priceHellers: number;
  currency: string;
}

export interface AdminEmployee {
  id: string;
  firstName: string;
  lastName: string;
  displayName: string | null;
  color: string | null;
}

export async function listServices(): Promise<AdminService[]> {
  const { data } = await fetchApi<{ data: AdminService[] }>(`/admin/services`);
  return data;
}

export async function listEmployees(): Promise<AdminEmployee[]> {
  const { data } = await fetchApi<{ data: AdminEmployee[] }>(`/admin/employees`);
  return data;
}

// ─── Services CRUD (sprint 1.3) ───────────────────────────────────────

export interface AdminServiceFull extends AdminService {
  description: string | null;
  categoryId: string | null;
  bufferAfterMinutes: number;
  bufferBeforeMinutes: number;
  imageUrl: string | null;
  isPublic: boolean;
  depositPercent: number | null;
  capacity: number;
  /** Archetyp služby (sprint 10.1) — NULL = bez archetypu. */
  archetype: string | null;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  metadata?: {
    priceType?: 'fixed' | 'from' | 'free';
    bookingWindow?: { days: number[]; from: string; to: string };
    variants?: ServiceVariant[] | null;
    mobile?: { enabled: boolean; travelFeeHellers: number; areaNote?: string | null } | null;
  } | null;
}

// ─── Archetypy služeb (sprint 10.1) ───────────────────────────────────

export interface ServiceArchetypeSpec {
  id: string;
  label: string;
  description: string;
  defaultCapacity: number;
  group: boolean;
}

export async function listServiceArchetypes(): Promise<ServiceArchetypeSpec[]> {
  const { data } = await fetchApi<{ data: ServiceArchetypeSpec[] }>(`/admin/services/archetypes`);
  return data;
}

export interface AdminServiceCategory {
  id: string;
  name: string;
  description: string | null;
  color: string | null;
  icon: string | null;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
}

export async function listServicesFull(): Promise<AdminServiceFull[]> {
  const { data } = await fetchApi<{ data: AdminServiceFull[] }>(`/admin/services`);
  return data;
}

export async function listServiceCategories(): Promise<AdminServiceCategory[]> {
  const { data } = await fetchApi<{ data: AdminServiceCategory[] }>(`/admin/service-categories`);
  return data;
}

/** Varianta služby (např. krátké / dlouhé vlasy) s vlastní délkou a cenou. */
export interface ServiceVariant {
  id: string;
  name: string;
  durationMinutes: number;
  priceHellers: number;
}

export async function createService(input: {
  categoryId?: string | null;
  name: string;
  description?: string | null;
  durationMinutes: number;
  bufferAfterMinutes?: number;
  bufferBeforeMinutes?: number;
  priceHellers: number;
  currency?: string;
  color?: string | null;
  imageUrl?: string | null;
  isPublic?: boolean;
  depositPercent?: number | null;
  capacity?: number;
  archetype?: string | null;
  sortOrder?: number;
  priceType?: 'fixed' | 'from' | 'free';
  bookingWindow?: { days: number[]; from: string; to: string } | null;
  variants?: Array<Omit<ServiceVariant, 'id'> & { id?: string }> | null;
  mobile?: { enabled: boolean; travelFeeHellers: number; areaNote?: string | null } | null;
}): Promise<AdminServiceFull> {
  const { data } = await fetchApi<{ data: AdminServiceFull }>(`/admin/services`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function updateService(
  id: string,
  input: Partial<Parameters<typeof createService>[0]> & { isActive?: boolean },
): Promise<AdminServiceFull> {
  const { data } = await fetchApi<{ data: AdminServiceFull }>(`/admin/services/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  return data;
}

export async function deleteService(id: string): Promise<void> {
  await fetchApi(`/admin/services/${id}`, { method: 'DELETE' });
}

export async function createServiceCategory(input: {
  name: string;
  description?: string | null;
  color?: string | null;
  icon?: string | null;
  sortOrder?: number;
}): Promise<AdminServiceCategory> {
  const { data } = await fetchApi<{ data: AdminServiceCategory }>(`/admin/service-categories`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

// ─── Employees CRUD (sprint 1.3) ──────────────────────────────────────

export interface AdminEmployeeFull extends AdminEmployee {
  email: string | null;
  phone: string | null;
  title: string | null;
  bio: string | null;
  avatarUrl: string | null;
  isActive: boolean;
  isPublic: boolean;
  acceptsOnlineBookings: boolean;
  sortOrder: number;
  createdAt: string;
}

export async function listEmployeesFull(): Promise<AdminEmployeeFull[]> {
  const { data } = await fetchApi<{ data: AdminEmployeeFull[] }>(`/admin/employees`);
  return data;
}

export async function createEmployee(input: {
  firstName: string;
  lastName: string;
  displayName?: string | null;
  email?: string | null;
  phone?: string | null;
  title?: string | null;
  bio?: string | null;
  color?: string | null;
  avatarUrl?: string | null;
  isPublic?: boolean;
  acceptsOnlineBookings?: boolean;
  sortOrder?: number;
  /** Služby, které zaměstnanec dělá — bez nich na něj nejde rezervovat. */
  serviceIds?: string[];
  /** Vlastní délka / cena služby u zaměstnance (null = podle služby). */
  serviceTerms?: EmployeeServiceTerm[];
}): Promise<AdminEmployeeFull> {
  const { data } = await fetchApi<{ data: AdminEmployeeFull }>(`/admin/employees`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function updateEmployee(
  id: string,
  input: Partial<Parameters<typeof createEmployee>[0]> & { isActive?: boolean },
): Promise<AdminEmployeeFull> {
  const { data } = await fetchApi<{ data: AdminEmployeeFull }>(`/admin/employees/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  return data;
}

export interface EmployeeServiceTerm {
  serviceId: string;
  customDurationMinutes: number | null;
  customPriceHellers: number | null;
}

/** Služby přiřazené zaměstnanci vč. vlastní délky / ceny (GET /admin/employees/:id). */
export async function getEmployeeServices(id: string): Promise<EmployeeServiceTerm[]> {
  const { data } = await fetchApi<{ data: { services: EmployeeServiceTerm[] } }>(
    `/admin/employees/${id}`,
  );
  return data.services;
}

export interface WorkingHoursDay {
  /** ISO den v týdnu: 1 = pondělí … 7 = neděle. */
  dayOfWeek: number;
  /** HH:MM */
  startTime: string;
  endTime: string;
  breakStartTime?: string | null;
  breakEndTime?: string | null;
  /** 'all' každý týden, 'odd'/'even' jen liché/sudé týdny. */
  weekParity?: 'all' | 'odd' | 'even';
}

export async function getEmployeeSchedule(id: string): Promise<WorkingHoursDay[]> {
  const { data } = await fetchApi<{ data: WorkingHoursDay[] }>(`/admin/employees/${id}/schedule`);
  // DB vrací čas jako HH:MM:SS
  return data.map((d) => ({
    dayOfWeek: d.dayOfWeek,
    startTime: d.startTime.slice(0, 5),
    endTime: d.endTime.slice(0, 5),
    breakStartTime: d.breakStartTime?.slice(0, 5) ?? null,
    breakEndTime: d.breakEndTime?.slice(0, 5) ?? null,
    weekParity: d.weekParity ?? 'all',
  }));
}

export interface ScheduleOverride {
  id: string;
  date: string;
  startTime: string | null;
  endTime: string | null;
  note: string | null;
}

export async function listScheduleOverrides(employeeId: string): Promise<ScheduleOverride[]> {
  const { data } = await fetchApi<{ data: ScheduleOverride[] }>(
    `/admin/employees/${employeeId}/schedule-overrides`,
  );
  return data;
}

export async function saveScheduleOverride(
  employeeId: string,
  input: { date: string; startTime: string | null; endTime: string | null; note: string | null },
): Promise<void> {
  await fetchApi(`/admin/employees/${employeeId}/schedule-overrides`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function deleteScheduleOverride(
  employeeId: string,
  overrideId: string,
): Promise<void> {
  await fetchApi(`/admin/employees/${employeeId}/schedule-overrides/${overrideId}`, {
    method: 'DELETE',
  });
}

export async function setEmployeeSchedule(id: string, schedule: WorkingHoursDay[]): Promise<void> {
  await fetchApi(`/admin/employees/${id}/schedule`, {
    method: 'PUT',
    body: JSON.stringify({ schedule }),
  });
}

export async function deleteEmployee(id: string): Promise<void> {
  await fetchApi(`/admin/employees/${id}`, { method: 'DELETE' });
}

// ─── Customers (sprint 1.7) ──────────────────────────────────────────

export interface AdminCustomer {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  customerType: string;
  createdAt: string;
}

export interface AdminCustomerTag {
  id: string;
  tag: string;
  color: string | null;
  createdAt: string;
}

export interface AdminCustomerNote {
  id: string;
  note: string;
  category: string;
  visibility: string;
  createdBy: string | null;
  createdAt: string;
}

export interface AdminCustomerBooking {
  id: string;
  startsAt: string;
  endsAt: string;
  status: string;
  serviceId: string;
  employeeId: string | null;
  referenceCode: string;
  pricePaidHellers: number;
}

export interface AdminCustomerDetail {
  customer: AdminCustomer & {
    marketingOptIn: boolean;
    country: string | null;
    metadata: Record<string, unknown>;
    trusted: boolean;
    relation: string | null;
  };
  /** Rodina a přátelé: hlavní karta (u člena) a členové (u hlavního klienta). */
  parent: { id: string; firstName: string; lastName: string } | null;
  members: Array<{ id: string; firstName: string; lastName: string; relation: string | null }>;
  tags: AdminCustomerTag[];
  notes: AdminCustomerNote[];
  bookings: AdminCustomerBooking[];
  stats: {
    totalBookings: number;
    completedCount: number;
    cancelledCount: number;
    noShowCount: number;
    totalSpentHellers: number;
  };
}

export async function listCustomers(opts: {
  search?: string;
  tag?: string;
}): Promise<AdminCustomer[]> {
  const params = new URLSearchParams();
  if (opts.search) params.append('search', opts.search);
  if (opts.tag) params.append('tag', opts.tag);
  const { data } = await fetchApi<{ data: AdminCustomer[] }>(
    `/admin/customers?${params.toString()}`,
  );
  return data;
}

export async function listCustomerTags(): Promise<
  Array<{ tag: string; color: string | null; count: number }>
> {
  const { data } = await fetchApi<{
    data: Array<{ tag: string; color: string | null; count: number }>;
  }>(`/admin/customers/tags`);
  return data;
}

export async function getCustomerDetail(id: string): Promise<AdminCustomerDetail> {
  const { data } = await fetchApi<{ data: AdminCustomerDetail }>(`/admin/customers/${id}`);
  return data;
}

export async function addCustomerTag(
  customerId: string,
  tag: string,
  color?: string,
): Promise<void> {
  await fetchApi(`/admin/customers/${customerId}/tags`, {
    method: 'POST',
    body: JSON.stringify({ tag, color: color ?? null }),
  });
}

export async function removeCustomerTag(customerId: string, tag: string): Promise<void> {
  await fetchApi(`/admin/customers/${customerId}/tags/${encodeURIComponent(tag)}`, {
    method: 'DELETE',
  });
}

export async function addCustomerNote(
  customerId: string,
  note: string,
  category: string = 'general',
): Promise<void> {
  await fetchApi(`/admin/customers/${customerId}/notes`, {
    method: 'POST',
    body: JSON.stringify({ note, category, visibility: 'all' }),
  });
}

// ─── GDPR: export a výmaz osobních údajů ─────────────────────────────

export interface GdprExport {
  format: string;
  generatedAt: string;
  tenantId: string;
  subject: { type: string; id: string };
  customer?: Record<string, unknown>;
  employee?: Record<string, unknown>;
  data: Record<string, Array<Record<string, unknown>>>;
  pocty: Record<string, number>;
  nezahrnuto: Array<{ zdroj: string; duvod: string }>;
}

export interface GdprEraseResult {
  subject: { type: string; id: string };
  erasedAt: string;
  anonymizedEmail: string;
  smazano: Record<string, number>;
  anonymizovano: Record<string, number>;
  ponechano: Array<{ zdroj: string; duvod: string }>;
}

export async function exportCustomerGdpr(customerId: string): Promise<GdprExport> {
  const { data } = await fetchApi<{ data: GdprExport }>(
    `/admin/gdpr/customers/${customerId}/export`,
  );
  return data;
}

/** Nevratné. `confirm: true` posílá API schválně explicitně — viz gdpr.dto.ts. */
export async function eraseCustomerGdpr(
  customerId: string,
  reason?: string,
): Promise<GdprEraseResult> {
  const { data } = await fetchApi<{ data: GdprEraseResult }>(
    `/admin/gdpr/customers/${customerId}/erase`,
    {
      method: 'POST',
      body: JSON.stringify({ confirm: true, ...(reason ? { reason } : {}) }),
    },
  );
  return data;
}

export async function exportEmployeeGdpr(employeeId: string): Promise<GdprExport> {
  const { data } = await fetchApi<{ data: GdprExport }>(
    `/admin/gdpr/employees/${employeeId}/export`,
  );
  return data;
}

export async function eraseEmployeeGdpr(
  employeeId: string,
  reason?: string,
): Promise<GdprEraseResult> {
  const { data } = await fetchApi<{ data: GdprEraseResult }>(
    `/admin/gdpr/employees/${employeeId}/erase`,
    {
      method: 'POST',
      body: JSON.stringify({ confirm: true, ...(reason ? { reason } : {}) }),
    },
  );
  return data;
}

// ─── Settings, Blocks, Holidays (sprint 1.8) ─────────────────────────

export interface BookingRules {
  maxDaysAhead: number;
  minHoursBefore: number;
  stornoLimitHours: number;
  presunLimitHours: number;
  slotIntervalMinutes: number;
  dynamicDepositByRisk: boolean;
  lastMinute: { hoursBefore: number; percent: number } | null;
  earlyBird: { daysBefore: number; percent: number } | null;
  timePriceRules: TimePriceRule[];
  requireApproval: boolean;
  perDayRescheduleRules: Array<{ fromDay: string; toDay: string | null }>;
}

/** Příplatek nebo sleva v určité dny/hodiny (prémiové hodiny, šťastné hodiny, výprodej). */
export interface TimePriceRule {
  kind: 'surcharge' | 'discount';
  name: string;
  days: number[];
  from: string;
  to: string;
  percent: number;
  serviceIds: string[] | null;
  dateFrom: string | null;
  dateTo: string | null;
}

export async function getBookingRules(): Promise<BookingRules> {
  const { data } = await fetchApi<{ data: BookingRules }>(`/admin/settings/booking`);
  return data;
}

export async function updateBookingRules(rules: Partial<BookingRules>): Promise<BookingRules> {
  const { data } = await fetchApi<{ data: BookingRules }>(`/admin/settings/booking`, {
    method: 'PATCH',
    body: JSON.stringify(rules),
  });
  return data;
}

export interface AdminBlock {
  id: string;
  startsAt: string;
  endsAt: string;
  blockType: string;
  title: string | null;
  note: string | null;
  branchId: string | null;
  employeeId: string | null;
}

export async function listBlocks(from?: string, to?: string): Promise<AdminBlock[]> {
  const params = new URLSearchParams();
  if (from) params.append('from', from);
  if (to) params.append('to', to);
  const { data } = await fetchApi<{ data: AdminBlock[] }>(`/admin/blocks?${params.toString()}`);
  return data;
}

export async function createBlock(input: {
  startsAt: string;
  endsAt: string;
  blockType: string;
  title?: string;
  note?: string;
  employeeId?: string;
}): Promise<AdminBlock> {
  const { data } = await fetchApi<{ data: AdminBlock }>(`/admin/blocks`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function deleteBlock(id: string): Promise<void> {
  await fetchApi(`/admin/blocks/${id}`, { method: 'DELETE' });
}

export interface AdminHoliday {
  id: string;
  date: string;
  name: string;
  source: string;
  isOpen: boolean;
}

export async function listHolidays(from?: string, to?: string): Promise<AdminHoliday[]> {
  const params = new URLSearchParams();
  if (from) params.append('from', from);
  if (to) params.append('to', to);
  const { data } = await fetchApi<{ data: AdminHoliday[] }>(`/admin/holidays?${params.toString()}`);
  return data;
}

export async function createHoliday(input: {
  date: string;
  name: string;
  isOpen?: boolean;
}): Promise<AdminHoliday> {
  const { data } = await fetchApi<{ data: AdminHoliday }>(`/admin/holidays`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function deleteHoliday(id: string): Promise<void> {
  await fetchApi(`/admin/holidays/${id}`, { method: 'DELETE' });
}

export async function importCzHolidays(
  year: number,
): Promise<{ inserted: number; skipped: number }> {
  const { data } = await fetchApi<{ data: { inserted: number; skipped: number } }>(
    `/admin/holidays/import-cz?year=${year}`,
    { method: 'POST' },
  );
  return data;
}

// ─── Branches (sprint 2.4) ───────────────────────────────────────────

export interface AdminBranch {
  id: string;
  name: string;
  slug: string;
  address: string | null;
  city: string | null;
  postalCode: string | null;
  country: string;
  phone: string | null;
  email: string | null;
  timezone: string | null;
  isDefault: string | null;
  createdAt: string;
}

export async function listBranches(): Promise<AdminBranch[]> {
  const { data } = await fetchApi<{ data: AdminBranch[] }>(`/admin/branches`);
  return data;
}

export async function createBranch(input: {
  name: string;
  slug: string;
  address?: string;
  city?: string;
  postalCode?: string;
  country?: string;
  phone?: string;
  email?: string;
}): Promise<AdminBranch> {
  const { data } = await fetchApi<{ data: AdminBranch }>(`/admin/branches`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function updateBranch(
  id: string,
  input: Partial<{
    name: string;
    slug: string;
    address: string | null;
    city: string | null;
    postalCode: string | null;
    country: string;
    phone: string | null;
    email: string | null;
  }>,
): Promise<AdminBranch> {
  const { data } = await fetchApi<{ data: AdminBranch }>(`/admin/branches/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  return data;
}

export async function deleteBranch(id: string): Promise<void> {
  await fetchApi(`/admin/branches/${id}`, { method: 'DELETE' });
}

// ─── Rules (sprint 2.5) ──────────────────────────────────────────────

export interface AdminRule {
  id: string;
  name: string;
  description: string | null;
  triggerEvent: string;
  conditions: unknown;
  actions: Array<{ type: string; config: Record<string, unknown> }>;
  isEnabled: boolean;
  priority: number;
  triggerCount: number;
  lastTriggeredAt: string | null;
  createdAt: string;
}

export interface AdminRuleExecution {
  id: string;
  ruleId: string;
  eventType: string;
  eventPayload: Record<string, unknown>;
  matched: boolean;
  actionResults: Array<{ action: string; status: string; message?: string }>;
  durationMs: number | null;
  error: string | null;
  createdAt: string;
}

export async function listRules(): Promise<AdminRule[]> {
  const { data } = await fetchApi<{ data: AdminRule[] }>(`/admin/rules`);
  return data;
}

export async function createRule(input: {
  name: string;
  description?: string;
  triggerEvent: string;
  conditions: unknown;
  actions: Array<{ type: string; config: Record<string, unknown> }>;
  isEnabled?: boolean;
  priority?: number;
}): Promise<AdminRule> {
  const { data } = await fetchApi<{ data: AdminRule }>(`/admin/rules`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function updateRule(
  id: string,
  input: Partial<{
    name: string;
    description: string | null;
    triggerEvent: string;
    conditions: unknown;
    actions: Array<{ type: string; config: Record<string, unknown> }>;
    isEnabled: boolean;
    priority: number;
  }>,
): Promise<AdminRule> {
  const { data } = await fetchApi<{ data: AdminRule }>(`/admin/rules/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  return data;
}

export async function deleteRule(id: string): Promise<void> {
  await fetchApi(`/admin/rules/${id}`, { method: 'DELETE' });
}

export async function listRuleExecutions(
  ruleId: string,
  limit = 20,
): Promise<AdminRuleExecution[]> {
  const { data } = await fetchApi<{ data: AdminRuleExecution[] }>(
    `/admin/rules/${ruleId}/executions?limit=${limit}`,
  );
  return data;
}

// ─── Credit packs (sprint 3.1) ───────────────────────────────────────

export interface AdminCreditPack {
  id: string;
  name: string;
  description: string | null;
  mode: 'per_visit' | 'per_credit';
  totalCredits: number;
  validityDays: number | null;
  priceHellers: number;
  currency: string;
  allowedServiceIds: string[];
  allowedBranchIds: string[];
  creditCostsByService: Record<string, number>;
  isActive: boolean;
  createdAt: string;
}

export interface AdminCustomerCreditPack {
  id: string;
  creditPackId: string;
  packName: string | null;
  creditsRemaining: number;
  creditsAtPurchase: number;
  snapshotMode: 'per_visit' | 'per_credit';
  validFrom: string;
  validUntil: string | null;
  status: 'active' | 'expired' | 'used_up' | 'refunded' | 'cancelled';
  pricePaidHellers: number;
  note: string | null;
  purchasedAt: string;
}

export interface AdminCreditUse {
  id: string;
  bookingId: string | null;
  creditsDeducted: number;
  action: 'consumed' | 'refunded' | 'penalty' | 'admin_adjustment' | 'expired_balance';
  note: string | null;
  createdAt: string;
}

export async function listCreditPacks(): Promise<AdminCreditPack[]> {
  const { data } = await fetchApi<{ data: AdminCreditPack[] }>(`/admin/credit-packs`);
  return data;
}

export async function createCreditPack(input: {
  name: string;
  description?: string;
  mode: 'per_visit' | 'per_credit';
  totalCredits: number;
  validityDays?: number | null;
  priceHellers: number;
  currency?: string;
  allowedServiceIds: string[];
  allowedBranchIds: string[];
  creditCostsByService?: Record<string, number>;
  isActive?: boolean;
}): Promise<AdminCreditPack> {
  const { data } = await fetchApi<{ data: AdminCreditPack }>(`/admin/credit-packs`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function updateCreditPack(
  id: string,
  input: Partial<Parameters<typeof createCreditPack>[0]>,
): Promise<AdminCreditPack> {
  const { data } = await fetchApi<{ data: AdminCreditPack }>(`/admin/credit-packs/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  return data;
}

export async function deleteCreditPack(id: string): Promise<void> {
  await fetchApi(`/admin/credit-packs/${id}`, { method: 'DELETE' });
}

export async function listCustomerCreditPacks(
  customerId: string,
): Promise<AdminCustomerCreditPack[]> {
  const { data } = await fetchApi<{ data: AdminCustomerCreditPack[] }>(
    `/admin/customers/${customerId}/credit-packs`,
  );
  return data;
}

export async function allocateCreditPack(
  customerId: string,
  input: { creditPackId: string; pricePaidHellers?: number; note?: string },
): Promise<AdminCustomerCreditPack> {
  const { data } = await fetchApi<{ data: AdminCustomerCreditPack }>(
    `/admin/customers/${customerId}/credit-packs`,
    { method: 'POST', body: JSON.stringify(input) },
  );
  return data;
}

export async function adjustCreditAllocation(
  allocationId: string,
  creditsDelta: number,
  note: string,
): Promise<{ allocationId: string; newRemaining: number }> {
  const { data } = await fetchApi<{ data: { allocationId: string; newRemaining: number } }>(
    `/admin/credit-packs/allocation/${allocationId}/adjust`,
    { method: 'PATCH', body: JSON.stringify({ creditsDelta, note }) },
  );
  return data;
}

export async function listCreditUses(allocationId: string): Promise<AdminCreditUse[]> {
  const { data } = await fetchApi<{ data: AdminCreditUse[] }>(
    `/admin/credit-packs/allocation/${allocationId}/uses`,
  );
  return data;
}

// ─── Reports (sprint 4.1) ────────────────────────────────────────────

export interface ReportFilters {
  from?: string;
  to?: string;
  branchId?: string;
}

function buildReportQuery(f: ReportFilters): string {
  const params = new URLSearchParams();
  if (f.from) params.append('from', f.from);
  if (f.to) params.append('to', f.to);
  if (f.branchId) params.append('branchId', f.branchId);
  return params.toString();
}

export interface ReportOverview {
  totalBookings: number;
  revenueHellers: number;
  completedCount: number;
  cancelledCount: number;
  noShowCount: number;
  confirmedCount: number;
  uniqueCustomers: number;
  activeCreditPacks: number;
}

export interface ReportOverviewWithCompare {
  current: ReportOverview;
  previous: ReportOverview;
}

export async function getReportOverview(
  filters: ReportFilters,
): Promise<ReportOverviewWithCompare> {
  const qs = buildReportQuery(filters);
  const { data } = await fetchApi<{ data: ReportOverviewWithCompare }>(
    `/admin/reports/overview?${qs}`,
  );
  return data;
}

export interface ClassUtilization {
  sessions: number;
  totalCapacity: number;
  totalBooked: number;
  fillRatePct: number;
  present: number;
  noShow: number;
  attendanceRatePct: number;
}

export async function getClassUtilization(filters: ReportFilters): Promise<ClassUtilization> {
  const qs = buildReportQuery(filters);
  const { data } = await fetchApi<{ data: ClassUtilization }>(
    `/admin/reports/class-utilization?${qs}`,
  );
  return data;
}

export interface MrrReport {
  activeSubscriptions: number;
  mrrHellers: number;
  arrHellers: number;
}

export async function getMrr(): Promise<MrrReport> {
  const { data } = await fetchApi<{ data: MrrReport }>(`/admin/reports/mrr`);
  return data;
}

export interface BookingPerDay {
  day: string;
  count: number;
  revenueHellers: number;
}

export async function getBookingsPerDay(filters: ReportFilters): Promise<BookingPerDay[]> {
  const qs = buildReportQuery(filters);
  const { data } = await fetchApi<{ data: BookingPerDay[] }>(
    `/admin/reports/bookings-per-day?${qs}`,
  );
  return data;
}

export interface TopServiceRow {
  serviceId: string;
  serviceName: string;
  bookings: number;
  revenueHellers: number;
}

export async function getTopServices(filters: ReportFilters): Promise<TopServiceRow[]> {
  const qs = buildReportQuery(filters);
  const { data } = await fetchApi<{ data: TopServiceRow[] }>(`/admin/reports/top-services?${qs}`);
  return data;
}

export interface TopEmployeeRow {
  employeeId: string | null;
  name: string;
  bookings: number;
  completedCount: number;
  revenueHellers: number;
}

export async function getTopEmployees(filters: ReportFilters): Promise<TopEmployeeRow[]> {
  const qs = buildReportQuery(filters);
  const { data } = await fetchApi<{ data: TopEmployeeRow[] }>(`/admin/reports/top-employees?${qs}`);
  return data;
}

export interface StaffPerformanceRow {
  employeeId: string;
  name: string;
  email: string | null;
  bookings: number;
  completed: number;
  noShow: number;
  cancelled: number;
  revenueHellers: number;
  avgTicketHellers: number;
  workedMinutes: number;
  newClients: number;
  returningClients: number;
  rebookRate: number;
  rating: number | null;
  reviewCount: number;
}

export async function getStaffPerformance(filters: ReportFilters): Promise<StaffPerformanceRow[]> {
  const { data } = await fetchApi<{ data: StaffPerformanceRow[] }>(
    `/admin/reports/staff-performance?${buildReportQuery(filters)}`,
  );
  return data;
}

export async function sendStaffPerformance(
  employeeId: string,
  filters: ReportFilters,
): Promise<{ sentTo: string }> {
  const { data } = await fetchApi<{ data: { sentTo: string } }>(
    `/admin/reports/staff-performance/${employeeId}/send?${buildReportQuery(filters)}`,
    { method: 'POST' },
  );
  return data;
}

export interface TopCustomerRow {
  customerId: string;
  name: string;
  email: string;
  bookings: number;
  spentHellers: number;
  noShowCount: number;
}

export async function getTopCustomers(filters: ReportFilters): Promise<TopCustomerRow[]> {
  const qs = buildReportQuery(filters);
  const { data } = await fetchApi<{ data: TopCustomerRow[] }>(`/admin/reports/top-customers?${qs}`);
  return data;
}

export interface CreditPackSummary {
  status: string;
  count: number;
  totalCreditsRemaining: number;
  totalRevenueHellers: number;
}

export async function getCreditPacksSummary(): Promise<CreditPackSummary[]> {
  const { data } = await fetchApi<{ data: CreditPackSummary[] }>(`/admin/reports/credit-packs`);
  return data;
}

export interface EmailStatsRow {
  template: string;
  total: number;
  sent: number;
  failed: number;
  pending: number;
}

export interface EmailStats {
  totals: { total: number; sent: number; failed: number; pending: number };
  perTemplate: EmailStatsRow[];
}

export async function getEmailStats(filters: ReportFilters): Promise<EmailStats> {
  const qs = buildReportQuery(filters);
  const { data } = await fetchApi<{ data: EmailStats }>(`/admin/reports/emails?${qs}`);
  return data;
}

// ─── Payments (sprint 3.2) ───────────────────────────────────────────

// POZOR: musí se shodovat s PAYMENT_METHOD_TYPES v API
// (apps/api/src/payments/dto/payment.dto.ts). Jsou to dvě nezávislá místa a
// rozešla se: API české brány přijímalo, ale admin o nich nevěděl, takže se
// nedaly nastavit jinak než přímým voláním API.
export type PaymentMethodType =
  | 'cash'
  | 'card_terminal'
  | 'qr_bank'
  | 'stripe'
  | 'gopay'
  | 'comgate'
  | 'thepay'
  | 'payu'
  | 'gpwebpay';
export type PaymentStatus = 'pending' | 'succeeded' | 'failed' | 'refunded' | 'cancelled';

export interface AdminPaymentMethod {
  id: string;
  methodType: PaymentMethodType;
  displayName: string | null;
  config: Record<string, unknown>;
  isEnabled: boolean;
  sortOrder: number;
}

export interface AdminPayment {
  id: string;
  customerId: string | null;
  bookingId: string | null;
  creditPackAllocationId: string | null;
  amountHellers: number;
  currency: string;
  methodType: PaymentMethodType;
  status: PaymentStatus;
  description: string | null;
  referenceCode: string | null;
  paidAt: string | null;
  createdAt: string;
}

export async function listPaymentMethods(): Promise<AdminPaymentMethod[]> {
  const { data } = await fetchApi<{ data: AdminPaymentMethod[] }>(`/admin/payment-methods`);
  return data;
}

export async function upsertPaymentMethod(input: {
  methodType: PaymentMethodType;
  displayName?: string;
  config?: Record<string, unknown>;
  isEnabled?: boolean;
  sortOrder?: number;
}): Promise<AdminPaymentMethod> {
  const { data } = await fetchApi<{ data: AdminPaymentMethod }>(`/admin/payment-methods`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function deletePaymentMethod(methodType: string): Promise<void> {
  await fetchApi(`/admin/payment-methods/${methodType}`, { method: 'DELETE' });
}

export async function listPayments(filters: {
  from?: string;
  to?: string;
  status?: PaymentStatus;
  methodType?: PaymentMethodType;
  customerId?: string;
}): Promise<AdminPayment[]> {
  const params = new URLSearchParams();
  if (filters.from) params.append('from', filters.from);
  if (filters.to) params.append('to', filters.to);
  if (filters.status) params.append('status', filters.status);
  if (filters.methodType) params.append('methodType', filters.methodType);
  if (filters.customerId) params.append('customerId', filters.customerId);
  const { data } = await fetchApi<{ data: AdminPayment[] }>(`/admin/payments?${params.toString()}`);
  return data;
}

export async function recordPayment(input: {
  customerId?: string;
  bookingId?: string;
  creditPackAllocationId?: string;
  amountHellers: number;
  currency?: string;
  methodType: PaymentMethodType;
  description?: string;
  referenceCode?: string;
}): Promise<AdminPayment> {
  const { data } = await fetchApi<{ data: AdminPayment }>(`/admin/payments`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function markPaymentPaid(id: string): Promise<AdminPayment> {
  const { data } = await fetchApi<{ data: AdminPayment }>(`/admin/payments/${id}/mark-paid`, {
    method: 'POST',
  });
  return data;
}

export async function refundPayment(
  id: string,
  amountHellers?: number,
  reason?: string,
): Promise<AdminPayment> {
  const { data } = await fetchApi<{ data: AdminPayment }>(`/admin/payments/${id}/refund`, {
    method: 'POST',
    body: JSON.stringify({ amountHellers, reason }),
  });
  return data;
}

export async function generateQrForPayment(
  id: string,
): Promise<{ spayd: string; amount: number; iban: string }> {
  const { data } = await fetchApi<{ data: { spayd: string; amount: number; iban: string } }>(
    `/admin/payments/${id}/qr`,
  );
  return data;
}

export async function createCheckout(input: {
  methodType: 'stripe' | 'gopay' | 'mock';
  amountHellers: number;
  currency?: string;
  description: string;
  customerId?: string;
  customerEmail?: string;
  bookingId?: string;
  creditPackAllocationId?: string;
}): Promise<{ paymentId: string; checkoutUrl: string }> {
  const { data } = await fetchApi<{ data: { paymentId: string; checkoutUrl: string } }>(
    `/admin/payments/checkout`,
    { method: 'POST', body: JSON.stringify(input) },
  );
  return data;
}

// ─── Bundle packs (sprint 3.3 phase A1) ───────────────────────────────

export interface BundleItem {
  serviceId: string;
  quantity: number;
}

export interface AdminBundlePack {
  id: string;
  name: string;
  description: string | null;
  items: BundleItem[];
  validityDays: number | null;
  priceHellers: number;
  currency: string;
  allowedBranchIds: string[];
  sameVisitRequired: boolean;
  isActive: boolean;
  createdAt: string;
}

export async function listBundlePacks(): Promise<AdminBundlePack[]> {
  const { data } = await fetchApi<{ data: AdminBundlePack[] }>(`/admin/bundle-packs`);
  return data;
}

export async function createBundlePack(input: {
  name: string;
  description?: string | null;
  items: BundleItem[];
  validityDays?: number | null;
  priceHellers: number;
  currency?: string;
  allowedBranchIds?: string[];
  sameVisitRequired?: boolean;
  isActive?: boolean;
}): Promise<AdminBundlePack> {
  const { data } = await fetchApi<{ data: AdminBundlePack }>(`/admin/bundle-packs`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function updateBundlePack(
  id: string,
  input: Partial<Parameters<typeof createBundlePack>[0]>,
): Promise<AdminBundlePack> {
  const { data } = await fetchApi<{ data: AdminBundlePack }>(`/admin/bundle-packs/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  return data;
}

export async function deleteBundlePack(id: string): Promise<void> {
  await fetchApi(`/admin/bundle-packs/${id}`, { method: 'DELETE' });
}

export interface AdminCustomerBundlePack {
  id: string;
  bundlePackId: string;
  packName: string | null;
  itemsRemaining: BundleItem[];
  snapshotItems: BundleItem[];
  validFrom: string;
  validUntil: string | null;
  status: 'active' | 'expired' | 'used_up' | 'refunded' | 'cancelled';
  pricePaidHellers: number;
  note: string | null;
  purchasedAt: string;
}

export async function listCustomerBundlePacks(
  customerId: string,
): Promise<AdminCustomerBundlePack[]> {
  const { data } = await fetchApi<{ data: AdminCustomerBundlePack[] }>(
    `/admin/customers/${customerId}/bundle-packs`,
  );
  return data;
}

export async function allocateBundlePack(
  customerId: string,
  input: { bundlePackId: string; pricePaidHellers?: number; note?: string },
): Promise<AdminCustomerBundlePack> {
  const { data } = await fetchApi<{ data: AdminCustomerBundlePack }>(
    `/admin/customers/${customerId}/bundle-packs`,
    { method: 'POST', body: JSON.stringify(input) },
  );
  return data;
}

export async function allocateBundlePackToCorporate(
  corporateAccountId: string,
  input: { bundlePackId: string; pricePaidHellers?: number; note?: string },
): Promise<AdminCustomerBundlePack> {
  const { data } = await fetchApi<{ data: AdminCustomerBundlePack }>(
    `/admin/corporate-accounts/${corporateAccountId}/bundle-packs`,
    { method: 'POST', body: JSON.stringify(input) },
  );
  return data;
}

// ─── Time packs (sprint 3.3 phase A2) ─────────────────────────────────

export interface AdminTimePack {
  id: string;
  name: string;
  description: string | null;
  durationDays: number;
  maxBookingsPerPeriod: number | null;
  maxBookingsPerDay: number | null;
  allowedServiceIds: string[];
  allowedBranchIds: string[];
  priceHellers: number;
  currency: string;
  isActive: boolean;
  createdAt: string;
}

export async function listTimePacks(): Promise<AdminTimePack[]> {
  const { data } = await fetchApi<{ data: AdminTimePack[] }>(`/admin/time-packs`);
  return data;
}

export async function createTimePack(input: {
  name: string;
  description?: string | null;
  durationDays: number;
  maxBookingsPerPeriod?: number | null;
  maxBookingsPerDay?: number | null;
  allowedServiceIds?: string[];
  allowedBranchIds?: string[];
  priceHellers: number;
  currency?: string;
  isActive?: boolean;
}): Promise<AdminTimePack> {
  const { data } = await fetchApi<{ data: AdminTimePack }>(`/admin/time-packs`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function updateTimePack(
  id: string,
  input: Partial<Parameters<typeof createTimePack>[0]>,
): Promise<AdminTimePack> {
  const { data } = await fetchApi<{ data: AdminTimePack }>(`/admin/time-packs/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  return data;
}

export async function deleteTimePack(id: string): Promise<void> {
  await fetchApi(`/admin/time-packs/${id}`, { method: 'DELETE' });
}

export interface AdminCustomerTimePack {
  id: string;
  timePackId: string;
  packName: string | null;
  bookingsUsed: number;
  snapshotMaxBookingsPerPeriod: number | null;
  snapshotMaxBookingsPerDay: number | null;
  validFrom: string;
  validUntil: string;
  status: 'active' | 'expired' | 'used_up' | 'refunded' | 'cancelled';
  pricePaidHellers: number;
  note: string | null;
  purchasedAt: string;
}

export async function listCustomerTimePacks(customerId: string): Promise<AdminCustomerTimePack[]> {
  const { data } = await fetchApi<{ data: AdminCustomerTimePack[] }>(
    `/admin/customers/${customerId}/time-packs`,
  );
  return data;
}

export async function allocateTimePack(
  customerId: string,
  input: { timePackId: string; pricePaidHellers?: number; note?: string },
): Promise<AdminCustomerTimePack> {
  const { data } = await fetchApi<{ data: AdminCustomerTimePack }>(
    `/admin/customers/${customerId}/time-packs`,
    { method: 'POST', body: JSON.stringify(input) },
  );
  return data;
}

export async function allocateTimePackToCorporate(
  corporateAccountId: string,
  input: { timePackId: string; pricePaidHellers?: number; note?: string },
): Promise<AdminCustomerTimePack> {
  const { data } = await fetchApi<{ data: AdminCustomerTimePack }>(
    `/admin/corporate-accounts/${corporateAccountId}/time-packs`,
    { method: 'POST', body: JSON.stringify(input) },
  );
  return data;
}

// ─── Subscriptions (sprint 3.3 phase A3) ──────────────────────────────

export interface SubscriptionBenefits {
  discountPercent?: number;
  priorityAccess?: boolean;
  freeCreditsPerPeriod?: number;
  exclusiveServiceIds?: string[];
}

export interface AdminSubscriptionPlan {
  id: string;
  name: string;
  description: string | null;
  billingInterval: 'monthly' | 'quarterly' | 'yearly';
  priceHellers: number;
  currency: string;
  trialDays: number;
  benefits: SubscriptionBenefits;
  stripeProductId: string | null;
  stripePriceId: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface AdminCustomerSubscription {
  id: string;
  planId: string;
  planName: string | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  status: string;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  trialEnd: string | null;
  canceledAt: string | null;
  cancelAtPeriodEnd: boolean;
  snapshotBenefits: SubscriptionBenefits;
  snapshotBillingInterval: string;
  snapshotPriceHellers: number;
  note: string | null;
  createdAt: string;
}

export async function listSubscriptionPlans(): Promise<AdminSubscriptionPlan[]> {
  const { data } = await fetchApi<{ data: AdminSubscriptionPlan[] }>(`/admin/subscription-plans`);
  return data;
}

export async function createSubscriptionPlan(input: {
  name: string;
  description?: string | null;
  billingInterval: 'monthly' | 'quarterly' | 'yearly';
  priceHellers: number;
  currency?: string;
  trialDays?: number;
  benefits?: SubscriptionBenefits;
  isActive?: boolean;
}): Promise<AdminSubscriptionPlan> {
  const { data } = await fetchApi<{ data: AdminSubscriptionPlan }>(`/admin/subscription-plans`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function updateSubscriptionPlan(
  id: string,
  input: Partial<Parameters<typeof createSubscriptionPlan>[0]>,
): Promise<AdminSubscriptionPlan> {
  const { data } = await fetchApi<{ data: AdminSubscriptionPlan }>(
    `/admin/subscription-plans/${id}`,
    { method: 'PATCH', body: JSON.stringify(input) },
  );
  return data;
}

export async function deleteSubscriptionPlan(id: string): Promise<void> {
  await fetchApi(`/admin/subscription-plans/${id}`, { method: 'DELETE' });
}

export async function listCustomerSubscriptions(
  customerId: string,
): Promise<AdminCustomerSubscription[]> {
  const { data } = await fetchApi<{ data: AdminCustomerSubscription[] }>(
    `/admin/customers/${customerId}/subscriptions`,
  );
  return data;
}

export async function subscribeCustomer(
  customerId: string,
  input: { planId: string; successUrl: string; cancelUrl: string; note?: string },
): Promise<{ subscriptionId: string; checkoutUrl: string }> {
  const { data } = await fetchApi<{
    data: { subscriptionId: string; checkoutUrl: string };
  }>(`/admin/customers/${customerId}/subscriptions`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function cancelSubscription(
  subscriptionId: string,
  input: { atPeriodEnd?: boolean; reason?: string },
): Promise<{ subscriptionId: string; status: string; cancelAtPeriodEnd: boolean }> {
  const { data } = await fetchApi<{
    data: { subscriptionId: string; status: string; cancelAtPeriodEnd: boolean };
  }>(`/admin/subscriptions/${subscriptionId}/cancel`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function allocateCreditPackToCorporate(
  corporateAccountId: string,
  input: { creditPackId: string; pricePaidHellers?: number; note?: string },
): Promise<AdminCustomerCreditPack> {
  const { data } = await fetchApi<{ data: AdminCustomerCreditPack }>(
    `/admin/corporate-accounts/${corporateAccountId}/credit-packs`,
    { method: 'POST', body: JSON.stringify(input) },
  );
  return data;
}

// ─── Corporate accounts (sprint 3.3 B1-B3) ────────────────────────────

export interface AdminCorporateAccount {
  id: string;
  companyName: string;
  vatId: string | null;
  companyRegId: string | null;
  billingAddressLine1: string | null;
  billingAddressLine2: string | null;
  billingCity: string | null;
  billingZip: string | null;
  billingCountry: string;
  contactEmail: string | null;
  contactPhone: string | null;
  contactPersonName: string | null;
  note: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface AdminCorporateMember {
  id: string;
  corporateAccountId: string;
  customerId: string;
  role: 'member' | 'admin';
  joinedAt: string;
  removedAt: string | null;
  customer: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
    phone: string | null;
  };
}

export interface AdminCorporateSummary {
  activeMembers: number;
  creditPacks: {
    total: number;
    active: number;
    remainingCredits: number;
    totalSpentHellers: number;
  };
  bundlePacks: { total: number; active: number; remainingItems: number; totalSpentHellers: number };
  timePacks: { total: number; active: number; totalSpentHellers: number };
  totalSpentHellers: number;
}

export interface AdminCorporateUsage {
  type: 'credit' | 'bundle' | 'time';
  useId: string;
  createdAt: string;
  quantity: number;
  action: string;
  bookingId: string | null;
  customerId: string | null;
  customerName: string | null;
  serviceId: string | null;
}

export interface AdminCorporateUsageReport {
  fromDate: string | null;
  toDate: string | null;
  totalUsages: number;
  usages: AdminCorporateUsage[];
}

export async function listCorporateAccounts(): Promise<AdminCorporateAccount[]> {
  const { data } = await fetchApi<{ data: AdminCorporateAccount[] }>(`/admin/corporate-accounts`);
  return data;
}

export async function getCorporateAccount(id: string): Promise<AdminCorporateAccount> {
  const { data } = await fetchApi<{ data: AdminCorporateAccount }>(
    `/admin/corporate-accounts/${id}`,
  );
  return data;
}

export async function createCorporateAccount(input: {
  companyName: string;
  vatId?: string | null;
  companyRegId?: string | null;
  billingAddressLine1?: string | null;
  billingAddressLine2?: string | null;
  billingCity?: string | null;
  billingZip?: string | null;
  billingCountry?: string;
  contactEmail?: string | null;
  contactPhone?: string | null;
  contactPersonName?: string | null;
  note?: string | null;
  isActive?: boolean;
}): Promise<AdminCorporateAccount> {
  const { data } = await fetchApi<{ data: AdminCorporateAccount }>(`/admin/corporate-accounts`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function updateCorporateAccount(
  id: string,
  input: Partial<Parameters<typeof createCorporateAccount>[0]>,
): Promise<AdminCorporateAccount> {
  const { data } = await fetchApi<{ data: AdminCorporateAccount }>(
    `/admin/corporate-accounts/${id}`,
    { method: 'PATCH', body: JSON.stringify(input) },
  );
  return data;
}

export async function deleteCorporateAccount(id: string): Promise<void> {
  await fetchApi(`/admin/corporate-accounts/${id}`, { method: 'DELETE' });
}

export async function listCorporateMembers(id: string): Promise<AdminCorporateMember[]> {
  const { data } = await fetchApi<{ data: AdminCorporateMember[] }>(
    `/admin/corporate-accounts/${id}/members`,
  );
  return data;
}

export async function addCorporateMember(
  id: string,
  input: { customerId: string; role?: 'member' | 'admin' },
): Promise<AdminCorporateMember> {
  const { data } = await fetchApi<{ data: AdminCorporateMember }>(
    `/admin/corporate-accounts/${id}/members`,
    { method: 'POST', body: JSON.stringify(input) },
  );
  return data;
}

export async function updateCorporateMember(
  memberId: string,
  input: { role: 'member' | 'admin' },
): Promise<AdminCorporateMember> {
  const { data } = await fetchApi<{ data: AdminCorporateMember }>(
    `/admin/corporate-accounts/members/${memberId}`,
    { method: 'PATCH', body: JSON.stringify(input) },
  );
  return data;
}

export async function removeCorporateMember(memberId: string): Promise<void> {
  await fetchApi(`/admin/corporate-accounts/members/${memberId}`, { method: 'DELETE' });
}

export async function getCorporateSummary(id: string): Promise<AdminCorporateSummary> {
  const { data } = await fetchApi<{ data: AdminCorporateSummary }>(
    `/admin/corporate-accounts/${id}/summary`,
  );
  return data;
}

export async function getCorporateUsageReport(
  id: string,
  params?: { from?: string; to?: string },
): Promise<AdminCorporateUsageReport> {
  const query = new URLSearchParams();
  if (params?.from) query.set('from', params.from);
  if (params?.to) query.set('to', params.to);
  const qs = query.toString();
  const { data } = await fetchApi<{ data: AdminCorporateUsageReport }>(
    `/admin/corporate-accounts/${id}/usage-report${qs ? `?${qs}` : ''}`,
  );
  return data;
}

// ─── Google Calendar integration (sprint 3.3 fáze C) ──────────────────

export interface AdminGoogleConnection {
  id: string;
  employeeId: string;
  googleEmail: string | null;
  calendarId: string;
  isActive: boolean;
  inboundSyncEnabled: boolean;
  lastSyncedAt: string | null;
  lastInboundSyncAt: string | null;
  lastSyncError: string | null;
  consecutiveErrors: string;
  revokedAt: string | null;
  createdAt: string;
}

export interface InboundSyncResult {
  created: number;
  updated: number;
  deleted: number;
  skipped: number;
}

export async function setGoogleInboundEnabled(employeeId: string, enabled: boolean): Promise<void> {
  await fetchApi(`/admin/integrations/google/connections/${employeeId}/inbound`, {
    method: 'PATCH',
    body: JSON.stringify({ enabled }),
  });
}

export async function syncGoogleInbound(employeeId: string): Promise<InboundSyncResult> {
  const { data } = await fetchApi<{ data: InboundSyncResult }>(
    `/admin/integrations/google/connections/${employeeId}/sync-inbound`,
    { method: 'POST' },
  );
  return data;
}

export async function listGoogleConnections(): Promise<AdminGoogleConnection[]> {
  const { data } = await fetchApi<{ data: AdminGoogleConnection[] }>(
    `/admin/integrations/google/connections`,
  );
  return data;
}

export async function startGoogleConnect(employeeId: string): Promise<{ authUrl: string }> {
  const { data } = await fetchApi<{ data: { authUrl: string } }>(
    `/admin/integrations/google/connections/${employeeId}/start`,
    { method: 'POST' },
  );
  return data;
}

export async function revokeGoogleConnection(employeeId: string): Promise<void> {
  await fetchApi(`/admin/integrations/google/connections/${employeeId}`, {
    method: 'DELETE',
  });
}

// ─── Feature flags (sprint 3.3 fáze D) ────────────────────────────────

export interface AdminFeatureFlag {
  id: string;
  key: string;
  description: string | null;
  isEnabled: boolean;
  config: Record<string, unknown>;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export async function listFeatureFlags(): Promise<AdminFeatureFlag[]> {
  const { data } = await fetchApi<{ data: AdminFeatureFlag[] }>(`/admin/feature-flags`);
  return data;
}

export async function upsertFeatureFlag(input: {
  key: string;
  description?: string | null;
  isEnabled: boolean;
  config?: Record<string, unknown>;
}): Promise<AdminFeatureFlag> {
  const { data } = await fetchApi<{ data: AdminFeatureFlag }>(`/admin/feature-flags`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function toggleFeatureFlag(
  key: string,
  isEnabled: boolean,
): Promise<AdminFeatureFlag> {
  const { data } = await fetchApi<{ data: AdminFeatureFlag }>(
    `/admin/feature-flags/${encodeURIComponent(key)}`,
    { method: 'PATCH', body: JSON.stringify({ isEnabled }) },
  );
  return data;
}

export async function deleteFeatureFlag(key: string): Promise<void> {
  await fetchApi(`/admin/feature-flags/${encodeURIComponent(key)}`, { method: 'DELETE' });
}

// ─── Outgoing webhooks (sprint 3.3 fáze C5) ──────────────────────────

export const WEBHOOK_EVENT_TYPES = [
  'booking.created',
  'booking.confirmed',
  'booking.cancelled',
  'booking.rescheduled',
  'booking.completed',
  'booking.no_show',
  'customer.created',
] as const;
export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number];

export interface AdminWebhook {
  id: string;
  name: string;
  url: string;
  eventTypes: WebhookEventType[];
  isActive: boolean;
  consecutiveErrors: number;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  createdAt: string;
}

export interface AdminWebhookCreated extends Omit<
  AdminWebhook,
  'consecutiveErrors' | 'lastSuccessAt' | 'lastErrorAt' | 'lastError'
> {
  /** Secret se vraci JEDINKRAT pri create — admin ho musi zkopirovat. */
  secret: string;
}

export interface AdminWebhookDelivery {
  id: string;
  webhookId: string;
  eventType: string;
  status: 'pending' | 'sent' | 'failed';
  attempts: number;
  responseStatus: number | null;
  responseBody: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export async function listWebhooks(): Promise<AdminWebhook[]> {
  const { data } = await fetchApi<{ data: AdminWebhook[] }>(`/admin/webhooks`);
  return data;
}

export async function createWebhook(input: {
  name: string;
  url: string;
  eventTypes: WebhookEventType[];
}): Promise<AdminWebhookCreated> {
  const { data } = await fetchApi<{ data: AdminWebhookCreated }>(`/admin/webhooks`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function updateWebhook(
  id: string,
  input: {
    name?: string;
    url?: string;
    eventTypes?: WebhookEventType[];
    isActive?: boolean;
  },
): Promise<AdminWebhook> {
  const { data } = await fetchApi<{ data: AdminWebhook }>(`/admin/webhooks/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  return data;
}

export async function deleteWebhook(id: string): Promise<void> {
  await fetchApi(`/admin/webhooks/${id}`, { method: 'DELETE' });
}

export async function testWebhook(id: string): Promise<{
  ok: boolean;
  responseStatus: number | null;
  responseBody: string | null;
  error: string | null;
}> {
  const { data } = await fetchApi<{
    data: {
      ok: boolean;
      responseStatus: number | null;
      responseBody: string | null;
      error: string | null;
    };
  }>(`/admin/webhooks/${id}/test`, { method: 'POST' });
  return data;
}

export async function listWebhookDeliveries(id: string): Promise<AdminWebhookDelivery[]> {
  const { data } = await fetchApi<{ data: AdminWebhookDelivery[] }>(
    `/admin/webhooks/${id}/deliveries`,
  );
  return data;
}

// ─── API keys (external integrace) ────────────────────────────────────

export const API_KEY_SCOPES = [
  'bookings:read',
  'bookings:write',
  'customers:read',
  'customers:write',
  'services:read',
  'employees:read',
  'availability:read',
  'branches:read',
  'webhooks:read',
] as const;
export type AdminApiKeyScope = (typeof API_KEY_SCOPES)[number] | '*';

export interface AdminApiKey {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: AdminApiKeyScope[];
  lastUsedAt: string | null;
  usageCount: number;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface AdminApiKeyCreated extends AdminApiKey {
  /** PLNÝ KLÍČ — vrátí se pouze pri create, nikdy víc. */
  rawKey: string;
}

export async function listApiKeys(): Promise<AdminApiKey[]> {
  const { data } = await fetchApi<{ data: AdminApiKey[] }>(`/admin/api-keys`);
  return data;
}

export async function createApiKey(input: {
  name: string;
  scopes?: AdminApiKeyScope[];
  expiresAt?: string | null;
}): Promise<AdminApiKeyCreated> {
  const { data } = await fetchApi<{ data: AdminApiKeyCreated }>(`/admin/api-keys`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function revokeApiKey(id: string): Promise<void> {
  await fetchApi(`/admin/api-keys/${id}`, { method: 'DELETE' });
}

// ─── Notification settings ────────────────────────────────────────────

export interface NotificationSettings {
  reminderHoursBefore: number;
  primaryChannel: 'email' | 'sms';
  smsEnabled: boolean;
  /** Narozeninové přání (jen zákazníkům se souhlasem s nabídkami). */
  birthdayGreetings: boolean;
  /** Pozvánka „čas na další návštěvu" N dní po poslední návštěvě; 0 = vypnuto. */
  rebookReminderDays: number;
}

export async function getNotificationSettings(): Promise<NotificationSettings> {
  const { data } = await fetchApi<{ data: NotificationSettings }>(`/admin/settings/notifications`);
  return data;
}

export async function updateNotificationSettings(
  input: Partial<NotificationSettings>,
): Promise<NotificationSettings> {
  const { data } = await fetchApi<{ data: NotificationSettings }>(`/admin/settings/notifications`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  return data;
}

// ─── Platform billing (Pavla platí Reserved) ──────────────────────────

export interface PlatformPlan {
  id: string;
  key: string;
  name: string;
  description: string | null;
  monthlyPriceHellers: number;
  yearlyPriceHellers: number;
  currency: string;
  stripeMonthlyPriceId: string | null;
  stripeYearlyPriceId: string | null;
  trialDays: number;
  limits: Record<string, unknown>;
  features: Record<string, boolean>;
  sortOrder: number;
}

export interface BillingStatus {
  tenantId: string;
  plan: string;
  planName: string | null;
  status: string;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  hasPaymentMethod: boolean;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
}

export async function listBillingPlans(): Promise<PlatformPlan[]> {
  const { data } = await fetchApi<{ data: PlatformPlan[] }>(`/admin/billing/plans`);
  return data;
}

export async function getBillingStatus(): Promise<BillingStatus> {
  const { data } = await fetchApi<{ data: BillingStatus }>(`/admin/billing/status`);
  return data;
}

export async function createBillingCheckout(input: {
  planKey: string;
  interval: 'monthly' | 'yearly';
}): Promise<{ checkoutUrl: string; sessionId: string }> {
  const { data } = await fetchApi<{ data: { checkoutUrl: string; sessionId: string } }>(
    `/admin/billing/checkout`,
    { method: 'POST', body: JSON.stringify(input) },
  );
  return data;
}

export async function createBillingPortal(returnUrl?: string): Promise<{ portalUrl: string }> {
  const { data } = await fetchApi<{ data: { portalUrl: string } }>(`/admin/billing/portal`, {
    method: 'POST',
    body: JSON.stringify({ returnUrl }),
  });
  return data;
}

export async function cancelBillingSubscription(
  atPeriodEnd = true,
): Promise<{ canceled: true; effectiveAt: 'period_end' | 'immediate' }> {
  const { data } = await fetchApi<{
    data: { canceled: true; effectiveAt: 'period_end' | 'immediate' };
  }>(`/admin/billing/cancel`, { method: 'POST', body: JSON.stringify({ atPeriodEnd }) });
  return data;
}

export async function resumeBillingSubscription(): Promise<{ resumed: true }> {
  const { data } = await fetchApi<{ data: { resumed: true } }>(`/admin/billing/resume`, {
    method: 'POST',
  });
  return data;
}

// ─── Registrace nového tenanta ────────────────────────────────────────

export interface RegisterInput {
  tenantSlug: string;
  tenantName: string;
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  phone?: string;
  currency?: 'CZK' | 'EUR' | 'USD';
  locale?: string;
}

export interface RegisterResult {
  tenantId: string;
  userId: string;
  tokens: {
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
  };
}

export async function registerTenant(input: RegisterInput): Promise<RegisterResult> {
  const res = await fetch(`${API_BASE}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new AdminApiError(
      res.status,
      body?.error?.code ?? 'REGISTER_FAILED',
      body?.error?.message ?? 'Registrace selhala.',
    );
  }
  return res.json();
}

// ─── Onboarding ───────────────────────────────────────────────────────

export type OnboardingStep =
  | 'emailVerified'
  | 'firstServiceCreated'
  | 'workingHoursSet'
  | 'teamInvited'
  | 'paymentsConnected'
  | 'firstBookingReceived';

export interface OnboardingChecklist {
  emailVerified: boolean;
  firstServiceCreated: boolean;
  workingHoursSet: boolean;
  teamInvited: boolean;
  paymentsConnected: boolean;
  firstBookingReceived: boolean;
  completedAt: string | null;
  startedAt: string | null;
  completedCount: number;
  totalCount: number;
  progressPercent: number;
}

export async function getOnboardingChecklist(): Promise<OnboardingChecklist> {
  const { data } = await fetchApi<{ data: OnboardingChecklist }>(`/admin/onboarding/checklist`);
  return data;
}

export async function markOnboardingStep(step: OnboardingStep): Promise<OnboardingChecklist> {
  const { data } = await fetchApi<{ data: OnboardingChecklist }>(`/admin/onboarding/checklist`, {
    method: 'PATCH',
    body: JSON.stringify({ step }),
  });
  return data;
}

// ─── Custom doména (Sprint 8.0-1) ──────────────────────────────────────

export interface CustomDomainStatus {
  customDomain: string | null;
  verifiedAt: string | null;
  verificationToken: string | null;
  verificationRecord: string | null;
  dnsTarget: string;
}

export async function getCustomDomain(): Promise<CustomDomainStatus> {
  const { data } = await fetchApi<{ data: CustomDomainStatus }>(`/admin/custom-domain`);
  return data;
}

export async function setCustomDomain(domain: string): Promise<CustomDomainStatus> {
  const { data } = await fetchApi<{ data: CustomDomainStatus }>(`/admin/custom-domain`, {
    method: 'PUT',
    body: JSON.stringify({ domain }),
  });
  return data;
}

export async function verifyCustomDomain(): Promise<CustomDomainStatus> {
  const { data } = await fetchApi<{ data: CustomDomainStatus }>(`/admin/custom-domain/verify`, {
    method: 'POST',
  });
  return data;
}

export async function removeCustomDomain(): Promise<void> {
  await fetchApi<void>(`/admin/custom-domain`, { method: 'DELETE' });
}

// ─── No-show risk score (Sprint 8.0-2) ─────────────────────────────────

export type RiskLevel = 'low' | 'medium' | 'high';

export interface NoShowRisk {
  score: number;
  level: RiskLevel;
  reasons: string[];
  stats: {
    totalBookings: number;
    completedBookings: number;
    noShowCount: number;
    cancelledByCustomerCount: number;
  };
}

export async function getNoShowRisk(customerId: string): Promise<NoShowRisk> {
  const { data } = await fetchApi<{ data: NoShowRisk }>(
    `/admin/customers/${customerId}/no-show-risk`,
  );
  return data;
}

// ─── Katalog public profile (Sprint 8.0-4) ─────────────────────────────

export interface CatalogProfile {
  listedInCatalog: boolean;
  publicDescription: string | null;
  publicCity: string | null;
  publicAddress: string | null;
  publicPhotos: string[];
  publicBusinessHours: Record<string, string>;
}

export async function getCatalogProfile(): Promise<CatalogProfile> {
  const { data } = await fetchApi<{ data: CatalogProfile }>(`/admin/catalog-profile`);
  return data;
}

export async function updateCatalogProfile(
  patch: Partial<CatalogProfile>,
): Promise<CatalogProfile> {
  const { data } = await fetchApi<{ data: CatalogProfile }>(`/admin/catalog-profile`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  return data;
}

// ─── Tenant theme (Sprint 8.1) ─────────────────────────────────────────

export interface TenantTheme {
  primaryColor?: string;
  borderRadius?: 'none' | 'sm' | 'md' | 'lg' | 'xl';
  logoUrl?: string;
  fontFamily?: 'system' | 'serif' | 'sans';
  backgroundColor?: string;
  customCss?: string;
}

/** Veřejný název salonu (pro grafiku a letáky). */
export async function getPublicTenantName(slug: string): Promise<string> {
  const { data } = await fetchApi<{ data: { name: string } }>(`/public/${slug}`, undefined, false);
  return data.name;
}

export async function getTheme(): Promise<TenantTheme> {
  const { data } = await fetchApi<{ data: TenantTheme }>(`/admin/theme`);
  return data;
}

export async function updateTheme(
  patch: TenantTheme & {
    primaryColor?: string | null;
    borderRadius?: TenantTheme['borderRadius'] | null;
    logoUrl?: string | null;
    fontFamily?: TenantTheme['fontFamily'] | null;
    backgroundColor?: string | null;
    customCss?: string | null;
  },
): Promise<TenantTheme> {
  const { data } = await fetchApi<{ data: TenantTheme }>(`/admin/theme`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  return data;
}

// ─── Photo upload (Sprint 8.2-C) ───────────────────────────────────────

export interface UploadSignResult {
  uploadUrl: string;
  publicUrl: string;
  storage: 's3' | 'local';
  method?: 'PUT' | 'POST';
}

export async function signUpload(
  kind: 'logo' | 'catalog-photo' | 'service-image',
  contentType: string,
  fileSize?: number,
): Promise<UploadSignResult> {
  const { data } = await fetchApi<{ data: UploadSignResult }>(`/admin/uploads/sign`, {
    method: 'POST',
    body: JSON.stringify({ kind, contentType, fileSize }),
  });
  return data;
}

export async function uploadFile(
  file: File,
  kind: 'logo' | 'catalog-photo' | 'service-image',
): Promise<string> {
  const sign = await signUpload(kind, file.type, file.size);
  const res = await fetch(sign.uploadUrl, {
    method: sign.method ?? 'PUT',
    headers: { 'Content-Type': file.type },
    body: file,
  });
  if (!res.ok) {
    throw new Error(`Upload selhal (HTTP ${res.status}).`);
  }
  return sign.publicUrl;
}

// ─── Tenant site (Sprint 9.0) ──────────────────────────────────────────

export type SiteTemplate = 'elegant' | 'bold' | 'fresh';

export interface SiteContent {
  hero?: {
    headline?: string;
    subheadline?: string;
    coverPhotoUrl?: string;
    ctaText?: string;
  };
  about?: {
    headline?: string;
    text?: string;
    photoUrl?: string;
  };
  team?: {
    headline?: string;
    members?: Array<{ name: string; role?: string; photoUrl?: string; bio?: string }>;
  };
  gallery?: {
    headline?: string;
    photos?: string[];
  };
  testimonials?: {
    headline?: string;
    items?: Array<{ author: string; text: string }>;
  };
  faq?: {
    headline?: string;
    items?: Array<{ q: string; a: string }>;
  };
  contact?: {
    headline?: string;
    showAddress?: boolean;
    showHours?: boolean;
    showPhone?: boolean;
    phone?: string;
    email?: string;
    mapEmbedUrl?: string;
  };
  enabledSections?: string[];
}

export interface SiteSettings {
  template: SiteTemplate | null;
  enabled: boolean;
  content: SiteContent;
}

export async function getSiteSettings(): Promise<SiteSettings> {
  const { data } = await fetchApi<{ data: SiteSettings }>(`/admin/site`);
  return data;
}

export async function updateSiteSettings(
  patch: Partial<SiteSettings> & { template?: SiteTemplate | null },
): Promise<SiteSettings> {
  const { data } = await fetchApi<{ data: SiteSettings }>(`/admin/site`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  return data;
}

// ─── Kiosk self-check-in (access control) ────────────────────────────
export type AccessValidateResult =
  | {
      granted: true;
      grantId: string;
      kind: string;
      customerName: string | null;
      usesRemaining: number | null;
    }
  | { granted: false; reason: string };

export async function validateAccessCode(code: string): Promise<AccessValidateResult> {
  const { data } = await fetchApi<{ data: AccessValidateResult }>(`/admin/access/validate`, {
    method: 'POST',
    body: JSON.stringify({ code }),
  });
  return data;
}

// ─── Restaurace: rezervace stolů (sprint 10.23) ──────────────────────

export interface TableOverviewItem {
  id: string;
  name: string;
  branchId: string | null;
  seats: number;
  x: number | null;
  y: number | null;
  shape: string | null;
  status: 'free' | 'occupied';
  reservationId: string | null;
  freeAt: string | null;
}

export interface AdminTable {
  id: string;
  name: string;
  branchId: string;
  type: string;
  isActive: boolean;
  metadata: { seats?: number; x?: number; y?: number; shape?: string };
}

/** Stoly = resources typu 'table'. */
export async function listTables(): Promise<AdminTable[]> {
  const { data } = await fetchApi<{ data: AdminTable[] }>(`/admin/resources`);
  return data.filter((r) => r.type === 'table');
}

export async function createTable(input: {
  branchId: string;
  name: string;
  seats: number;
  x?: number;
  y?: number;
  shape?: 'round' | 'square' | 'rect';
}): Promise<AdminTable> {
  const { data } = await fetchApi<{ data: AdminTable }>(`/admin/resources`, {
    method: 'POST',
    body: JSON.stringify({
      branchId: input.branchId,
      name: input.name,
      type: 'table',
      metadata: { seats: input.seats, x: input.x, y: input.y, shape: input.shape },
    }),
  });
  return data;
}

export async function updateTable(
  id: string,
  patch: { name?: string; isActive?: boolean; metadata?: AdminTable['metadata'] },
): Promise<AdminTable> {
  const { data } = await fetchApi<{ data: AdminTable }>(`/admin/resources/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  return data;
}

/** Uloží pozici stolu na půdorysu (merge do metadata). */
export async function updateTablePosition(id: string, x: number, y: number): Promise<AdminTable> {
  return updateTable(id, { metadata: { x, y } });
}

export async function deleteTable(id: string): Promise<void> {
  await fetchApi(`/admin/resources/${id}`, { method: 'DELETE' });
}

export interface TableReservation {
  id: string;
  branchId: string | null;
  resourceId: string | null;
  servicePeriodId: string | null;
  customerName: string;
  customerPhone: string | null;
  startsAt: string;
  endsAt: string;
  partySize: number;
  seatingPref: string | null;
  occasion: string | null;
  depositHellers: number;
  currency: string;
  status: string;
  note: string | null;
}

/** Půdorysný přehled stolů k danému okamžiku (default teď). */
export async function getTableOverview(opts?: {
  at?: string;
  branchId?: string;
}): Promise<TableOverviewItem[]> {
  const params = new URLSearchParams();
  if (opts?.at) params.append('at', opts.at);
  if (opts?.branchId) params.append('branchId', opts.branchId);
  const { data } = await fetchApi<{ data: TableOverviewItem[] }>(
    `/admin/table-reservations/overview?${params.toString()}`,
  );
  return data;
}

export async function listTableReservations(status?: string): Promise<TableReservation[]> {
  const params = new URLSearchParams();
  if (status) params.append('status', status);
  const { data } = await fetchApi<{ data: TableReservation[] }>(
    `/admin/table-reservations?${params.toString()}`,
  );
  return data;
}

export async function createTableReservation(input: {
  resourceId?: string;
  branchId?: string;
  servicePeriodId?: string;
  customerName: string;
  customerPhone?: string;
  startsAt: string;
  partySize: number;
  turnMinutes?: number;
  seatingPref?: string;
  occasion?: string;
  note?: string;
}): Promise<TableReservation & { tables: string[] }> {
  const { data } = await fetchApi<{ data: TableReservation & { tables: string[] } }>(
    `/admin/table-reservations`,
    { method: 'POST', body: JSON.stringify(input) },
  );
  return data;
}

export async function walkInTableReservation(input: {
  partySize: number;
  resourceId?: string;
  branchId?: string;
  servicePeriodId?: string;
  customerName?: string;
  seatingPref?: string;
}): Promise<TableReservation & { tables: string[] }> {
  const { data } = await fetchApi<{ data: TableReservation & { tables: string[] } }>(
    `/admin/table-reservations/walk-in`,
    { method: 'POST', body: JSON.stringify(input) },
  );
  return data;
}

/** Změna stavu rezervace: seat | complete | no-show | cancel. */
export async function setTableReservationStatus(
  id: string,
  action: 'seat' | 'complete' | 'no-show' | 'cancel',
): Promise<TableReservation> {
  const { data } = await fetchApi<{ data: TableReservation }>(
    `/admin/table-reservations/${id}/${action}`,
    { method: 'POST' },
  );
  return data;
}

// ─── Skupinové lekce (UI 1) ───────────────────────────────────────────

export type ClassSessionListStatus = 'open' | 'full' | 'cancelled' | 'completed' | 'all';

export interface AdminClassSession {
  id: string;
  branchId: string;
  serviceId: string;
  employeeId: string | null;
  resourceId: string | null;
  startsAt: string;
  endsAt: string;
  capacity: number;
  bookedCount: number;
  status: string;
  recurrenceId: string | null;
  courseId: string | null;
  spotCount: number;
  minAge: number | null;
  maxAge: number | null;
  prerequisiteServiceId: string | null;
  cancelledAt: string | null;
  createdAt: string;
}

/**
 * Účastník, který má v novém čase lekce jinou nezrušenou rezervaci.
 * Posun lekce to neblokuje — provozovatel to má jen vidět.
 */
export interface ParticipantConflict {
  bookingId: string;
  customerName: string;
  conflictingBookingId: string;
  conflictStartsAt: string;
}

export interface AdminClassParticipant {
  bookingId: string;
  customerName: string;
  customerEmail: string;
  status: string;
}

export interface AdminClassAttendance {
  total: number;
  present: number;
  noShow: number;
  pending: number;
}

export interface AdminWaitlistEntry {
  id: string;
  sessionId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string | null;
  position: number;
  status: string;
  createdAt: string;
}

export interface AdminClassSpots {
  spotCount: number;
  taken: string[];
  free: string[];
}

export interface AdminClassRecurrence {
  id: string;
  serviceId: string;
  employeeId: string | null;
  resourceId: string | null;
  branchId: string | null;
  capacity: number | null;
  daysOfWeek: number[];
  time: string;
  startDate: string;
  endDate: string;
  status: string;
  createdAt: string;
  sessionCount: number;
  openCount: number;
  cancelledCount: number;
  firstSessionAt: string | null;
  lastSessionAt: string | null;
}

export interface ClassSessionInput {
  serviceId: string;
  employeeId?: string | null;
  resourceId?: string | null;
  branchId?: string;
  startsAt: string;
  capacity?: number;
  spotCount?: number;
  minAge?: number | null;
  maxAge?: number | null;
  prerequisiteServiceId?: string | null;
}

/** Editace lekce — posílá se jen to, co se mění (PATCH). */
export type ClassSessionPatch = Partial<{
  startsAt: string;
  employeeId: string | null;
  resourceId: string | null;
  capacity: number;
  minAge: number | null;
  maxAge: number | null;
  prerequisiteServiceId: string | null;
}>;

export interface ClassJoinInput {
  customerName: string;
  customerEmail: string;
  customerPhone?: string | null;
  customerNote?: string | null;
  spotLabel?: string | null;
  useMakeupCredit?: boolean;
}

export async function listClassSessions(opts?: {
  serviceId?: string;
  from?: string;
  to?: string;
  status?: ClassSessionListStatus;
  recurrenceId?: string;
}): Promise<AdminClassSession[]> {
  const params = new URLSearchParams();
  if (opts?.serviceId) params.append('serviceId', opts.serviceId);
  if (opts?.from) params.append('from', opts.from);
  if (opts?.to) params.append('to', opts.to);
  if (opts?.status) params.append('status', opts.status);
  if (opts?.recurrenceId) params.append('recurrenceId', opts.recurrenceId);
  const qs = params.toString();
  const { data } = await fetchApi<{ data: AdminClassSession[] }>(
    `/admin/class-sessions${qs ? `?${qs}` : ''}`,
  );
  return data;
}

export async function getClassSession(id: string): Promise<AdminClassSession> {
  const { data } = await fetchApi<{ data: AdminClassSession }>(`/admin/class-sessions/${id}`);
  return data;
}

export async function createClassSession(input: ClassSessionInput): Promise<AdminClassSession> {
  const { data } = await fetchApi<{ data: AdminClassSession }>(`/admin/class-sessions`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function updateClassSession(
  id: string,
  patch: ClassSessionPatch,
): Promise<AdminClassSession & { participantConflicts: ParticipantConflict[] }> {
  const { data } = await fetchApi<{
    data: AdminClassSession & { participantConflicts?: ParticipantConflict[] };
  }>(`/admin/class-sessions/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  return { ...data, participantConflicts: data.participantConflicts ?? [] };
}

export async function cancelClassSession(id: string): Promise<AdminClassSession> {
  const { data } = await fetchApi<{ data: AdminClassSession }>(
    `/admin/class-sessions/${id}/cancel`,
    { method: 'POST' },
  );
  return data;
}

export async function listClassParticipants(id: string): Promise<AdminClassParticipant[]> {
  const { data } = await fetchApi<{ data: AdminClassParticipant[] }>(
    `/admin/class-sessions/${id}/participants`,
  );
  return data;
}

export async function getClassAttendance(id: string): Promise<AdminClassAttendance> {
  const { data } = await fetchApi<{ data: AdminClassAttendance }>(
    `/admin/class-sessions/${id}/attendance`,
  );
  return data;
}

export async function markClassAttendance(
  sessionId: string,
  bookingId: string,
  attended: boolean,
): Promise<void> {
  await fetchApi(`/admin/class-sessions/${sessionId}/participants/${bookingId}/attendance`, {
    method: 'POST',
    body: JSON.stringify({ attended }),
  });
}

export async function joinClassSession(
  sessionId: string,
  input: ClassJoinInput,
): Promise<{ id: string; referenceCode: string }> {
  const { data } = await fetchApi<{ data: { id: string; referenceCode: string } }>(
    `/admin/class-sessions/${sessionId}/join`,
    { method: 'POST', body: JSON.stringify(input) },
  );
  return data;
}

export async function leaveClassSession(sessionId: string, bookingId: string): Promise<void> {
  await fetchApi(`/admin/class-sessions/${sessionId}/participants/${bookingId}/leave`, {
    method: 'POST',
  });
}

export async function getClassSpots(id: string): Promise<AdminClassSpots> {
  const { data } = await fetchApi<{ data: AdminClassSpots }>(`/admin/class-sessions/${id}/spots`);
  return data;
}

export async function listClassWaitlist(id: string): Promise<AdminWaitlistEntry[]> {
  const { data } = await fetchApi<{ data: AdminWaitlistEntry[] }>(
    `/admin/class-sessions/${id}/waitlist`,
  );
  return data;
}

export async function addToClassWaitlist(
  id: string,
  input: ClassJoinInput,
): Promise<AdminWaitlistEntry> {
  const { data } = await fetchApi<{ data: AdminWaitlistEntry }>(
    `/admin/class-sessions/${id}/waitlist`,
    { method: 'POST', body: JSON.stringify(input) },
  );
  return data;
}

export async function removeFromClassWaitlist(
  sessionId: string,
  waitlistId: string,
): Promise<void> {
  await fetchApi(`/admin/class-sessions/${sessionId}/waitlist/${waitlistId}/leave`, {
    method: 'POST',
  });
}

export async function listClassRecurrences(
  status?: 'active' | 'cancelled' | 'all',
): Promise<AdminClassRecurrence[]> {
  const qs = status ? `?status=${status}` : '';
  const { data } = await fetchApi<{ data: AdminClassRecurrence[] }>(
    `/admin/class-sessions/recurrences${qs}`,
  );
  return data;
}

export async function createClassRecurrence(input: {
  serviceId: string;
  employeeId?: string | null;
  resourceId?: string | null;
  branchId?: string | null;
  capacity?: number;
  daysOfWeek: number[];
  time: string;
  startDate: string;
  endDate: string;
}): Promise<{
  recurrenceId: string;
  requested: number;
  created: number;
  skipped: Array<{ startsAt: string; reason: string }>;
}> {
  const { data } = await fetchApi<{
    data: {
      recurrenceId: string;
      requested: number;
      created: number;
      skipped: Array<{ startsAt: string; reason: string }>;
    };
  }>(`/admin/class-sessions/recurrences`, { method: 'POST', body: JSON.stringify(input) });
  return data;
}

export async function cancelClassRecurrence(id: string): Promise<{ cancelledSessions: number }> {
  const { data } = await fetchApi<{ data: { cancelledSessions: number } }>(
    `/admin/class-sessions/recurrences/${id}/cancel`,
    { method: 'POST' },
  );
  return data;
}

// ─── Zdroje / přístroje (EMS) ─────────────────────────────────────────

export interface AdminResource {
  id: string;
  name: string;
  branchId: string;
  type: string;
  isActive: boolean;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export async function listResources(): Promise<AdminResource[]> {
  const { data } = await fetchApi<{ data: AdminResource[] }>(`/admin/resources`);
  return data;
}

export async function createResource(input: {
  branchId: string;
  name: string;
  type: string;
}): Promise<AdminResource> {
  const { data } = await fetchApi<{ data: AdminResource }>(`/admin/resources`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function updateResource(
  id: string,
  patch: { branchId?: string; name?: string; type?: string; isActive?: boolean },
): Promise<AdminResource> {
  const { data } = await fetchApi<{ data: AdminResource }>(`/admin/resources/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  return data;
}

export async function deleteResource(id: string): Promise<void> {
  await fetchApi(`/admin/resources/${id}`, { method: 'DELETE' });
}

// ─── Náhrady (make-up credits) ────────────────────────────────────────

export interface AdminMakeupCredit {
  id: string;
  customerId: string | null;
  customerName: string;
  customerEmail: string;
  reason: string;
  originBookingId: string | null;
  status: string;
  validUntil: string | null;
  usedBookingId: string | null;
  usedAt: string | null;
  createdAt: string;
}

export async function listMakeupCredits(): Promise<AdminMakeupCredit[]> {
  const { data } = await fetchApi<{ data: AdminMakeupCredit[] }>(`/admin/makeup-credits`);
  return data;
}

export async function issueMakeupCredit(input: {
  customerEmail: string;
  customerName: string;
  reason?: 'studio_cancelled' | 'client_cancelled' | 'admin_granted';
  validDays?: number;
}): Promise<AdminMakeupCredit> {
  const { data } = await fetchApi<{ data: AdminMakeupCredit }>(`/admin/makeup-credits`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

// ─── Vydané permanentky napříč typy (UI 2) ────────────────────────────

export type PassType = 'credit' | 'bundle' | 'time';

export type PassEffectiveStatus =
  | 'active'
  | 'expired'
  | 'used_up'
  | 'suspended'
  | 'cancelled'
  | 'refunded'
  | 'rolled_over';

export interface AdminPass {
  id: string;
  type: PassType;
  customerId: string | null;
  customerFirstName: string | null;
  customerLastName: string | null;
  customerEmail: string | null;
  corporateAccountId: string | null;
  packId: string | null;
  packName: string | null;
  balanceRemaining: number | null;
  balanceTotal: number | null;
  balanceLabel: string;
  validFrom: string;
  validUntil: string | null;
  /** Stav uložený ve sloupci — může lhát (propadlá permanentka bývá 'active'). */
  storedStatus: string;
  /** Stav spočítaný z dat — tohle se ukazuje provozovateli. */
  effectiveStatus: PassEffectiveStatus;
  pricePaidHellers: number;
  purchasedAt: string;
  soldBy: string | null;
  soldByName: string | null;
  note: string | null;
}

export interface AdminPassDetail extends AdminPass {
  snapshot: Record<string, unknown> | null;
}

export interface AdminPassList {
  items: AdminPass[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

export async function listPasses(opts?: {
  type?: PassType;
  status?: PassEffectiveStatus;
  customerId?: string;
  packId?: string;
  search?: string;
  expiringWithinDays?: number;
  limit?: number;
  offset?: number;
}): Promise<AdminPassList> {
  const params = new URLSearchParams();
  if (opts?.type) params.append('type', opts.type);
  if (opts?.status) params.append('status', opts.status);
  if (opts?.customerId) params.append('customerId', opts.customerId);
  if (opts?.packId) params.append('packId', opts.packId);
  if (opts?.search) params.append('search', opts.search);
  if (opts?.expiringWithinDays)
    params.append('expiringWithinDays', String(opts.expiringWithinDays));
  if (opts?.limit) params.append('limit', String(opts.limit));
  if (opts?.offset) params.append('offset', String(opts.offset));
  const qs = params.toString();
  const { data } = await fetchApi<{ data: AdminPassList }>(`/admin/passes${qs ? `?${qs}` : ''}`);
  return data;
}

export async function getPass(type: PassType, id: string): Promise<AdminPassDetail> {
  const { data } = await fetchApi<{ data: AdminPassDetail }>(`/admin/passes/${type}/${id}`);
  return data;
}

export async function suspendPass(type: PassType, id: string, note: string): Promise<void> {
  await fetchApi(`/admin/passes/${type}/${id}/suspend`, {
    method: 'POST',
    body: JSON.stringify({ note }),
  });
}

export async function resumePass(type: PassType, id: string, note: string): Promise<void> {
  await fetchApi(`/admin/passes/${type}/${id}/resume`, {
    method: 'POST',
    body: JSON.stringify({ note }),
  });
}

// ─── Dobití / prodloužení a historie pro všechny tři typy ─────────────

/** Kreditová permanentka: ±kredity a/nebo prodloužení platnosti. */
export async function adjustCreditPass(
  allocationId: string,
  patch: { creditsDelta?: number; extendDays?: number; note: string },
): Promise<void> {
  await fetchApi(`/admin/credit-packs/allocation/${allocationId}/adjust`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

/** Bundle: ±kusy konkrétní služby a/nebo prodloužení platnosti. */
export async function adjustBundlePass(
  allocationId: string,
  patch: { serviceId?: string; quantityDelta?: number; extendDays?: number; note: string },
): Promise<void> {
  await fetchApi(`/admin/bundle-packs/allocation/${allocationId}/adjust`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

/** Časový balíček: ±použití a/nebo prodloužení platnosti. */
export async function adjustTimePass(
  allocationId: string,
  patch: { bookingsUsedDelta?: number; extendDays?: number; note: string },
): Promise<void> {
  await fetchApi(`/admin/time-packs/allocation/${allocationId}/adjust`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export interface AdminBundleItemUse {
  id: string;
  bookingId: string | null;
  serviceId: string | null;
  quantityDeducted: number;
  action: 'consumed' | 'refunded' | 'admin_adjustment' | 'cancelled';
  note: string | null;
  createdAt: string;
}

export interface AdminTimePackUse {
  id: string;
  bookingId: string | null;
  serviceId: string | null;
  usageDate: string;
  action: 'consumed' | 'refunded' | 'admin_adjustment';
  note: string | null;
  createdAt: string;
}

export async function listBundleItemUses(allocationId: string): Promise<AdminBundleItemUse[]> {
  const { data } = await fetchApi<{ data: AdminBundleItemUse[] }>(
    `/admin/bundle-packs/allocation/${allocationId}/uses`,
  );
  return data;
}

export async function listTimePackUses(allocationId: string): Promise<AdminTimePackUse[]> {
  const { data } = await fetchApi<{ data: AdminTimePackUse[] }>(
    `/admin/time-packs/allocation/${allocationId}/uses`,
  );
  return data;
}

/** Sjednocený řádek historie čerpání — tři tabulky, jeden tvar pro UI. */
export interface PassUseRow {
  id: string;
  bookingId: string | null;
  action: string;
  /** Kolik se strhlo (kladné) nebo vrátilo (záporné). U časových vždy ±1. */
  amount: number;
  note: string | null;
  createdAt: string;
}

export async function listPassUses(type: PassType, allocationId: string): Promise<PassUseRow[]> {
  if (type === 'credit') {
    const rows = await listCreditUses(allocationId);
    return rows.map((r) => ({
      id: r.id,
      bookingId: r.bookingId,
      action: r.action,
      amount: r.creditsDeducted,
      note: r.note,
      createdAt: r.createdAt,
    }));
  }
  if (type === 'bundle') {
    const rows = await listBundleItemUses(allocationId);
    return rows.map((r) => ({
      id: r.id,
      bookingId: r.bookingId,
      action: r.action,
      amount: r.quantityDeducted,
      note: r.note,
      createdAt: r.createdAt,
    }));
  }
  const rows = await listTimePackUses(allocationId);
  return rows.map((r) => ({
    id: r.id,
    bookingId: r.bookingId,
    action: r.action,
    amount: r.action === 'refunded' ? -1 : r.action === 'consumed' ? 1 : 0,
    note: r.note,
    createdAt: r.createdAt,
  }));
}

// ─── Ověření e-mailu administrátora ──────────────────────────────────────

export interface EmailVerificationStatus {
  verified: boolean;
  email: string;
  /** ISO datum, kdy nejdřív půjde poslat znovu. null = hned. */
  canResendAt: string | null;
}

export async function getEmailVerificationStatus(): Promise<EmailVerificationStatus> {
  const { data } = await fetchApi<{ data: EmailVerificationStatus }>(`/auth/verify-email/status`);
  return data;
}

export async function resendVerificationEmail(): Promise<{ sent: boolean; email: string }> {
  const { data } = await fetchApi<{ data: { sent: boolean; email: string } }>(
    `/auth/verify-email/resend`,
    { method: 'POST' },
  );
  return data;
}

/**
 * Potvrzení adresy z odkazu v e-mailu. Volá se BEZ přihlášení — uživatel klikne
 * z pošty a token je jediná autorizace (proto `withAuth = false`).
 */
export async function confirmEmailVerification(
  token: string,
): Promise<{ email: string; alreadyVerified: boolean }> {
  const { data } = await fetchApi<{ data: { email: string; alreadyVerified: boolean } }>(
    `/auth/verify-email?token=${encodeURIComponent(token)}`,
    undefined,
    false,
  );
  return data;
}

// ─── Uložené karty zákazníka (P4 — strh storno / no-show poplatku) ─────

export interface SavedCard {
  id: string;
  brand: string | null;
  last4: string | null;
  expMonth: number | null;
  expYear: number | null;
  createdAt: string;
}

export async function listCustomerCards(customerId: string): Promise<SavedCard[]> {
  const { data } = await fetchApi<{ data: SavedCard[] }>(`/admin/customers/${customerId}/cards`);
  return data;
}

/** Odkaz na stránku Stripe, kde si zákazník uloží kartu (volitelně ho pošle e-mailem). */
export async function requestCustomerCard(
  customerId: string,
  sendEmail: boolean,
): Promise<{ setupUrl: string; emailed: boolean }> {
  const { data } = await fetchApi<{ data: { setupUrl: string; emailed: boolean } }>(
    `/admin/customers/${customerId}/cards/setup`,
    { method: 'POST', body: JSON.stringify({ sendEmail }) },
  );
  return data;
}

export async function removeCustomerCard(customerId: string, cardId: string): Promise<void> {
  await fetchApi(`/admin/customers/${customerId}/cards/${cardId}`, { method: 'DELETE' });
}

// ─── Další kalendáře zaměstnanců (Outlook, CalDAV) ────────────────────

export type CalendarProvider = 'outlook' | 'caldav';

export interface AdminCalendarConnection {
  id: string;
  employeeId: string;
  provider: CalendarProvider;
  accountEmail: string | null;
  calendarName: string | null;
  isActive: boolean;
  inboundSyncEnabled: boolean;
  outboundEnabled: boolean;
  lastInboundSyncAt: string | null;
  lastSyncError: string | null;
  consecutiveErrors: number;
  subscriptionExpiresAt: string | null;
  createdAt: string;
}

export async function listCalendarConnections(): Promise<AdminCalendarConnection[]> {
  const { data } = await fetchApi<{ data: AdminCalendarConnection[] }>(
    '/admin/integrations/calendars',
  );
  return data;
}

export async function startOutlookConnect(employeeId: string): Promise<{ authUrl: string }> {
  const { data } = await fetchApi<{ data: { authUrl: string } }>(
    `/admin/integrations/calendars/outlook/${employeeId}/start`,
    { method: 'POST' },
  );
  return data;
}

export async function connectCaldav(input: {
  employeeId: string;
  serverUrl: string;
  username: string;
  password: string;
  calendarUrl?: string;
}): Promise<{ id: string; calendarName: string; calendars: Array<{ url: string; name: string }> }> {
  const { data } = await fetchApi<{
    data: { id: string; calendarName: string; calendars: Array<{ url: string; name: string }> };
  }>('/admin/integrations/calendars/caldav', { method: 'POST', body: JSON.stringify(input) });
  return data;
}

export async function updateCalendarConnection(
  id: string,
  patch: { inboundSyncEnabled?: boolean; outboundEnabled?: boolean; isActive?: boolean },
): Promise<void> {
  await fetchApi(`/admin/integrations/calendars/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function syncCalendarConnection(
  id: string,
): Promise<{ created: number; updated: number; deleted: number; skipped: number }> {
  const { data } = await fetchApi<{
    data: { created: number; updated: number; deleted: number; skipped: number };
  }>(`/admin/integrations/calendars/${id}/sync`, { method: 'POST' });
  return data;
}

export async function revokeCalendarConnection(id: string): Promise<void> {
  await fetchApi(`/admin/integrations/calendars/${id}`, { method: 'DELETE' });
}

// ─── Věrnostní program (bod 19 plánu BARBER) ──────────────────────────

export interface SharedLocation {
  id: string;
  code: string;
  name: string;
  address: string | null;
  isHost: boolean;
  inviteCode: string | null;
  members: Array<{ tenantId: string; name: string; slug: string; joinedAt: string }>;
}

const sl = <T>(path: string, init?: RequestInit) =>
  fetchApi<{ data: T }>(`/admin/shared-location${path}`, init).then((r) => r.data);

export const sharedLocationApi = {
  get: () => sl<SharedLocation | null>(''),
  create: (b: { name: string; address: string | null }) =>
    sl<SharedLocation>('', { method: 'POST', body: JSON.stringify(b) }),
  join: (inviteCode: string) =>
    sl<SharedLocation>('/join', { method: 'POST', body: JSON.stringify({ inviteCode }) }),
  leave: () => sl<unknown>('/leave', { method: 'POST' }),
  remove: (tenantId: string) => sl<unknown>(`/members/${tenantId}`, { method: 'DELETE' }),
};

export interface RolePermissionSet {
  seeAllCalendars: boolean;
  seeClientContacts: boolean;
  manageBookings: boolean;
  usePos: boolean;
}
export interface RolePermissions {
  employee: RolePermissionSet;
  receptionist: RolePermissionSet;
}

export async function getRolePermissions(): Promise<RolePermissions> {
  const { data } = await fetchApi<{ data: RolePermissions }>('/admin/settings/permissions');
  return data;
}

export async function updateRolePermissions(input: RolePermissions): Promise<RolePermissions> {
  const { data } = await fetchApi<{ data: RolePermissions }>('/admin/settings/permissions', {
    method: 'PUT',
    body: JSON.stringify(input),
  });
  return data;
}

export interface StampCardSettings {
  enabled: boolean;
  stampsRequired: number;
  rewardPercent: number;
  serviceIds: string[];
}

export interface LoyaltySettings {
  enabled: boolean;
  pointsPerCompletedBooking: number;
  stampCard: StampCardSettings | null;
}

export interface LoyaltyTier {
  id: string;
  name: string;
  minPoints: number;
  perk: string | null;
  sortOrder: number;
}

export type LoyaltyRewardKind = 'discount_percent' | 'discount_amount' | 'free_item' | 'custom';

export interface LoyaltyReward {
  id: string;
  name: string;
  description: string | null;
  pointsCost: number;
  kind: LoyaltyRewardKind;
  value: number;
  isActive: boolean;
}

export interface LoyaltyTransaction {
  id: string;
  points: number;
  type: string;
  note: string | null;
  createdAt: string;
}

export async function getLoyaltySettings(): Promise<LoyaltySettings> {
  const { data } = await fetchApi<{ data: LoyaltySettings }>('/admin/settings/loyalty');
  return data;
}

export async function updateLoyaltySettings(
  patch: Partial<LoyaltySettings>,
): Promise<LoyaltySettings> {
  const { data } = await fetchApi<{ data: LoyaltySettings }>('/admin/settings/loyalty', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  return data;
}

export async function listLoyaltyTiers(): Promise<LoyaltyTier[]> {
  const { data } = await fetchApi<{ data: LoyaltyTier[] }>('/admin/loyalty/tiers');
  return data;
}

export async function createLoyaltyTier(input: {
  name: string;
  minPoints: number;
  perk?: string | null;
}): Promise<LoyaltyTier> {
  const { data } = await fetchApi<{ data: LoyaltyTier }>('/admin/loyalty/tiers', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function listLoyaltyRewards(activeOnly = false): Promise<LoyaltyReward[]> {
  const { data } = await fetchApi<{ data: LoyaltyReward[] }>(
    `/admin/loyalty/rewards${activeOnly ? '?activeOnly=true' : ''}`,
  );
  return data;
}

export async function createLoyaltyReward(input: {
  name: string;
  description?: string | null;
  pointsCost: number;
  kind: LoyaltyRewardKind;
  value?: number;
}): Promise<LoyaltyReward> {
  const { data } = await fetchApi<{ data: LoyaltyReward }>('/admin/loyalty/rewards', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function getCustomerLoyalty(customerId: string): Promise<{
  balance: number;
  transactions: LoyaltyTransaction[];
  stampCard: { stamps: number; required: number; rewardsIssued: number } | null;
}> {
  const { data } = await fetchApi<{
    data: {
      balance: number;
      transactions: LoyaltyTransaction[];
      stampCard: { stamps: number; required: number; rewardsIssued: number } | null;
    };
  }>(`/admin/customers/${customerId}/loyalty`);
  return data;
}

export async function getCustomerLoyaltyTier(customerId: string): Promise<{
  lifetimeEarned: number;
  balance: number;
  currentTier: LoyaltyTier | null;
  nextTier: LoyaltyTier | null;
  pointsToNext: number | null;
}> {
  const { data } = await fetchApi<{
    data: {
      lifetimeEarned: number;
      balance: number;
      currentTier: LoyaltyTier | null;
      nextTier: LoyaltyTier | null;
      pointsToNext: number | null;
    };
  }>(`/admin/customers/${customerId}/loyalty/tier`);
  return data;
}

export async function adjustCustomerPoints(
  customerId: string,
  points: number,
  note: string,
): Promise<{ balance: number }> {
  const { data } = await fetchApi<{ data: { balance: number } }>(
    `/admin/customers/${customerId}/loyalty/adjust`,
    { method: 'POST', body: JSON.stringify({ points, note }) },
  );
  return data;
}

export async function redeemCustomerReward(
  customerId: string,
  rewardId: string,
): Promise<{ redemption: { code: string }; balanceAfter: number }> {
  const { data } = await fetchApi<{
    data: { redemption: { code: string }; balanceAfter: number };
  }>(`/admin/customers/${customerId}/loyalty/redeem-reward`, {
    method: 'POST',
    body: JSON.stringify({ rewardId }),
  });
  return data;
}

// ─── Recenze ───────────────────────────────────────────────────────────

export interface AdminReview {
  id: string;
  bookingId: string;
  serviceId: string | null;
  employeeId: string | null;
  rating: number;
  comment: string | null;
  status: 'published' | 'pending' | 'hidden' | string;
  createdAt: string;
}

export async function listReviews(): Promise<AdminReview[]> {
  const { data } = await fetchApi<{ data: AdminReview[] }>('/admin/reviews');
  return data;
}

export async function setReviewStatus(
  id: string,
  status: 'published' | 'hidden',
): Promise<AdminReview> {
  const { data } = await fetchApi<{ data: AdminReview }>(`/admin/reviews/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
  return data;
}

// ─── Dárkové poukazy ───────────────────────────────────────────────────

export interface AdminVoucher {
  id: string;
  code: string;
  initialValueHellers: number;
  remainingValueHellers: number;
  currency: string;
  status: string;
  recipientName: string | null;
  recipientEmail: string | null;
  validUntil: string | null;
  note: string | null;
  createdAt: string;
}

export async function listVouchers(): Promise<AdminVoucher[]> {
  const { data } = await fetchApi<{ data: AdminVoucher[] }>('/admin/vouchers');
  return data;
}

export async function issueVoucher(input: {
  valueHellers: number;
  validUntilIso?: string | null;
  recipientName?: string | null;
  recipientEmail?: string | null;
  note?: string | null;
}): Promise<AdminVoucher> {
  const { data } = await fetchApi<{ data: AdminVoucher }>('/admin/vouchers', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function redeemVoucher(input: {
  code: string;
  amountHellers: number;
  note?: string | null;
}): Promise<{ remainingValueHellers: number; status: string }> {
  const { data } = await fetchApi<{ data: { remainingValueHellers: number; status: string } }>(
    '/admin/vouchers/redeem',
    { method: 'POST', body: JSON.stringify(input) },
  );
  return data;
}

export async function cancelVoucher(id: string): Promise<void> {
  await fetchApi(`/admin/vouchers/${id}/cancel`, { method: 'POST' });
}

// ─── Pokladna ──────────────────────────────────────────────────────────

export type PosPaymentMethod = 'cash' | 'card_manual' | 'voucher' | 'qr_bank';

export interface PosProduct {
  id: string;
  name: string;
  sku: string | null;
  priceHellers: number;
  vatRate: number;
  tracksStock: boolean;
  stock: number;
  isActive: boolean;
  minStock?: number | null;
  costHellers?: number | null;
  supplierId?: string | null;
}

// ─── Sklad (Booksy mezera 11) ─────────────────────────────────────────

export interface Supplier {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  note: string | null;
}
export interface StockMovement {
  id: string;
  productId: string;
  productName: string;
  kind: 'receipt' | 'stocktake' | 'usage' | 'sale' | 'writeoff';
  quantity: number;
  stockAfter: number;
  bookingId: string | null;
  note: string | null;
  createdAt: string;
}
export interface LowStockRow {
  id: string;
  name: string;
  stock: number;
  minStock: number;
  supplierName: string | null;
  supplierEmail: string | null;
}

const inv = <T>(path: string, init?: RequestInit) =>
  fetchApi<{ data: T }>(`/admin/inventory${path}`, init).then((r) => r.data);
const post = (body: unknown, method = 'POST'): RequestInit => ({
  method,
  body: JSON.stringify(body),
});

export const inventoryApi = {
  suppliers: () => inv<Supplier[]>('/suppliers'),
  createSupplier: (s: Omit<Supplier, 'id'>) => inv<Supplier>('/suppliers', post(s)),
  deleteSupplier: (id: string) => inv<unknown>(`/suppliers/${id}`, { method: 'DELETE' }),
  receive: (b: {
    supplierId: string | null;
    note: string | null;
    items: Array<{ productId: string; quantity: number; costHellers?: number | null }>;
  }) => inv<unknown>('/receipts', post(b)),
  stocktake: (b: { note: string | null; items: Array<{ productId: string; counted: number }> }) =>
    inv<Array<{ productId: string; stock: number; difference: number }>>('/stocktakes', post(b)),
  writeOff: (b: { productId: string; quantity: number; note: string }) =>
    inv<unknown>('/writeoffs', post(b)),
  movements: () => inv<StockMovement[]>('/movements'),
  lowStock: () => inv<LowStockRow[]>('/low-stock'),
  getUsage: (serviceId: string) =>
    inv<Array<{ productId: string; productName: string; quantity: number }>>(
      `/service-usage/${serviceId}`,
    ),
  setUsage: (serviceId: string, items: Array<{ productId: string; quantity: number }>) =>
    inv<unknown>(`/service-usage/${serviceId}`, post({ items }, 'PUT')),
};

export interface PosSale {
  id: string;
  receiptNumber: string;
  totalHellers: number;
  paymentMethod: PosPaymentMethod;
  note: string | null;
  createdAt: string;
}

export interface PosSaleItemInput {
  itemType: 'product' | 'manual';
  refId?: string | null;
  name?: string | null;
  quantity: number;
  unitPriceHellers?: number;
  vatRate?: number;
}

export async function listPosProducts(): Promise<PosProduct[]> {
  const { data } = await fetchApi<{ data: PosProduct[] }>('/admin/pos/products');
  return data;
}

export async function createPosProduct(input: {
  name: string;
  sku?: string | null;
  priceHellers: number;
  vatRate: number;
  tracksStock: boolean;
  stock: number;
}): Promise<PosProduct> {
  const { data } = await fetchApi<{ data: PosProduct }>('/admin/pos/products', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function updatePosProduct(
  id: string,
  patch: Partial<Omit<PosProduct, 'id'>>,
): Promise<PosProduct> {
  const { data } = await fetchApi<{ data: PosProduct }>(`/admin/pos/products/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  return data;
}

export async function deletePosProduct(id: string): Promise<void> {
  await fetchApi(`/admin/pos/products/${id}`, { method: 'DELETE' });
}

export async function createPosSale(input: {
  paymentMethod: PosPaymentMethod;
  note?: string | null;
  items: PosSaleItemInput[];
  bookingId?: string | null;
  discountHellers?: number;
  tipHellers?: number;
  tipEmployeeId?: string | null;
}): Promise<{ id: string; receiptNumber: string; totalHellers: number }> {
  const { data } = await fetchApi<{
    data: { id: string; receiptNumber: string; totalHellers: number };
  }>('/admin/pos/sales', { method: 'POST', body: JSON.stringify(input) });
  return data;
}

export async function listPosSales(range: { from?: string; to?: string }): Promise<PosSale[]> {
  const params = new URLSearchParams();
  if (range.from) params.append('from', range.from);
  if (range.to) params.append('to', range.to);
  const { data } = await fetchApi<{ data: PosSale[] }>(`/admin/pos/sales?${params.toString()}`);
  return data;
}

export async function getPosReport(
  from: string,
  to: string,
): Promise<{
  byMethod: Array<{ paymentMethod: PosPaymentMethod; count: number; totalHellers: number }>;
  totals: { count: number; totalHellers: number };
}> {
  const params = new URLSearchParams({ from, to });
  const { data } = await fetchApi<{
    data: {
      byMethod: Array<{ paymentMethod: PosPaymentMethod; count: number; totalHellers: number }>;
      totals: { count: number; totalHellers: number };
    };
  }>(`/admin/pos/report?${params.toString()}`);
  return data;
}

// ─── Marketingové kampaně (fáze 2, bod 8) ─────────────────────────────

export interface CampaignAudience {
  /** all_optin = všichni se souhlasem; inactive_days = nebyli N dní; tag = podle štítku. */
  type: 'all_optin' | 'inactive_days' | 'tag';
  days?: number;
  tag?: string;
}

export interface AdminCampaign {
  id: string;
  name: string;
  channel: 'email' | 'sms' | 'whatsapp';
  subject: string | null;
  body: string;
  audience: CampaignAudience;
  status: 'draft' | 'scheduled' | 'sent';
  sentCount: number;
  sentAt: string | null;
  createdAt: string;
}

export async function listCampaigns(): Promise<AdminCampaign[]> {
  const { data } = await fetchApi<{ data: AdminCampaign[] }>('/admin/campaigns');
  return data;
}

export async function createCampaign(input: {
  name: string;
  channel: 'email' | 'sms' | 'whatsapp';
  subject?: string | null;
  body: string;
  audience: CampaignAudience;
}): Promise<AdminCampaign> {
  const { data } = await fetchApi<{ data: AdminCampaign }>('/admin/campaigns', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function previewCampaignAudience(
  id: string,
): Promise<{ count: number; sample: Array<{ name: string; contact: string | null }> }> {
  const { data } = await fetchApi<{
    data: { count: number; sample: Array<{ name: string; contact: string | null }> };
  }>(`/admin/campaigns/${id}/audience`);
  return data;
}

export async function sendCampaign(
  id: string,
  scheduledAt?: string,
): Promise<{ sentCount: number; scheduledAt: string | null }> {
  const { data } = await fetchApi<{ data: { sentCount: number; scheduledAt: string | null } }>(
    `/admin/campaigns/${id}/send`,
    { method: 'POST', body: JSON.stringify(scheduledAt ? { scheduledAt } : {}) },
  );
  return data;
}

export async function cancelCampaignSchedule(id: string): Promise<{ removed: number }> {
  const { data } = await fetchApi<{ data: { removed: number } }>(
    `/admin/campaigns/${id}/cancel-schedule`,
    { method: 'POST' },
  );
  return data;
}

// ─── Provize a výplaty (payroll) ──────────────────────────────────────

export interface CommissionRule {
  id: string;
  employeeId: string;
  serviceId: string | null;
  commissionPercent: number;
}

export interface PayoutReport {
  from: string;
  to: string;
  lines: {
    employeeId: string;
    employeeName: string;
    bookingsCount: number;
    grossHellers: number;
    commissionHellers: number;
  }[];
  totals: { bookingsCount: number; grossHellers: number; commissionHellers: number };
}

export interface Payout {
  id: string;
  employeeId: string;
  employeeName: string;
  periodFrom: string;
  periodTo: string;
  bookingsCount: number;
  grossHellers: number;
  commissionHellers: number;
  status: 'pending' | 'paid';
  paidAt: string | null;
}

export async function listCommissionRules(employeeId: string): Promise<CommissionRule[]> {
  const { data } = await fetchApi<{ data: CommissionRule[] }>(
    `/admin/payroll/commissions?employeeId=${employeeId}`,
  );
  return data;
}

export async function setCommissionRule(
  employeeId: string,
  input: { serviceId: string | null; commissionPercent: number },
): Promise<CommissionRule> {
  const { data } = await fetchApi<{ data: CommissionRule }>(
    `/admin/payroll/employees/${employeeId}/commissions`,
    { method: 'POST', body: JSON.stringify(input) },
  );
  return data;
}

export async function deleteCommissionRule(id: string): Promise<void> {
  await fetchApi(`/admin/payroll/commissions/${id}`, { method: 'DELETE' });
}

export async function getPayoutReport(from: string, to: string): Promise<PayoutReport> {
  const { data } = await fetchApi<{ data: PayoutReport }>(
    `/admin/payroll/report?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
  );
  return data;
}

export async function generatePayouts(from: string, to: string): Promise<{ generated: number }> {
  const { data } = await fetchApi<{ data: { generated: number } }>(
    '/admin/payroll/payouts/generate',
    { method: 'POST', body: JSON.stringify({ from, to }) },
  );
  return data;
}

export async function listPayouts(): Promise<Payout[]> {
  const { data } = await fetchApi<{ data: Payout[] }>('/admin/payroll/payouts');
  return data;
}

export async function markPayoutPaid(id: string): Promise<void> {
  await fetchApi(`/admin/payroll/payouts/${id}/paid`, { method: 'POST' });
}

// ─── Opakované rezervace (série) ──────────────────────────────────────

export type SeriesFrequency = 'weekly' | 'biweekly' | 'triweekly' | 'fourweekly' | 'monthly';

export async function createBookingSeries(input: {
  serviceId: string;
  employeeId: string;
  startsAt: string;
  frequency: SeriesFrequency;
  occurrences: number;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
  customerNote?: string | null;
}): Promise<{
  seriesId: string;
  created: number;
  skipped: number;
  skippedSlots: { startsAt: string }[];
}> {
  const { data } = await fetchApi<{
    data: {
      seriesId: string;
      created: number;
      skipped: number;
      skippedSlots: { startsAt: string }[];
    };
  }>('/admin/booking-series', { method: 'POST', body: JSON.stringify(input) });
  return data;
}

export async function cancelBookingSeries(id: string): Promise<void> {
  await fetchApi(`/admin/booking-series/${id}/cancel`, { method: 'POST' });
}

// ─── Zákazníci: import, export, sloučení, typ ─────────────────────────

export const CUSTOMER_TYPE_LABEL: Record<string, string> = {
  regular: 'Běžný',
  vip: 'VIP',
  corporate: 'Firemní',
  risky: 'Rizikový',
  blocked: 'Zablokovaný',
};

export async function updateCustomer(
  id: string,
  input: {
    customerType?: 'regular' | 'vip' | 'corporate' | 'risky' | 'blocked';
    trusted?: boolean;
  },
): Promise<void> {
  await fetchApi(`/admin/customers/${id}`, { method: 'PATCH', body: JSON.stringify(input) });
}

export async function importCustomers(rows: import('./csv').ImportCustomerRow[]): Promise<{
  created: number;
  updated: number;
  skipped: number;
  errors: { row: number; message: string }[];
}> {
  const { data } = await fetchApi<{
    data: {
      created: number;
      updated: number;
      skipped: number;
      errors: { row: number; message: string }[];
    };
  }>('/admin/customers/import', { method: 'POST', body: JSON.stringify({ rows }) });
  return data;
}

export interface ExportedCustomer {
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  dateOfBirth: string | null;
  customerType: string;
  marketingOptIn: boolean;
  createdAt: string;
  visits: number;
  lastVisitAt: string | null;
}

export async function exportCustomers(): Promise<ExportedCustomer[]> {
  const { data } = await fetchApi<{ data: ExportedCustomer[] }>('/admin/customers/export');
  return data;
}

export async function mergeCustomers(keepId: string, duplicateId: string): Promise<void> {
  await fetchApi(`/admin/customers/${keepId}/merge`, {
    method: 'POST',
    body: JSON.stringify({ duplicateId }),
  });
}

export interface ReviewSettings {
  autoPublish: boolean;
  googleReviewUrl: string | null;
  googleBoostMinRating: number;
  requestAfterHours: number;
}

export async function getReviewSettings(): Promise<ReviewSettings> {
  const { data } = await fetchApi<{ data: ReviewSettings }>('/admin/reviews/settings');
  return data;
}

export async function updateReviewSettings(
  input: Partial<ReviewSettings>,
): Promise<ReviewSettings> {
  const { data } = await fetchApi<{ data: ReviewSettings }>('/admin/reviews/settings', {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  return data;
}

export async function updateBookingDetails(
  id: string,
  input: { priceHellers?: number; internalNote?: string | null; arrived?: boolean },
): Promise<AdminBooking> {
  const { data } = await fetchApi<{ data: AdminBooking }>(`/admin/bookings/${id}/details`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  return data;
}

export interface ServiceAddon {
  id: string;
  serviceId: string;
  name: string;
  extraMinutes: number;
  extraPriceHellers: number;
  isActive: boolean;
}

export async function listServiceAddons(serviceId: string): Promise<ServiceAddon[]> {
  const { data } = await fetchApi<{ data: ServiceAddon[] }>(`/admin/services/${serviceId}/addons`);
  return data;
}

export async function createServiceAddon(
  serviceId: string,
  input: { name: string; extraMinutes: number; extraPriceHellers: number },
): Promise<ServiceAddon> {
  const { data } = await fetchApi<{ data: ServiceAddon }>(`/admin/services/${serviceId}/addons`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function deleteServiceAddon(id: string): Promise<void> {
  await fetchApi(`/admin/service-addons/${id}`, { method: 'DELETE' });
}

export interface WaitlistEntry {
  id: string;
  serviceId: string;
  employeeId: string | null;
  desiredDate: string;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
  status: string;
  notifiedAt: string | null;
  createdAt: string;
}

export async function listWaitlist(): Promise<WaitlistEntry[]> {
  const { data } = await fetchApi<{ data: WaitlistEntry[] }>('/admin/waitlist');
  return data;
}

export async function updateWaitlistEntry(
  id: string,
  status: 'waiting' | 'booked' | 'cancelled',
): Promise<void> {
  await fetchApi(`/admin/waitlist/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
}

// ─── Texty zpráv zákazníkům ────────────────────────────────────────────

export interface MessageTemplates {
  placeholders: string[];
  templates: Array<{
    code: string;
    default: { subject: string; body: string };
    custom: { subject: string; body: string } | null;
    isCustom: boolean;
  }>;
}

export async function getMessageTemplates(): Promise<MessageTemplates> {
  const { data } = await fetchApi<{ data: MessageTemplates }>('/admin/settings/message-templates');
  return data;
}

export async function setMessageTemplate(
  code: string,
  template: { subject: string; body: string } | null,
): Promise<MessageTemplates> {
  const { data } = await fetchApi<{ data: MessageTemplates }>(
    `/admin/settings/message-templates/${code}`,
    {
      method: 'PUT',
      body: JSON.stringify({ template }),
    },
  );
  return data;
}

export interface CashDay {
  date: string;
  byMethod: Array<{
    paymentMethod: string;
    count: number;
    totalHellers: number;
    tipHellers: number;
  }>;
  cashInHellers: number;
  closure: {
    openingFloatHellers: number;
    expectedCashHellers: number;
    countedCashHellers: number;
    differenceHellers: number;
    note: string | null;
    createdAt: string;
  } | null;
}

export async function getCashDay(date: string): Promise<CashDay> {
  const { data } = await fetchApi<{ data: CashDay }>(`/admin/pos/cash-day?date=${date}`);
  return data;
}

export async function closeCashDay(input: {
  date: string;
  openingFloatHellers: number;
  countedCashHellers: number;
  note?: string | null;
}): Promise<void> {
  await fetchApi('/admin/pos/cash-closures', { method: 'POST', body: JSON.stringify(input) });
}

// ─── Slevové kódy ──────────────────────────────────────────────────────

export interface PromoCode {
  id: string;
  code: string;
  discountPercent: number | null;
  discountHellers: number | null;
  validFrom: string | null;
  validUntil: string | null;
  maxUses: number | null;
  usedCount: number;
  serviceIds: string[];
  isActive: boolean;
}

export async function listPromoCodes(): Promise<PromoCode[]> {
  const { data } = await fetchApi<{ data: PromoCode[] }>('/admin/promo-codes');
  return data;
}

export async function createPromoCode(input: {
  code: string;
  discountPercent?: number;
  discountHellers?: number;
  validUntil?: string | null;
  maxUses?: number | null;
  serviceIds?: string[];
}): Promise<PromoCode> {
  const { data } = await fetchApi<{ data: PromoCode }>('/admin/promo-codes', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function setPromoCodeActive(id: string, isActive: boolean): Promise<void> {
  await fetchApi(`/admin/promo-codes/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ isActive }),
  });
}

// ─── Finanční report ───────────────────────────────────────────────────

export interface FinanceReport {
  from: string;
  to: string;
  byMethod: Array<{ source: 'pos' | 'payments'; method: string; count: number; total: number }>;
  revenueHellers: number;
  discountsHellers: number;
  tipsHellers: number;
  vat: Array<{ rate: number; gross: number; base: number; vat: number }>;
  cancellations: {
    cancelled: { count: number; value: number };
    noShow: { count: number; value: number };
    reasons: Array<{ reason: string; count: number }>;
  };
  tips: Array<{ employeeId: string | null; name: string; tips: number; count: number }>;
}

export async function getFinanceReport(from: string, to: string): Promise<FinanceReport> {
  const q = new URLSearchParams({ from, to });
  const { data } = await fetchApi<{ data: FinanceReport }>(`/admin/reports/finance?${q}`);
  return data;
}

// ─── Vstupní formuláře (intake / souhlasy) ─────────────────────────────

export interface IntakeField {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'select' | 'checkbox' | 'date' | 'signature';
  required: boolean;
  options?: string[];
}
export interface IntakeForm {
  id: string;
  name: string;
  description: string | null;
  serviceId: string | null;
  fields: IntakeField[];
  isActive: boolean;
}
export interface IntakeSubmission {
  id: string;
  bookingId: string | null;
  customerEmail: string;
  answers: Record<string, string | boolean | number>;
  createdAt: string;
}

export async function listIntakeForms(): Promise<IntakeForm[]> {
  const { data } = await fetchApi<{ data: IntakeForm[] }>('/admin/intake-forms');
  return data;
}

export async function createIntakeForm(input: {
  name: string;
  description: string | null;
  serviceId: string | null;
  fields: IntakeField[];
}): Promise<IntakeForm> {
  const { data } = await fetchApi<{ data: IntakeForm }>('/admin/intake-forms', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function updateIntakeForm(
  id: string,
  input: Partial<Pick<IntakeForm, 'name' | 'description' | 'serviceId' | 'fields' | 'isActive'>>,
): Promise<IntakeForm> {
  const { data } = await fetchApi<{ data: IntakeForm }>(`/admin/intake-forms/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  return data;
}

export async function listIntakeSubmissions(formId: string): Promise<IntakeSubmission[]> {
  const { data } = await fetchApi<{ data: IntakeSubmission[] }>(
    `/admin/intake-forms/${formId}/submissions`,
  );
  return data;
}

// ─── Záznam z návštěvy (co se dělalo, interní poznámka, kdy znovu) ─────

export interface AppointmentRecord {
  id: string;
  bookingId: string;
  summary: string;
  privateNote: string | null;
  followUpAt: string | null;
  createdBy: string | null;
  createdAt: string;
}

export async function listAppointmentRecords(bookingId: string): Promise<AppointmentRecord[]> {
  const { data } = await fetchApi<{ data: AppointmentRecord[] }>(
    `/admin/appointment-records/booking/${bookingId}`,
  );
  return data;
}

export async function createAppointmentRecord(input: {
  bookingId: string;
  summary: string;
  privateNote: string | null;
  followUpAt: string | null;
}): Promise<AppointmentRecord> {
  const { data } = await fetchApi<{ data: AppointmentRecord }>('/admin/appointment-records', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function listBookingIntakeSubmissions(
  bookingId: string,
): Promise<Array<IntakeSubmission & { formName: string; fields: IntakeField[] }>> {
  const { data } = await fetchApi<{
    data: Array<IntakeSubmission & { formName: string; fields: IntakeField[] }>;
  }>(`/admin/intake-forms/booking/${bookingId}/submissions`);
  return data;
}

// ─── Schránka (zprávy z kontaktního formuláře webu) ────────────────────

export interface ContactMessage {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  message: string;
  source: string;
  status: 'new' | 'done';
  createdAt: string;
}

export async function listContactMessages(all = false): Promise<ContactMessage[]> {
  const { data } = await fetchApi<{ data: ContactMessage[] }>(
    `/admin/contact-messages${all ? '?all=1' : ''}`,
  );
  return data;
}

export async function setContactMessageStatus(id: string, status: 'new' | 'done'): Promise<void> {
  await fetchApi(`/admin/contact-messages/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}

// ─── Dvoufázové přihlášení (2FA) ───────────────────────────────────────

export async function getTwoFactorStatus(): Promise<{ enabled: boolean }> {
  const { data } = await fetchApi<{ data: { enabled: boolean } }>('/auth/2fa');
  return data;
}

export async function setupTwoFactor(): Promise<{ secret: string; otpauthUrl: string }> {
  const { data } = await fetchApi<{ data: { secret: string; otpauthUrl: string } }>(
    '/auth/2fa/setup',
    { method: 'POST' },
  );
  return data;
}

export async function enableTwoFactor(code: string): Promise<void> {
  await fetchApi('/auth/2fa/enable', { method: 'POST', body: JSON.stringify({ code }) });
}

export async function disableTwoFactor(password: string, code: string): Promise<void> {
  await fetchApi('/auth/2fa/disable', {
    method: 'POST',
    body: JSON.stringify({ password, code }),
  });
}

// ─── Fotky klienta (před/po) — jen přes přihlášené API, žádné veřejné URL ──

export interface ClientPhoto {
  id: string;
  contentType: string;
  sizeBytes: number;
  note: string | null;
  createdAt: string;
}

export async function listBookingPhotos(bookingId: string): Promise<ClientPhoto[]> {
  const { data } = await fetchApi<{ data: ClientPhoto[] }>(`/admin/bookings/${bookingId}/photos`);
  return data;
}

export async function uploadBookingPhoto(
  bookingId: string,
  input: {
    contentType: 'image/jpeg' | 'image/png' | 'image/webp';
    dataBase64: string;
    note: string | null;
  },
): Promise<ClientPhoto> {
  const { data } = await fetchApi<{ data: ClientPhoto }>(`/admin/bookings/${bookingId}/photos`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data;
}

export async function deleteClientPhoto(id: string): Promise<void> {
  await fetchApi(`/admin/client-photos/${id}`, { method: 'DELETE' });
}

/** Stáhne fotku s přihlášením a vrátí dočasnou lokální adresu (URL.revokeObjectURL po použití). */
export async function clientPhotoObjectUrl(id: string): Promise<string> {
  const token = getAccessToken();
  const res = await fetch(`${API_BASE}/admin/client-photos/${id}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok)
    throw new AdminApiError(res.status, 'PHOTO_LOAD_FAILED', 'Fotku se nepodařilo načíst.');
  return URL.createObjectURL(await res.blob());
}
