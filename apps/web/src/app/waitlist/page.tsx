'use client';

// Čekací listina 1:1 služeb: kdo čeká na uvolněný termín v konkrétní den.
// Zprávu o uvolnění posílá worker automaticky; tady se záznamy jen vyřizují.

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { NavHeader } from '@/components/NavHeader';
import {
  AdminApiError,
  clearAuth,
  getAccessToken,
  listEmployees,
  listServices,
  listWaitlist,
  updateWaitlistEntry,
  type WaitlistEntry,
} from '@/lib/api';

const STATUS: Record<string, string> = {
  waiting: 'Čeká',
  notified: 'Poslána zpráva o uvolnění',
  booked: 'Objednán',
  cancelled: 'Zrušeno',
};

export default function WaitlistPage() {
  const router = useRouter();
  const [rows, setRows] = useState<WaitlistEntry[]>([]);
  const [serviceName, setServiceName] = useState<Record<string, string>>({});
  const [employeeName, setEmployeeName] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!getAccessToken()) router.replace('/login');
  }, [router]);

  const reload = useCallback(async () => {
    try {
      const [w, s, e] = await Promise.all([listWaitlist(), listServices(), listEmployees()]);
      setRows(w);
      setServiceName(Object.fromEntries(s.map((x) => [x.id, x.name])));
      setEmployeeName(
        Object.fromEntries(e.map((x) => [x.id, x.displayName ?? `${x.firstName} ${x.lastName}`])),
      );
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        clearAuth();
        router.replace('/login');
      } else setError(err instanceof Error ? err.message : 'Chyba');
    }
  }, [router]);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function setStatus(id: string, status: 'booked' | 'cancelled') {
    try {
      await updateWaitlistEntry(id, status);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chyba');
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <NavHeader />
      <main className="flex-1 p-6 max-w-5xl mx-auto w-full">
        <h2 className="text-2xl font-bold">Čekací listina</h2>
        <p className="text-sm text-slate-500 mb-4">
          Zákazníci se zapisují ve widgetu u dne bez volného termínu. Když se v ten den rezervace
          zruší, dostanou automaticky zprávu s odkazem.
        </p>
        {error && (
          <div className="bg-red-50 border border-red-200 text-red-800 text-sm p-3 rounded mb-4">
            {error}
          </div>
        )}
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
          <table className="w-full text-sm" data-testid="waitlist-table">
            <thead className="bg-slate-50 border-b border-slate-200 text-left">
              <tr>
                <th className="px-4 py-3 font-semibold">Den</th>
                <th className="px-4 py-3 font-semibold">Zákazník</th>
                <th className="px-4 py-3 font-semibold">Služba / pracovník</th>
                <th className="px-4 py-3 font-semibold">Stav</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                    Nikdo nečeká.
                  </td>
                </tr>
              )}
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-slate-100">
                  <td className="px-4 py-3">
                    {new Date(r.desiredDate).toLocaleDateString('cs-CZ')}
                  </td>
                  <td className="px-4 py-3">
                    {r.customerName}
                    <span className="block text-slate-500">
                      {r.customerEmail ?? r.customerPhone}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {serviceName[r.serviceId] ?? '—'}
                    <span className="block text-slate-500">
                      {r.employeeId ? (employeeName[r.employeeId] ?? '—') : 'kdokoli'}
                    </span>
                  </td>
                  <td className="px-4 py-3">{STATUS[r.status] ?? r.status}</td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <button
                      onClick={() => setStatus(r.id, 'booked')}
                      className="text-emerald-700 hover:underline mr-3"
                    >
                      Objednán
                    </button>
                    <button
                      onClick={() => setStatus(r.id, 'cancelled')}
                      className="text-red-600 hover:underline"
                    >
                      Odebrat
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </main>
    </div>
  );
}
