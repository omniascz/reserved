'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { NavHeader } from '@/components/NavHeader';
import {
  AdminApiError,
  clearAuth,
  getAccessToken,
  listCustomers,
  listCustomerTags,
  exportCustomers,
  importCustomers,
  CUSTOMER_TYPE_LABEL,
  type AdminCustomer,
} from '@/lib/api';
import { mapCustomerCsv, toCsv } from '@/lib/csv';

export default function CustomersPage() {
  const router = useRouter();
  const [customers, setCustomers] = useState<AdminCustomer[]>([]);
  const [tags, setTags] = useState<Array<{ tag: string; color: string | null; count: number }>>([]);
  const [search, setSearch] = useState('');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function handleImport(file: File) {
    setError(null);
    setInfo(null);
    try {
      const { rows, columns } = mapCustomerCsv(await file.text());
      if (rows.length === 0) {
        setError('V souboru nejsou žádní zákazníci (chybí hlavička nebo řádky).');
        return;
      }
      if (!rows.some((r) => r.firstName)) {
        setError('V hlavičce chybí sloupec se jménem (Jméno / Jméno a příjmení / Name).');
        return;
      }
      if (
        !window.confirm(
          `Načíst ${rows.length} zákazníků? Rozpoznané sloupce: ${columns.join(', ')}. ` +
            'Existující zákazníci (stejný e-mail nebo telefon) se nezdvojí.',
        )
      )
        return;
      const r = await importCustomers(rows);
      setInfo(
        `Nově ${r.created}, doplněno ${r.updated}, beze změny ${r.skipped}.` +
          (r.errors.length
            ? ` Chyby: ${r.errors
                .slice(0, 5)
                .map((x) => `řádek ${x.row}: ${x.message}`)
                .join('; ')}${r.errors.length > 5 ? '…' : ''}`
            : ''),
      );
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Import se nepovedl.');
    }
  }

  async function handleExport() {
    try {
      const list = await exportCustomers();
      const csv = toCsv([
        [
          'Jméno',
          'Příjmení',
          'E-mail',
          'Telefon',
          'Datum narození',
          'Typ',
          'Souhlas s nabídkami',
          'Návštěv',
          'Poslední návštěva',
          'Založen',
        ],
        ...list.map((c) => [
          c.firstName,
          c.lastName,
          c.email,
          c.phone,
          c.dateOfBirth ? c.dateOfBirth.slice(0, 10) : '',
          CUSTOMER_TYPE_LABEL[c.customerType] ?? c.customerType,
          c.marketingOptIn ? 'ano' : 'ne',
          c.visits,
          c.lastVisitAt ? new Date(c.lastVisitAt).toLocaleDateString('cs-CZ') : '',
          new Date(c.createdAt).toLocaleDateString('cs-CZ'),
        ]),
      ]);
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `zakaznici-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export se nepovedl.');
    }
  }

  useEffect(() => {
    if (!getAccessToken()) router.replace('/login');
  }, [router]);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [list, tagList] = await Promise.all([
        listCustomers({ search, tag: selectedTag ?? undefined }),
        listCustomerTags(),
      ]);
      setCustomers(list);
      setTags(tagList);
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
  }, [search, selectedTag, router]);

  useEffect(() => {
    const t = setTimeout(reload, 200);
    return () => clearTimeout(t);
  }, [reload]);

  return (
    <div className="min-h-screen flex flex-col">
      <NavHeader />
      <main className="flex-1 p-6">
        <div className="mb-4 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-2xl font-bold">Zákazníci</h2>
            <p className="text-sm text-slate-500">
              {loading ? 'Načítám…' : `${customers.length} záznamů`}
            </p>
          </div>
          <input
            type="search"
            placeholder="Hledat — jméno, email, telefon…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="px-3 py-2 border border-slate-300 rounded-lg w-72 focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
          <div className="flex gap-2">
            <label className="px-3 py-2 border border-slate-300 rounded-lg text-sm font-medium cursor-pointer hover:bg-slate-50">
              Import CSV
              <input
                type="file"
                accept=".csv,text/csv"
                className="sr-only"
                aria-label="Soubor CSV se zákazníky"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void handleImport(f);
                }}
              />
            </label>
            <button
              type="button"
              onClick={handleExport}
              className="px-3 py-2 border border-slate-300 rounded-lg text-sm font-medium hover:bg-slate-50"
            >
              Export CSV
            </button>
          </div>
        </div>
        {info && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm p-3 rounded mb-4">
            {info}
          </div>
        )}

        {tags.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-4">
            <button
              onClick={() => setSelectedTag(null)}
              className={`px-3 py-1 rounded-full text-xs ${
                !selectedTag
                  ? 'bg-slate-900 text-white'
                  : 'bg-white border border-slate-300 hover:bg-slate-100'
              }`}
            >
              Všichni
            </button>
            {tags.map((t) => (
              <button
                key={t.tag}
                onClick={() => setSelectedTag(t.tag)}
                className={`px-3 py-1 rounded-full text-xs flex items-center gap-1.5 ${
                  selectedTag === t.tag
                    ? 'bg-slate-900 text-white'
                    : 'bg-white border border-slate-300 hover:bg-slate-100'
                }`}
              >
                {t.color && (
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ backgroundColor: t.color }}
                    aria-hidden="true"
                  />
                )}
                {t.tag} <span className="text-slate-400">({t.count})</span>
              </button>
            ))}
          </div>
        )}

        {error && (
          <div className="bg-red-50 border border-red-200 text-red-800 text-sm p-3 rounded mb-4">
            {error}
          </div>
        )}

        <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="text-left px-4 py-3 font-semibold">Jméno</th>
                <th className="text-left px-4 py-3 font-semibold">Email</th>
                <th className="text-left px-4 py-3 font-semibold">Telefon</th>
                <th className="text-left px-4 py-3 font-semibold">Typ</th>
                <th className="text-left px-4 py-3 font-semibold">Přidán</th>
              </tr>
            </thead>
            <tbody>
              {customers.length === 0 && !loading && (
                <tr>
                  <td colSpan={5} className="text-center py-8 text-slate-500">
                    Žádní zákazníci. Po první rezervaci se zde objeví automaticky.
                  </td>
                </tr>
              )}
              {customers.map((c) => (
                <tr key={c.id} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className="px-4 py-3">
                    <Link
                      href={`/customers/${c.id}`}
                      className="font-medium text-brand-700 hover:underline"
                    >
                      {c.firstName} {c.lastName}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{c.email}</td>
                  <td className="px-4 py-3 text-slate-600">{c.phone ?? '—'}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                        c.customerType === 'vip'
                          ? 'bg-amber-100 text-amber-800'
                          : c.customerType === 'corporate'
                            ? 'bg-blue-100 text-blue-800'
                            : c.customerType === 'risky' || c.customerType === 'blocked'
                              ? 'bg-red-100 text-red-800'
                              : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {CUSTOMER_TYPE_LABEL[c.customerType] ?? c.customerType}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-500">
                    {new Date(c.createdAt).toLocaleDateString('cs-CZ')}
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
