'use client';

// Provize: kolik procent z dokončených rezervací patří kterému pracovníkovi
// (výchozí % + výjimky pro jednotlivé služby), přehled za měsíc a výplaty.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { NavHeader } from '@/components/NavHeader';
import {
  AdminApiError,
  clearAuth,
  deleteCommissionRule,
  generatePayouts,
  getAccessToken,
  getPayoutReport,
  listCommissionRules,
  listEmployees,
  listPayouts,
  listServices,
  markPayoutPaid,
  setCommissionRule,
  type AdminEmployee,
  type AdminService,
  type CommissionRule,
  type Payout,
  type PayoutReport,
} from '@/lib/api';

const czk = (h: number) =>
  (h / 100).toLocaleString('cs-CZ', { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + ' Kč';

function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const from = new Date(y, m - 1, 1, 0, 0, 0);
  const to = new Date(y, m, 0, 23, 59, 59);
  return { from: from.toISOString(), to: to.toISOString() };
}

const field = 'border border-slate-300 rounded px-2 py-1';

export default function CommissionsPage() {
  const router = useRouter();
  const [employees, setEmployees] = useState<AdminEmployee[]>([]);
  const [services, setServices] = useState<AdminService[]>([]);
  const [rules, setRules] = useState<Record<string, CommissionRule[]>>({});
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [report, setReport] = useState<PayoutReport | null>(null);
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, { serviceId: string; percent: string }>>({});

  useEffect(() => {
    if (!getAccessToken()) router.replace('/login');
  }, [router]);

  const fail = useCallback(
    (e: unknown) => {
      if (e instanceof AdminApiError && e.status === 401) {
        clearAuth();
        router.replace('/login');
        return;
      }
      setInfo(null);
      setError(e instanceof Error ? e.message : 'Akce se nepovedla.');
    },
    [router],
  );

  const loadRules = useCallback(async (emps: AdminEmployee[]) => {
    const pairs = await Promise.all(
      emps.map(async (e) => [e.id, await listCommissionRules(e.id)] as const),
    );
    setRules(Object.fromEntries(pairs));
  }, []);

  useEffect(() => {
    Promise.all([listEmployees(), listServices(), listPayouts()])
      .then(async ([emps, svcs, pays]) => {
        setEmployees(emps);
        setServices(svcs);
        setPayouts(pays);
        await loadRules(emps);
      })
      .catch(fail);
  }, [fail, loadRules]);

  useEffect(() => {
    const { from, to } = monthRange(month);
    getPayoutReport(from, to).then(setReport).catch(fail);
  }, [month, fail]);

  const serviceName = useMemo(() => new Map(services.map((s) => [s.id, s.name])), [services]);

  async function saveRule(employeeId: string, serviceId: string | null, percent: string) {
    const n = Number(percent);
    if (!Number.isInteger(n) || n < 0 || n > 100) {
      setError('Provize musí být celé číslo 0–100 %.');
      return;
    }
    try {
      await setCommissionRule(employeeId, { serviceId, commissionPercent: n });
      setError(null);
      setInfo('Provize uložena.');
      await loadRules(employees);
    } catch (e) {
      fail(e);
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <NavHeader />
      <main className="flex-1 p-6 max-w-5xl mx-auto w-full space-y-6">
        <div>
          <h2 className="text-2xl font-bold">Provize</h2>
          <p className="text-sm text-slate-500">
            Podíl pracovníka z ceny dokončených rezervací. Výjimka pro službu má přednost před
            výchozím procentem.
          </p>
        </div>
        {error && (
          <div className="bg-red-50 border border-red-200 text-red-800 text-sm p-3 rounded">
            {error}
          </div>
        )}
        {info && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm p-3 rounded">
            {info}
          </div>
        )}

        <section className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 space-y-4 text-sm">
          <h3 className="font-semibold">Nastavení provizí</h3>
          {employees.map((emp) => {
            const name = emp.displayName || `${emp.firstName} ${emp.lastName}`;
            const list = rules[emp.id] ?? [];
            const def = list.find((r) => r.serviceId === null);
            const draft = drafts[emp.id] ?? { serviceId: '', percent: '' };
            return (
              <div
                key={emp.id}
                className="border-t border-slate-100 pt-3"
                data-testid={`emp-${emp.id}`}
              >
                <div className="flex items-center gap-3 flex-wrap">
                  <span className="font-medium w-40">{name}</span>
                  <label className="flex items-center gap-2">
                    Výchozí
                    <input
                      aria-label={`${name} – výchozí provize %`}
                      type="number"
                      min={0}
                      max={100}
                      defaultValue={def?.commissionPercent ?? ''}
                      key={def?.commissionPercent ?? 'none'}
                      onBlur={(e) =>
                        e.target.value !== String(def?.commissionPercent ?? '') &&
                        e.target.value !== '' &&
                        saveRule(emp.id, null, e.target.value)
                      }
                      className={`${field} w-20`}
                    />
                    %
                  </label>
                </div>
                <ul className="mt-2 ml-40 space-y-1">
                  {list
                    .filter((r) => r.serviceId !== null)
                    .map((r) => (
                      <li key={r.id} className="flex items-center gap-3">
                        <span>
                          {serviceName.get(r.serviceId!) ?? 'Služba'}: {r.commissionPercent} %
                        </span>
                        <button
                          type="button"
                          className="text-red-700 hover:underline"
                          onClick={async () => {
                            try {
                              await deleteCommissionRule(r.id);
                              await loadRules(employees);
                            } catch (e) {
                              fail(e);
                            }
                          }}
                        >
                          Smazat
                        </button>
                      </li>
                    ))}
                  <li className="flex items-center gap-2">
                    <select
                      aria-label={`${name} – služba pro výjimku`}
                      value={draft.serviceId}
                      onChange={(e) =>
                        setDrafts({ ...drafts, [emp.id]: { ...draft, serviceId: e.target.value } })
                      }
                      className={field}
                    >
                      <option value="">Výjimka pro službu…</option>
                      {services.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                    <input
                      aria-label={`${name} – provize výjimky %`}
                      type="number"
                      min={0}
                      max={100}
                      value={draft.percent}
                      onChange={(e) =>
                        setDrafts({ ...drafts, [emp.id]: { ...draft, percent: e.target.value } })
                      }
                      className={`${field} w-20`}
                    />
                    %
                    <button
                      type="button"
                      disabled={!draft.serviceId || draft.percent === ''}
                      onClick={async () => {
                        await saveRule(emp.id, draft.serviceId, draft.percent);
                        setDrafts({ ...drafts, [emp.id]: { serviceId: '', percent: '' } });
                      }}
                      className="text-brand-700 hover:underline font-medium disabled:opacity-40"
                    >
                      Přidat
                    </button>
                  </li>
                </ul>
              </div>
            );
          })}
        </section>

        <section className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 space-y-3 text-sm">
          <div className="flex items-center gap-3 flex-wrap">
            <h3 className="font-semibold">Přehled za měsíc</h3>
            <input
              aria-label="Měsíc přehledu"
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className={field}
            />
            <button
              type="button"
              onClick={async () => {
                const { from, to } = monthRange(month);
                try {
                  const r = await generatePayouts(from, to);
                  setError(null);
                  setInfo(`Vytvořeno výplat: ${r.generated}.`);
                  setPayouts(await listPayouts());
                } catch (e) {
                  fail(e);
                }
              }}
              className="ml-auto bg-brand-600 hover:bg-brand-700 text-white font-semibold px-4 py-1.5 rounded"
            >
              Vytvořit výplaty za měsíc
            </button>
          </div>
          <table className="w-full" data-testid="commission-report">
            <thead className="text-left text-slate-500">
              <tr>
                <th className="py-1">Pracovník</th>
                <th>Rezervací</th>
                <th>Tržba</th>
                <th>Provize</th>
              </tr>
            </thead>
            <tbody>
              {report?.lines.map((l) => (
                <tr key={l.employeeId} className="border-t border-slate-100">
                  <td className="py-1">{l.employeeName}</td>
                  <td>{l.bookingsCount}</td>
                  <td>{czk(l.grossHellers)}</td>
                  <td>{czk(l.commissionHellers)}</td>
                </tr>
              ))}
              {report && report.lines.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-3 text-slate-500">
                    V tomto měsíci nejsou dokončené rezervace.
                  </td>
                </tr>
              )}
            </tbody>
            {report && report.lines.length > 0 && (
              <tfoot className="font-semibold border-t border-slate-200">
                <tr>
                  <td className="py-1">Celkem</td>
                  <td>{report.totals.bookingsCount}</td>
                  <td>{czk(report.totals.grossHellers)}</td>
                  <td>{czk(report.totals.commissionHellers)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </section>

        <section className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 text-sm">
          <h3 className="font-semibold mb-2">Výplaty</h3>
          <table className="w-full" data-testid="payouts">
            <thead className="text-left text-slate-500">
              <tr>
                <th className="py-1">Pracovník</th>
                <th>Období</th>
                <th>Provize</th>
                <th>Stav</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {payouts.map((p) => (
                <tr key={p.id} className="border-t border-slate-100">
                  <td className="py-1">{p.employeeName}</td>
                  <td>
                    {new Date(p.periodFrom).toLocaleDateString('cs-CZ')} –{' '}
                    {new Date(p.periodTo).toLocaleDateString('cs-CZ')}
                  </td>
                  <td>{czk(p.commissionHellers)}</td>
                  <td>{p.status === 'paid' ? 'Vyplaceno' : 'K výplatě'}</td>
                  <td className="text-right">
                    {p.status !== 'paid' && (
                      <button
                        type="button"
                        className="text-brand-700 hover:underline font-medium"
                        onClick={async () => {
                          try {
                            await markPayoutPaid(p.id);
                            setPayouts(await listPayouts());
                          } catch (e) {
                            fail(e);
                          }
                        }}
                      >
                        Označit vyplaceno
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {payouts.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-3 text-slate-500">
                    Zatím žádné výplaty.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      </main>
    </div>
  );
}
