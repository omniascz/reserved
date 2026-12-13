'use client';

// Slevové kódy pro online rezervace ve widgetu.

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { NavHeader } from '@/components/NavHeader';
import {
  AdminApiError,
  clearAuth,
  createPromoCode,
  getAccessToken,
  listPromoCodes,
  listServices,
  setPromoCodeActive,
  type AdminService,
  type PromoCode,
} from '@/lib/api';

export default function PromoCodesPage() {
  const router = useRouter();
  const [rows, setRows] = useState<PromoCode[]>([]);
  const [services, setServices] = useState<AdminService[]>([]);
  const [code, setCode] = useState('');
  const [amount, setAmount] = useState('10');
  const [unit, setUnit] = useState<'%' | 'Kč'>('%');
  const [validUntil, setValidUntil] = useState('');
  const [maxUses, setMaxUses] = useState('');
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!getAccessToken()) router.replace('/login');
  }, [router]);

  const reload = useCallback(async () => {
    try {
      const [p, s] = await Promise.all([listPromoCodes(), listServices()]);
      setRows(p);
      setServices(s);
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

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const n = Number(amount);
    try {
      await createPromoCode({
        code: code.trim(),
        ...(unit === '%' ? { discountPercent: n } : { discountHellers: Math.round(n * 100) }),
        validUntil: validUntil || null,
        maxUses: maxUses ? Number(maxUses) : null,
        serviceIds,
      });
      setCode('');
      setServiceIds([]);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chyba');
    }
  }

  const sleva = (p: PromoCode) =>
    p.discountPercent
      ? `−${p.discountPercent} %`
      : `−${((p.discountHellers ?? 0) / 100).toLocaleString('cs-CZ')} Kč`;

  return (
    <div className="min-h-screen flex flex-col">
      <NavHeader />
      <main className="flex-1 p-6 max-w-5xl mx-auto w-full space-y-4">
        <div>
          <h2 className="text-2xl font-bold">Slevové kódy</h2>
          <p className="text-sm text-slate-500">
            Zákazník kód zadá v rezervačním widgetu. Automatické slevy (last-minute, early bird)
            nastavíte v Pravidlech; slevy se nesčítají.
          </p>
        </div>
        {error && (
          <div className="bg-red-50 border border-red-200 text-red-800 text-sm p-3 rounded">
            {error}
          </div>
        )}
        <form
          onSubmit={create}
          className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap gap-3 items-end text-sm"
        >
          <label className="flex flex-col">
            Kód
            <input
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="VANOCE20"
              className="border border-slate-300 rounded px-2 py-1 uppercase"
            />
          </label>
          <label className="flex flex-col">
            Sleva
            <span className="flex gap-1">
              <input
                type="number"
                min="1"
                required
                aria-label="Výše slevy"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-20 border border-slate-300 rounded px-2 py-1"
              />
              <select
                aria-label="Jednotka slevy"
                value={unit}
                onChange={(e) => setUnit(e.target.value as '%' | 'Kč')}
                className="border border-slate-300 rounded px-2 py-1"
              >
                <option>%</option>
                <option>Kč</option>
              </select>
            </span>
          </label>
          <label className="flex flex-col">
            Platí do
            <input
              type="date"
              value={validUntil}
              onChange={(e) => setValidUntil(e.target.value)}
              className="border border-slate-300 rounded px-2 py-1"
            />
          </label>
          <label className="flex flex-col">
            Max. použití
            <input
              type="number"
              min="1"
              value={maxUses}
              onChange={(e) => setMaxUses(e.target.value)}
              placeholder="neomezeně"
              className="w-28 border border-slate-300 rounded px-2 py-1"
            />
          </label>
          <label className="flex flex-col">
            Jen pro služby
            <select
              multiple
              aria-label="Jen pro služby"
              value={serviceIds}
              onChange={(e) =>
                setServiceIds(Array.from(e.target.selectedOptions).map((o) => o.value))
              }
              className="border border-slate-300 rounded px-2 py-1 h-20"
            >
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="px-4 py-2 rounded bg-slate-800 text-white font-semibold">
            Vytvořit kód
          </button>
        </form>
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <table className="w-full text-sm" data-testid="promo-table">
            <thead className="bg-slate-50 border-b border-slate-200 text-left">
              <tr>
                <th className="px-4 py-2">Kód</th>
                <th className="px-4 py-2">Sleva</th>
                <th className="px-4 py-2">Platnost</th>
                <th className="px-4 py-2">Použito</th>
                <th className="px-4 py-2">Stav</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-slate-400">
                    Zatím žádné kódy.
                  </td>
                </tr>
              )}
              {rows.map((p) => (
                <tr key={p.id} className="border-b border-slate-100">
                  <td className="px-4 py-2 font-mono">{p.code}</td>
                  <td className="px-4 py-2">{sleva(p)}</td>
                  <td className="px-4 py-2">
                    {p.validUntil
                      ? `do ${new Date(p.validUntil).toLocaleDateString('cs-CZ')}`
                      : 'bez omezení'}
                  </td>
                  <td className="px-4 py-2">
                    {p.usedCount}
                    {p.maxUses ? ` / ${p.maxUses}` : ''}
                  </td>
                  <td className="px-4 py-2">{p.isActive ? 'Aktivní' : 'Vypnutý'}</td>
                  <td className="px-4 py-2 text-right">
                    <button
                      onClick={() => setPromoCodeActive(p.id, !p.isActive).then(reload)}
                      className="text-brand-700 hover:underline"
                    >
                      {p.isActive ? 'Vypnout' : 'Zapnout'}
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
