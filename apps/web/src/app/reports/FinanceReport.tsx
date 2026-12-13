'use client';

// Finance: tržby podle metody platby, DPH podle sazeb, zrušení/nedostavení, spropitné + CSV.

import { useEffect, useState } from 'react';
import { getFinanceReport, type FinanceReport as Finance } from '@/lib/api';
import { toCsv } from '@/lib/csv';

const kc = (h: number) =>
  `${(h / 100).toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Kč`;
const csvKc = (h: number) => (h / 100).toFixed(2).replace('.', ',');
const METODA: Record<string, string> = {
  cash: 'Hotově',
  card_manual: 'Kartou (terminál)',
  qr_bank: 'QR / převod',
  voucher: 'Poukazem',
  gopay: 'GoPay (online)',
  stripe: 'Stripe (online)',
  comgate: 'Comgate (online)',
  mock: 'Testovací brána',
};

function stahnout(nazev: string, rows: (string | number)[][]) {
  const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${nazev}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function FinanceReport({ from, to }: { from: string; to: string }) {
  const [r, setR] = useState<Finance | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getFinanceReport(from, to)
      .then(setR)
      .catch((e) => setError(e instanceof Error ? e.message : 'Chyba'));
  }, [from, to]);

  if (error) return <p className="text-sm text-red-700">{error}</p>;
  if (!r) return null;

  function exportAll() {
    if (!r) return;
    stahnout('finance', [
      ['Tržby podle metody'],
      ['Zdroj', 'Metoda', 'Počet', 'Částka Kč'],
      ...r.byMethod.map((m) => [
        m.source === 'pos' ? 'Pokladna' : 'Platby',
        METODA[m.method] ?? m.method,
        m.count,
        csvKc(m.total),
      ]),
      ['Celkem', '', '', csvKc(r.revenueHellers)],
      [],
      ['DPH (pokladna)'],
      ['Sazba %', 'Základ Kč', 'DPH Kč', 'Celkem Kč'],
      ...r.vat.map((v) => [v.rate, csvKc(v.base), csvKc(v.vat), csvKc(v.gross)]),
      [],
      ['Zrušení a nedostavení'],
      ['Druh', 'Počet', 'Hodnota Kč'],
      ['Zrušeno', r.cancellations.cancelled.count, csvKc(r.cancellations.cancelled.value)],
      ['Nedostavil se', r.cancellations.noShow.count, csvKc(r.cancellations.noShow.value)],
      ...r.cancellations.reasons.map((x) => [`Důvod: ${x.reason}`, x.count, '']),
      [],
      ['Spropitné'],
      ['Pracovník', 'Počet', 'Kč'],
      ...r.tips.map((t) => [t.name, t.count, csvKc(t.tips)]),
    ]);
  }

  const th = 'text-left px-3 py-2 font-semibold';
  const td = 'px-3 py-2';
  return (
    <section className="space-y-4 mt-8" data-testid="finance-report">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-medium">Finance</h2>
        <button
          onClick={exportAll}
          className="px-3 py-1.5 rounded border border-slate-300 bg-white text-sm"
        >
          Export CSV
        </button>
      </div>
      <div className="grid md:grid-cols-3 gap-4 text-sm">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs uppercase text-slate-500">Tržby</div>
          <div className="text-2xl font-semibold" data-testid="finance-revenue">
            {kc(r.revenueHellers)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs uppercase text-slate-500">Poskytnuté slevy</div>
          <div className="text-2xl font-semibold">{kc(r.discountsHellers)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs uppercase text-slate-500">Spropitné</div>
          <div className="text-2xl font-semibold">{kc(r.tipsHellers)}</div>
        </div>
      </div>
      <div className="grid md:grid-cols-2 gap-4 text-sm">
        <table className="bg-white border border-slate-200 rounded-lg w-full">
          <caption className="text-left font-medium p-2">Podle způsobu platby</caption>
          <thead className="bg-slate-50">
            <tr>
              <th className={th}>Metoda</th>
              <th className={th}>Počet</th>
              <th className={th}>Částka</th>
            </tr>
          </thead>
          <tbody>
            {r.byMethod.length === 0 && (
              <tr>
                <td className={td} colSpan={3}>
                  Žádné platby.
                </td>
              </tr>
            )}
            {r.byMethod.map((m) => (
              <tr key={m.source + m.method} className="border-t border-slate-100">
                <td className={td}>
                  {METODA[m.method] ?? m.method}
                  {m.source === 'payments' ? ' · platba' : ''}
                </td>
                <td className={td}>{m.count}</td>
                <td className={td}>{kc(m.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <table
          className="bg-white border border-slate-200 rounded-lg w-full"
          data-testid="finance-vat"
        >
          <caption className="text-left font-medium p-2">DPH z účtenek</caption>
          <thead className="bg-slate-50">
            <tr>
              <th className={th}>Sazba</th>
              <th className={th}>Základ</th>
              <th className={th}>DPH</th>
            </tr>
          </thead>
          <tbody>
            {r.vat.length === 0 && (
              <tr>
                <td className={td} colSpan={3}>
                  Žádné účtenky.
                </td>
              </tr>
            )}
            {r.vat.map((v) => (
              <tr key={v.rate} className="border-t border-slate-100">
                <td className={td}>{v.rate} %</td>
                <td className={td}>{kc(v.base)}</td>
                <td className={td}>{kc(v.vat)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <table className="bg-white border border-slate-200 rounded-lg w-full">
          <caption className="text-left font-medium p-2">Zrušení a nedostavení</caption>
          <tbody>
            <tr>
              <td className={td}>Zrušeno</td>
              <td className={td}>{r.cancellations.cancelled.count}×</td>
              <td className={td}>{kc(r.cancellations.cancelled.value)}</td>
            </tr>
            <tr className="border-t border-slate-100">
              <td className={td}>Nedostavil se</td>
              <td className={td}>{r.cancellations.noShow.count}×</td>
              <td className={td}>{kc(r.cancellations.noShow.value)}</td>
            </tr>
            {r.cancellations.reasons.map((x) => (
              <tr key={x.reason} className="border-t border-slate-100 text-slate-600">
                <td className={td} colSpan={2}>
                  Důvod: {x.reason}
                </td>
                <td className={td}>{x.count}×</td>
              </tr>
            ))}
          </tbody>
        </table>
        <table className="bg-white border border-slate-200 rounded-lg w-full">
          <caption className="text-left font-medium p-2">Spropitné podle pracovníka</caption>
          <tbody>
            {r.tips.length === 0 && (
              <tr>
                <td className={td}>Žádné spropitné.</td>
              </tr>
            )}
            {r.tips.map((t) => (
              <tr key={t.name} className="border-t border-slate-100">
                <td className={td}>{t.name}</td>
                <td className={td}>{t.count}×</td>
                <td className={td}>{kc(t.tips)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500">
        Provize a výplaty pracovníků najdete v sekci Provize. DPH počítá z cen účtenek (s DPH);
        sleva účtenky se rozpočítá poměrem na položky.
      </p>
    </section>
  );
}
