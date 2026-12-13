'use client';

// Uzávěrka dne: tržby podle metody, očekávaná hotovost, napočítaná, rozdíl.

import { useCallback, useEffect, useState } from 'react';
import { closeCashDay, getCashDay, type CashDay } from '@/lib/api';

const kc = (h: number) => `${(h / 100).toLocaleString('cs-CZ')} Kč`;
const METODA: Record<string, string> = {
  cash: 'Hotově',
  card_manual: 'Kartou',
  qr_bank: 'QR / převod',
  voucher: 'Poukazem',
};

function dnesPraha(): string {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Prague' });
}

export function CashClosure() {
  const [date, setDate] = useState(dnesPraha());
  const [day, setDay] = useState<CashDay | null>(null);
  const [opening, setOpening] = useState('0');
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await getCashDay(date);
      setDay(d);
      if (d.closure) {
        setOpening(String(d.closure.openingFloatHellers / 100));
        setCounted(String(d.closure.countedCashHellers / 100));
        setNote(d.closure.note ?? '');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chyba');
    }
  }, [date]);

  useEffect(() => {
    void load();
  }, [load]);

  const expected = Math.round((Number(opening) || 0) * 100) + (day?.cashInHellers ?? 0);
  const diff = counted === '' ? null : Math.round(Number(counted) * 100) - expected;

  async function save() {
    setError(null);
    try {
      await closeCashDay({
        date,
        openingFloatHellers: Math.round((Number(opening) || 0) * 100),
        countedCashHellers: Math.round((Number(counted) || 0) * 100),
        note: note.trim() || null,
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chyba');
    }
  }

  return (
    <section
      className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 mt-6 text-sm space-y-3"
      data-testid="cash-closure"
    >
      <div className="flex items-center gap-3">
        <h3 className="text-lg font-semibold">Uzávěrka dne</h3>
        <input
          type="date"
          aria-label="Den uzávěrky"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className="border border-slate-300 rounded px-2 py-1"
        />
      </div>
      {day && (
        <ul className="space-y-1">
          {day.byMethod.length === 0 && (
            <li className="text-slate-500">Tento den žádné prodeje.</li>
          )}
          {day.byMethod.map((m) => (
            <li key={m.paymentMethod} className="flex justify-between max-w-md">
              <span>
                {METODA[m.paymentMethod] ?? m.paymentMethod} ({m.count}×)
              </span>
              <span>
                {kc(m.totalHellers)}
                {m.tipHellers > 0 ? ` + spropitné ${kc(m.tipHellers)}` : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <label className="inline-flex items-center gap-1">
          Počáteční hotovost Kč
          <input
            type="number"
            min="0"
            value={opening}
            onChange={(e) => setOpening(e.target.value)}
            className="w-24 border border-slate-300 rounded px-2 py-1"
          />
        </label>
        <span>
          Očekáváno v pokladně: <strong data-testid="cash-expected">{kc(expected)}</strong>
        </span>
        <label className="inline-flex items-center gap-1">
          Napočítáno Kč
          <input
            type="number"
            min="0"
            value={counted}
            onChange={(e) => setCounted(e.target.value)}
            className="w-24 border border-slate-300 rounded px-2 py-1"
          />
        </label>
        {diff !== null && (
          <span
            className={diff === 0 ? 'text-emerald-700' : 'text-red-700'}
            data-testid="cash-diff"
          >
            Rozdíl {diff > 0 ? '+' : ''}
            {kc(diff)}
          </span>
        )}
      </div>
      <input
        aria-label="Poznámka k uzávěrce"
        placeholder="Poznámka (např. výběr do banky)"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        className="w-full border border-slate-300 rounded px-3 py-2"
      />
      {error && <p className="text-red-700">{error}</p>}
      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={counted === ''}
          onClick={save}
          className="px-4 py-2 rounded bg-slate-800 text-white font-semibold disabled:opacity-40"
        >
          Uzavřít den
        </button>
        {day?.closure && (
          <span className="text-slate-500">
            Uzavřeno {new Date(day.closure.createdAt).toLocaleString('cs-CZ')} — rozdíl{' '}
            {kc(day.closure.differenceHellers)}
          </span>
        )}
      </div>
    </section>
  );
}
