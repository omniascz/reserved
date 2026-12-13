'use client';

// Ruční rezervace z kalendáře: zákazník zavolá nebo přijde osobně.
// Délka se předvyplní podle pracovníka (vlastní délka) nebo služby a jde
// přepsat jen pro tuto rezervaci.

import { useEffect, useState } from 'react';
import {
  createAdminBooking,
  createBookingSeries,
  listServiceAddons,
  type ServiceAddon,
  type SeriesFrequency,
  getEmployeeServices,
  type AdminEmployee,
  type AdminService,
  type EmployeeServiceTerm,
} from '@/lib/api';

/** Date → hodnota pro <input type="datetime-local"> v místním čase. */
function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

const field = 'w-full border border-slate-300 rounded px-3 py-2';

export function NewBookingModal({
  startsAt,
  services,
  employees,
  defaultEmployeeId,
  walkIn = false,
  onClose,
  onCreated,
}: {
  startsAt: Date;
  /** Zákazník z ulice: kontakt nepovinný, bez potvrzení a bez opakování. */
  walkIn?: boolean;
  services: AdminService[];
  employees: AdminEmployee[];
  defaultEmployeeId: string | null;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [serviceId, setServiceId] = useState(services[0]?.id ?? '');
  const [employeeId, setEmployeeId] = useState(defaultEmployeeId ?? employees[0]?.id ?? '');
  const [start, setStart] = useState(toLocalInput(startsAt));
  const [duration, setDuration] = useState('');
  const [terms, setTerms] = useState<EmployeeServiceTerm[]>([]);
  const [name, setName] = useState(walkIn ? 'Zákazník z ulice' : '');
  const [priceKc, setPriceKc] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  const [sendEmail, setSendEmail] = useState(!walkIn);
  const [repeat, setRepeat] = useState(false);
  const [frequency, setFrequency] = useState<SeriesFrequency>('triweekly');
  const [occurrences, setOccurrences] = useState('6');
  const [seriesInfo, setSeriesInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [addons, setAddons] = useState<ServiceAddon[]>([]);
  const [addonIds, setAddonIds] = useState<string[]>([]);
  // Další služba hned po první (např. střih + vousy jako dvě služby), stejný holič i zákazník.
  const [nextServiceId, setNextServiceId] = useState('');
  useEffect(() => {
    setAddonIds([]);
    if (!serviceId) return setAddons([]);
    listServiceAddons(serviceId)
      .then((list) => setAddons(list.filter((a) => a.isActive)))
      .catch(() => setAddons([]));
  }, [serviceId]);

  useEffect(() => {
    if (!employeeId) return;
    getEmployeeServices(employeeId)
      .then(setTerms)
      .catch(() => setTerms([]));
  }, [employeeId]);

  const service = services.find((s) => s.id === serviceId);
  const term = terms.find((t) => t.serviceId === serviceId);
  const autoDuration = term?.customDurationMinutes ?? service?.durationMinutes ?? 0;
  const price = term?.customPriceHellers ?? service?.priceHellers ?? 0;
  const notOffered = employeeId && terms.length > 0 && !term;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!walkIn && !email.trim() && !phone.trim()) {
      setError('Vyplňte e-mail, nebo telefon zákazníka.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (repeat) {
        const r = await createBookingSeries({
          serviceId,
          employeeId,
          startsAt: new Date(start).toISOString(),
          frequency,
          occurrences: Number(occurrences),
          customerName: name.trim(),
          customerEmail: email.trim() || null,
          customerPhone: phone.trim() || null,
          customerNote: note.trim() || null,
        });
        if (r.skipped > 0) {
          // Obsazené termíny se přeskočí — ukaž které, ať je recepce dořeší ručně.
          setSeriesInfo(
            `Uloženo ${r.created} termínů. Obsazené (přeskočené): ` +
              r.skippedSlots.map((x) => new Date(x.startsAt).toLocaleString('cs-CZ')).join(', '),
          );
          return;
        }
        onCreated();
        return;
      }
      const first = await createAdminBooking({
        serviceId,
        employeeId,
        ...(addonIds.length > 0 && { addonIds }),
        startsAt: new Date(start).toISOString(),
        ...(duration ? { durationMinutes: Number(duration) } : {}),
        customerName: name.trim(),
        customerEmail: email.trim() || null,
        customerPhone: phone.trim() || null,
        internalNote: note.trim() || null,
        skipEmail: !sendEmail,
        ...(walkIn && { walkIn: true }),
        ...(priceKc.trim() !== '' && { priceHellers: Math.round(Number(priceKc) * 100) }),
      });
      if (nextServiceId) {
        try {
          await createAdminBooking({
            serviceId: nextServiceId,
            employeeId,
            startsAt: first.endsAt,
            customerName: name.trim(),
            customerEmail: email.trim() || null,
            customerPhone: phone.trim() || null,
            skipEmail: true,
            ...(walkIn && { walkIn: true }),
          });
        } catch (err) {
          // První služba už je uložená — modal nechat otevřený jen s hláškou by vedl k duplicitě.
          window.alert(
            `První služba je uložená, druhou se nepodařilo přidat: ${err instanceof Error ? err.message : 'chyba'}`,
          );
        }
      }
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rezervaci se nepodařilo uložit');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        onSubmit={submit}
        className="bg-white rounded-xl shadow-xl max-w-lg w-full p-6 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
        data-testid="new-booking-modal"
      >
        <h2 className="text-xl font-bold mb-4">{walkIn ? 'Zákazník z ulice' : 'Nová rezervace'}</h2>
        {error && (
          <div className="bg-red-50 border border-red-200 text-red-800 text-sm p-3 rounded mb-3">
            {error}
          </div>
        )}
        <div className="grid grid-cols-2 gap-3 text-sm">
          <label className="col-span-2">
            Služba
            <select
              required
              value={serviceId}
              onChange={(e) => setServiceId(e.target.value)}
              className={field}
            >
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="col-span-2">
            Pracovník
            <select
              required
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
              className={field}
            >
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.displayName ?? `${emp.firstName} ${emp.lastName}`}
                </option>
              ))}
            </select>
            {notOffered && (
              <span className="text-xs text-amber-700">
                Tento pracovník službu běžně nedělá — rezervace se přesto uloží.
              </span>
            )}
          </label>
          <label>
            Začátek
            <input
              type="datetime-local"
              required
              value={start}
              onChange={(e) => setStart(e.target.value)}
              className={field}
            />
          </label>
          <label>
            Délka (min)
            <input
              type="number"
              min={5}
              max={1440}
              placeholder={String(autoDuration)}
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
              className={field}
            />
          </label>
          {addons.length > 0 && (
            <fieldset className="col-span-2">
              <legend className="font-medium">Doplňky</legend>
              {addons.map((a) => (
                <label key={a.id} className="inline-flex items-center gap-1 mr-4">
                  <input
                    type="checkbox"
                    checked={addonIds.includes(a.id)}
                    onChange={(e) =>
                      setAddonIds((c) =>
                        e.target.checked ? [...c, a.id] : c.filter((x) => x !== a.id),
                      )
                    }
                  />
                  {a.name} (+{a.extraMinutes} min, +
                  {(a.extraPriceHellers / 100).toLocaleString('cs-CZ')} Kč)
                </label>
              ))}
            </fieldset>
          )}
          {!repeat && (
            <label className="col-span-2">
              Další služba hned potom
              <select
                value={nextServiceId}
                onChange={(e) => setNextServiceId(e.target.value)}
                className={field}
              >
                <option value="">— žádná —</option>
                {services
                  .filter((s) => s.id !== serviceId)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <label>
            Vlastní cena (Kč)
            <input
              type="number"
              min={0}
              placeholder={String(price / 100)}
              value={priceKc}
              onChange={(e) => setPriceKc(e.target.value)}
              disabled={repeat}
              className={field}
            />
          </label>
          <p className="col-span-2 text-xs text-slate-500">
            Bez vyplnění délky {autoDuration} min. Cena {(price / 100).toLocaleString('cs-CZ')}{' '}
            {service?.currency ?? 'CZK'}.
          </p>
          <label className="col-span-2">
            Jméno zákazníka
            <input
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={field}
            />
          </label>
          <label>
            Telefon
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className={field}
            />
          </label>
          <label>
            E-mail
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={field}
            />
          </label>
          <label className="col-span-2">
            Interní poznámka
            <input value={note} onChange={(e) => setNote(e.target.value)} className={field} />
          </label>
          <label className="col-span-2 inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={sendEmail}
              onChange={(e) => setSendEmail(e.target.checked)}
            />
            Poslat zákazníkovi potvrzení (e-mailem, bez e-mailu SMS)
          </label>
          {!walkIn && (
            <label className="col-span-2 inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={repeat}
                onChange={(e) => setRepeat(e.target.checked)}
              />
              Opakovat (stálý zákazník)
            </label>
          )}
          {repeat && (
            <>
              <label>
                Jak často
                <select
                  value={frequency}
                  onChange={(e) => setFrequency(e.target.value as SeriesFrequency)}
                  className={field}
                >
                  <option value="weekly">Každý týden</option>
                  <option value="biweekly">Každé 2 týdny</option>
                  <option value="triweekly">Každé 3 týdny</option>
                  <option value="fourweekly">Každé 4 týdny</option>
                  <option value="monthly">Každý měsíc</option>
                </select>
              </label>
              <label>
                Počet termínů
                <input
                  type="number"
                  min={2}
                  max={52}
                  required
                  value={occurrences}
                  onChange={(e) => setOccurrences(e.target.value)}
                  className={field}
                />
              </label>
              <p className="col-span-2 text-xs text-slate-500">
                Délka a cena podle pracovníka; zákazník dostane jeden souhrn všech termínů.
              </p>
            </>
          )}
          {seriesInfo && (
            <div className="col-span-2 bg-amber-50 border border-amber-200 text-amber-900 text-sm p-3 rounded">
              {seriesInfo}{' '}
              <button type="button" className="underline font-medium" onClick={onCreated}>
                Hotovo
              </button>
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2 mt-6">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-slate-200 hover:bg-slate-300 rounded font-medium"
          >
            Zrušit
          </button>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 bg-brand-600 hover:bg-brand-700 text-white rounded font-medium disabled:opacity-50"
          >
            Uložit rezervaci
          </button>
        </div>
      </form>
    </div>
  );
}
