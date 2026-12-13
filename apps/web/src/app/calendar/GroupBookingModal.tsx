'use client';

// Hromadná rezervace 2–10 lidí na stejnou službu a čas (např. rozlučka, rodina).
// Každý člověk má svého holiče; objednavatel dostane jedno shrnutí.

import { useState } from 'react';
import { createGroupBooking, type AdminEmployee, type AdminService } from '@/lib/api';

function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

const field = 'w-full border border-slate-300 rounded px-3 py-2';

export function GroupBookingModal({
  startsAt,
  services,
  employees,
  onClose,
  onCreated,
}: {
  startsAt: Date;
  services: AdminService[];
  employees: AdminEmployee[];
  onClose: () => void;
  onCreated: () => void;
}) {
  const [serviceId, setServiceId] = useState(services[0]?.id ?? '');
  const [start, setStart] = useState(toLocalInput(startsAt));
  const [organizerName, setOrganizerName] = useState('');
  const [organizerEmail, setOrganizerEmail] = useState('');
  const [organizerPhone, setOrganizerPhone] = useState('');
  const [note, setNote] = useState('');
  const [people, setPeople] = useState(
    employees.slice(0, 2).map((e) => ({ name: '', employeeId: e.id })),
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await createGroupBooking({
        serviceId,
        startsAt: new Date(start).toISOString(),
        organizerName: organizerName.trim(),
        organizerEmail: organizerEmail.trim() || null,
        organizerPhone: organizerPhone.trim() || null,
        people: people.map((p) => ({
          name: p.name.trim() || organizerName.trim(),
          employeeId: p.employeeId,
        })),
        note: note.trim() || null,
      });
      onCreated();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Skupinovou rezervaci se nepodařilo založit.');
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
        className="bg-white rounded-xl shadow-xl max-w-lg w-full p-6 max-h-[90vh] overflow-y-auto space-y-3 text-sm"
        onClick={(e) => e.stopPropagation()}
        data-testid="group-booking-modal"
      >
        <h2 className="text-xl font-bold">Skupinová rezervace</h2>
        <p className="text-slate-500">
          2–10 lidí ve stejný čas na stejnou službu. Když jeden holič nemá volno, nezaloží se nic.
        </p>
        {error && (
          <div className="bg-red-50 border border-red-200 text-red-800 p-3 rounded">{error}</div>
        )}
        <label className="block">
          Služba
          <select
            className={field}
            value={serviceId}
            onChange={(e) => setServiceId(e.target.value)}
          >
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          Začátek
          <input
            type="datetime-local"
            className={field}
            value={start}
            onChange={(e) => setStart(e.target.value)}
            required
          />
        </label>
        <fieldset className="space-y-2">
          <legend className="font-semibold">Objednavatel</legend>
          <input
            className={field}
            placeholder="Jméno a příjmení"
            aria-label="Jméno objednavatele"
            value={organizerName}
            onChange={(e) => setOrganizerName(e.target.value)}
            required
            minLength={2}
          />
          <input
            className={field}
            type="email"
            placeholder="E-mail"
            aria-label="E-mail objednavatele"
            value={organizerEmail}
            onChange={(e) => setOrganizerEmail(e.target.value)}
          />
          <input
            className={field}
            placeholder="Telefon (+420…)"
            aria-label="Telefon objednavatele"
            value={organizerPhone}
            onChange={(e) => setOrganizerPhone(e.target.value)}
          />
        </fieldset>
        <fieldset className="space-y-2">
          <legend className="font-semibold">Lidé ve skupině ({people.length})</legend>
          {people.map((p, i) => (
            <div key={i} className="flex gap-2">
              <input
                className="flex-1 border border-slate-300 rounded px-2 py-1.5"
                placeholder={`Jméno ${i + 1}. osoby`}
                aria-label={`Jméno ${i + 1}. osoby`}
                value={p.name}
                onChange={(e) =>
                  setPeople(people.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))
                }
              />
              <select
                aria-label={`Holič ${i + 1}. osoby`}
                className="border border-slate-300 rounded px-2 py-1.5"
                value={p.employeeId}
                onChange={(e) =>
                  setPeople(
                    people.map((x, j) => (j === i ? { ...x, employeeId: e.target.value } : x)),
                  )
                }
              >
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.displayName ?? `${e.firstName} ${e.lastName}`}
                  </option>
                ))}
              </select>
              {people.length > 2 && (
                <button
                  type="button"
                  className="text-red-600"
                  onClick={() => setPeople(people.filter((_, j) => j !== i))}
                >
                  ✕
                </button>
              )}
            </div>
          ))}
          {people.length < 10 && (
            <button
              type="button"
              className="text-brand-700 hover:underline"
              onClick={() =>
                setPeople([...people, { name: '', employeeId: employees[0]?.id ?? '' }])
              }
            >
              + Přidat osobu
            </button>
          )}
        </fieldset>
        <label className="block">
          Poznámka
          <input className={field} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded border border-slate-300"
          >
            Zavřít
          </button>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded bg-brand-600 text-white font-semibold disabled:opacity-50"
          >
            {busy ? 'Zakládám…' : 'Založit skupinu'}
          </button>
        </div>
      </form>
    </div>
  );
}
