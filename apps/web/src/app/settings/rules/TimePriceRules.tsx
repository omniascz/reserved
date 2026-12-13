'use client';

// Příplatky (prémiové hodiny) a časové slevy (šťastné hodiny, bleskový výprodej).
// Platí pro online rezervace; cenu počítá API při potvrzení.

import { useEffect, useState } from 'react';
import { listServices, type AdminService, type TimePriceRule } from '@/lib/api';

const DAYS = ['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne'];

const NEW_RULE: Record<'surcharge' | 'happy' | 'flash', TimePriceRule> = {
  surcharge: {
    kind: 'surcharge',
    name: 'Víkendový příplatek',
    days: [6, 7],
    from: '00:00',
    to: '24:00',
    percent: 20,
    serviceIds: null,
    dateFrom: null,
    dateTo: null,
  },
  happy: {
    kind: 'discount',
    name: 'Šťastné hodiny',
    days: [1, 2, 3, 4, 5],
    from: '13:00',
    to: '15:00',
    percent: 15,
    serviceIds: null,
    dateFrom: null,
    dateTo: null,
  },
  flash: {
    kind: 'discount',
    name: 'Bleskový výprodej',
    days: [],
    from: '00:00',
    to: '24:00',
    percent: 20,
    serviceIds: null,
    dateFrom: new Date().toISOString().slice(0, 10),
    dateTo: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10),
  },
};

export function TimePriceRules({
  value,
  onChange,
}: {
  value: TimePriceRule[];
  onChange: (rules: TimePriceRule[]) => void;
}) {
  const [services, setServices] = useState<AdminService[]>([]);
  useEffect(() => {
    listServices()
      .then(setServices)
      .catch(() => undefined);
  }, []);
  const set = (i: number, patch: Partial<TimePriceRule>) =>
    onChange(value.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <div className="space-y-3" data-testid="time-price-rules">
      {value.length === 0 && (
        <p className="text-sm text-slate-500">Žádný příplatek ani časová akce.</p>
      )}
      {value.map((r, i) => (
        <div key={i} className="border border-slate-200 rounded p-3 space-y-2 text-sm">
          <div className="flex flex-wrap gap-2 items-center">
            <span
              className={`px-2 py-0.5 rounded text-xs font-semibold ${r.kind === 'surcharge' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`}
            >
              {r.kind === 'surcharge' ? 'Příplatek' : 'Sleva'}
            </span>
            <input
              aria-label="Název"
              value={r.name}
              onChange={(e) => set(i, { name: e.target.value })}
              className="flex-1 min-w-40 border border-slate-300 rounded px-2 py-1"
            />
            <input
              type="number"
              min={1}
              max={90}
              aria-label="Procent"
              value={r.percent}
              onChange={(e) => set(i, { percent: Number(e.target.value) || 1 })}
              className="w-16 border border-slate-300 rounded px-2 py-1"
            />
            %
            <button
              type="button"
              className="text-red-600"
              onClick={() => onChange(value.filter((_, j) => j !== i))}
            >
              Odebrat
            </button>
          </div>
          <div className="flex flex-wrap gap-2 items-center">
            {DAYS.map((d, k) => (
              <label key={d} className="inline-flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={r.days.includes(k + 1)}
                  onChange={(e) =>
                    set(i, {
                      days: e.target.checked
                        ? [...r.days, k + 1].sort()
                        : r.days.filter((x) => x !== k + 1),
                    })
                  }
                />
                {d}
              </label>
            ))}
            <span className="text-slate-500">(nic = každý den)</span>
          </div>
          <div className="flex flex-wrap gap-2 items-center">
            od
            <input
              type="time"
              aria-label="Od"
              value={r.from}
              onChange={(e) => set(i, { from: e.target.value })}
              className="border border-slate-300 rounded px-2 py-1"
            />
            do
            <input
              aria-label="Do"
              value={r.to}
              placeholder="24:00"
              onChange={(e) => set(i, { to: e.target.value })}
              className="w-20 border border-slate-300 rounded px-2 py-1"
            />
            <span className="ml-2">termíny</span>
            <input
              type="date"
              aria-label="Platí od data"
              value={r.dateFrom ?? ''}
              onChange={(e) => set(i, { dateFrom: e.target.value || null })}
              className="border border-slate-300 rounded px-2 py-1"
            />
            –
            <input
              type="date"
              aria-label="Platí do data"
              value={r.dateTo ?? ''}
              onChange={(e) => set(i, { dateTo: e.target.value || null })}
              className="border border-slate-300 rounded px-2 py-1"
            />
            <span className="text-slate-500">(prázdné = stále)</span>
          </div>
          <select
            multiple
            aria-label="Služby"
            value={r.serviceIds ?? []}
            onChange={(e) => {
              const ids = Array.from(e.target.selectedOptions, (o) => o.value);
              set(i, { serviceIds: ids.length ? ids : null });
            }}
            className="w-full border border-slate-300 rounded px-2 py-1 h-20"
          >
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <p className="text-xs text-slate-500">
            Bez výběru služeb platí pro všechny (víc služeb vyberete s Ctrl).
          </p>
        </div>
      ))}
      <div className="flex flex-wrap gap-3 text-sm">
        <button
          type="button"
          className="text-brand-700 hover:underline"
          onClick={() => onChange([...value, NEW_RULE.surcharge])}
        >
          + Příplatek (prémiové hodiny)
        </button>
        <button
          type="button"
          className="text-brand-700 hover:underline"
          onClick={() => onChange([...value, NEW_RULE.happy])}
        >
          + Šťastné hodiny
        </button>
        <button
          type="button"
          className="text-brand-700 hover:underline"
          onClick={() => onChange([...value, NEW_RULE.flash])}
        >
          + Bleskový výprodej
        </button>
      </div>
    </div>
  );
}
