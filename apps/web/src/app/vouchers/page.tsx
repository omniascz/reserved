'use client';

// Dárkové poukazy: vydání, uplatnění podle kódu, zrušení.

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { NavHeader } from '@/components/NavHeader';
import {
  AdminApiError,
  cancelVoucher,
  clearAuth,
  getAccessToken,
  issueVoucher,
  listVouchers,
  redeemVoucher,
  type AdminVoucher,
  getTenantSlug,
} from '@/lib/api';

const STATUS_LABEL: Record<string, string> = {
  active: 'Platný',
  redeemed: 'Vyčerpaný',
  cancelled: 'Zrušený',
  pending_payment: 'Čeká na zaplacení',
};

const kc = (h: number) => `${(h / 100).toLocaleString('cs-CZ')} Kč`;
const input = 'px-3 py-2 border border-slate-300 rounded-lg';
const btn = 'bg-brand-600 hover:bg-brand-700 text-white px-4 py-2 rounded font-medium';

export default function VouchersPage() {
  // Slug salonu z localStorage až po načtení v prohlížeči (jinak nesoulad SSR/klient).
  const [shopSlug, setShopSlug] = useState('');
  useEffect(() => setShopSlug(getTenantSlug() ?? ''), []);
  const router = useRouter();
  const [vouchers, setVouchers] = useState<AdminVoucher[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [issue, setIssue] = useState({ value: 500, validUntil: '', recipientName: '', note: '' });
  const [redeem, setRedeem] = useState({ code: '', amount: 0 });

  useEffect(() => {
    if (!getAccessToken()) router.replace('/login');
  }, [router]);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setVouchers(await listVouchers());
    } catch (e) {
      if (e instanceof AdminApiError && e.status === 401) {
        clearAuth();
        router.replace('/login');
      } else {
        setError(e instanceof Error ? e.message : 'Chyba');
      }
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    reload();
  }, [reload]);

  async function run(action: () => Promise<string>) {
    setError(null);
    setInfo(null);
    try {
      setInfo(await action());
      await reload();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chyba');
      return false;
    }
  }

  async function handleIssue(e: React.FormEvent) {
    e.preventDefault();
    const ok = await run(async () => {
      const v = await issueVoucher({
        valueHellers: Math.round(issue.value * 100),
        // Platnost do konce zvoleného dne.
        validUntilIso: issue.validUntil
          ? new Date(`${issue.validUntil}T23:59:59`).toISOString()
          : null,
        recipientName: issue.recipientName || null,
        note: issue.note || null,
      });
      return `Poukaz vydán, kód ${v.code} na ${kc(v.initialValueHellers)}.`;
    });
    if (ok) setIssue({ value: 500, validUntil: '', recipientName: '', note: '' });
  }

  async function handleRedeem(e: React.FormEvent) {
    e.preventDefault();
    const ok = await run(async () => {
      const r = await redeemVoucher({
        code: redeem.code.trim().toUpperCase(),
        amountHellers: Math.round(redeem.amount * 100),
      });
      return `Uplatněno. Na poukazu zbývá ${kc(r.remainingValueHellers)}.`;
    });
    if (ok) setRedeem({ code: '', amount: 0 });
  }

  async function handleCancel(v: AdminVoucher) {
    if (!confirm(`Zrušit poukaz ${v.code}? Zbylá hodnota propadne.`)) return;
    await run(async () => {
      await cancelVoucher(v.id);
      return `Poukaz ${v.code} zrušen.`;
    });
  }

  return (
    <div className="min-h-screen flex flex-col">
      <NavHeader />
      <main className="flex-1 p-6 max-w-5xl mx-auto w-full">
        <h2 className="text-2xl font-bold mb-2">Dárkové poukazy</h2>
        <p className="text-sm text-slate-600 mb-4" data-testid="voucher-shop-link">
          Online prodej poukazů (dejte odkaz na web nebo Instagram):{' '}
          <a
            href={`${process.env.NEXT_PUBLIC_WIDGET_URL ?? 'http://localhost:4004'}/${shopSlug}/poukaz`}
            target="_blank"
            rel="noreferrer"
            className="text-brand-700 underline break-all"
          >
            {`${process.env.NEXT_PUBLIC_WIDGET_URL ?? 'http://localhost:4004'}/${shopSlug}/poukaz`}
          </a>
          . Platí se přes zapnutou online platební bránu; po zaplacení poukaz přijde e-mailem.
        </p>

        {error && (
          <div className="bg-red-50 border border-red-200 text-red-800 text-sm p-3 rounded mb-4">
            {error}
          </div>
        )}
        {info && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm p-3 rounded mb-4">
            {info}
          </div>
        )}

        <div className="grid md:grid-cols-2 gap-4 mb-6">
          <form
            onSubmit={handleIssue}
            className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 space-y-2"
          >
            <h3 className="font-semibold">Vydat poukaz</h3>
            <label className="block text-sm">
              Hodnota (Kč)
              <input
                type="number"
                min={1}
                required
                value={issue.value}
                onChange={(e) => setIssue({ ...issue, value: Number(e.target.value) || 0 })}
                className={`${input} w-full mt-1`}
              />
            </label>
            <label className="block text-sm">
              Platí do (nepovinné)
              <input
                type="date"
                value={issue.validUntil}
                onChange={(e) => setIssue({ ...issue, validUntil: e.target.value })}
                className={`${input} w-full mt-1`}
              />
            </label>
            <input
              placeholder="Pro koho (nepovinné)"
              value={issue.recipientName}
              onChange={(e) => setIssue({ ...issue, recipientName: e.target.value })}
              className={`${input} w-full`}
            />
            <input
              placeholder="Poznámka (nepovinné)"
              value={issue.note}
              onChange={(e) => setIssue({ ...issue, note: e.target.value })}
              className={`${input} w-full`}
            />
            <button type="submit" className={btn}>
              Vydat
            </button>
          </form>

          <form
            onSubmit={handleRedeem}
            className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 space-y-2"
          >
            <h3 className="font-semibold">Uplatnit poukaz</h3>
            <label className="block text-sm">
              Kód
              <input
                required
                value={redeem.code}
                onChange={(e) => setRedeem({ ...redeem, code: e.target.value })}
                className={`${input} w-full mt-1 font-mono uppercase`}
              />
            </label>
            <label className="block text-sm">
              Částka (Kč)
              <input
                type="number"
                min={1}
                required
                value={redeem.amount || ''}
                onChange={(e) => setRedeem({ ...redeem, amount: Number(e.target.value) || 0 })}
                className={`${input} w-full mt-1`}
              />
            </label>
            <button type="submit" className={btn}>
              Uplatnit
            </button>
          </form>
        </div>

        <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-left">
              <tr>
                <th className="px-4 py-3 font-semibold">Kód</th>
                <th className="px-4 py-3 font-semibold">Hodnota</th>
                <th className="px-4 py-3 font-semibold">Zbývá</th>
                <th className="px-4 py-3 font-semibold">Platí do</th>
                <th className="px-4 py-3 font-semibold">Pro</th>
                <th className="px-4 py-3 font-semibold">Stav</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody>
              {!loading && vouchers.length === 0 && (
                <tr>
                  <td colSpan={7} className="text-center py-8 text-slate-500">
                    Zatím žádný poukaz.
                  </td>
                </tr>
              )}
              {vouchers.map((v) => (
                <tr key={v.id} className="border-b border-slate-100">
                  <td className="px-4 py-3 font-mono">{v.code}</td>
                  <td className="px-4 py-3">{kc(v.initialValueHellers)}</td>
                  <td className="px-4 py-3">{kc(v.remainingValueHellers)}</td>
                  <td className="px-4 py-3">
                    {v.validUntil ? new Date(v.validUntil).toLocaleDateString('cs-CZ') : '—'}
                  </td>
                  <td className="px-4 py-3">{v.recipientName ?? '—'}</td>
                  <td className="px-4 py-3">{STATUS_LABEL[v.status] ?? v.status}</td>
                  <td className="px-4 py-3 text-right">
                    {v.status === 'active' && (
                      <button
                        onClick={() => handleCancel(v)}
                        className="text-red-600 hover:text-red-800"
                      >
                        Zrušit
                      </button>
                    )}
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
