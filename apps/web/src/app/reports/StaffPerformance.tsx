'use client';

// Výkon holičů za zvolené období + odeslání přehledu holiči e-mailem.

import { useEffect, useState } from 'react';
import { getStaffPerformance, sendStaffPerformance, type StaffPerformanceRow } from '@/lib/api';

const kc = (h: number) => `${(h / 100).toLocaleString('cs-CZ')} Kč`;

export function StaffPerformance({ from, to }: { from: string; to: string }) {
  const [rows, setRows] = useState<StaffPerformanceRow[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    getStaffPerformance({ from, to })
      .then(setRows)
      .catch((e) => setMsg(e instanceof Error ? e.message : 'Report se nenačetl.'));
  }, [from, to]);

  if (!rows) return msg ? <p className="text-red-700 text-sm">{msg}</p> : null;
  return (
    <section
      className="bg-white rounded-xl shadow-sm border border-slate-200 p-5 mt-6 overflow-x-auto"
      data-testid="staff-performance"
    >
      <h3 className="font-semibold mb-3">Výkon holičů</h3>
      {msg && <p className="text-sm mb-2">{msg}</p>}
      <table className="w-full text-sm">
        <thead className="text-left border-b border-slate-200">
          <tr>
            <th className="py-2">Holič</th>
            <th>Návštěvy</th>
            <th>Nepřišli</th>
            <th>Tržba</th>
            <th>Prům. útrata</th>
            <th>Hodin</th>
            <th>Noví / vrací se</th>
            <th>Další termín</th>
            <th>Hodnocení</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.employeeId} className="border-b border-slate-100">
              <td className="py-2 font-medium">{r.name}</td>
              <td>
                {r.completed} / {r.bookings}
              </td>
              <td>{r.noShow}</td>
              <td>{kc(r.revenueHellers)}</td>
              <td>{kc(r.avgTicketHellers)}</td>
              <td>
                {(r.workedMinutes / 60).toLocaleString('cs-CZ', { maximumFractionDigits: 1 })}
              </td>
              <td>
                {r.newClients} / {r.returningClients}
              </td>
              <td>{r.rebookRate} %</td>
              <td>{r.rating !== null ? `${r.rating} ★ (${r.reviewCount})` : '—'}</td>
              <td>
                <button
                  type="button"
                  disabled={!r.email}
                  title={r.email ? `Poslat na ${r.email}` : 'Pracovník nemá e-mail'}
                  className="text-brand-700 hover:underline disabled:text-slate-400"
                  onClick={async () => {
                    try {
                      const res = await sendStaffPerformance(r.employeeId, { from, to });
                      setMsg(`Přehled odeslán na ${res.sentTo}.`);
                    } catch (e) {
                      setMsg(e instanceof Error ? e.message : 'Odeslání selhalo.');
                    }
                  }}
                >
                  Poslat holiči
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
