'use client';

// Recenze od zákazníků: přehled, průměr a skrytí / zveřejnění.

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { NavHeader } from '@/components/NavHeader';
import { ReviewSettingsCard } from './ReviewSettingsCard';
import {
  AdminApiError,
  clearAuth,
  getAccessToken,
  listEmployees,
  listReviews,
  listServices,
  setReviewStatus,
  type AdminReview,
} from '@/lib/api';

const STATUS_LABEL: Record<string, string> = {
  published: 'Zveřejněná',
  pending: 'Čeká na schválení',
  hidden: 'Skrytá',
};

export default function ReviewsPage() {
  const router = useRouter();
  const [reviews, setReviews] = useState<AdminReview[]>([]);
  const [serviceName, setServiceName] = useState<Record<string, string>>({});
  const [employeeName, setEmployeeName] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!getAccessToken()) router.replace('/login');
  }, [router]);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [r, s, e] = await Promise.all([listReviews(), listServices(), listEmployees()]);
      setReviews(r);
      setServiceName(Object.fromEntries(s.map((x) => [x.id, x.name])));
      setEmployeeName(
        Object.fromEntries(e.map((x) => [x.id, x.displayName ?? `${x.firstName} ${x.lastName}`])),
      );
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

  async function toggle(r: AdminReview) {
    try {
      await setReviewStatus(r.id, r.status === 'published' ? 'hidden' : 'published');
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chyba');
    }
  }

  const published = reviews.filter((r) => r.status === 'published');
  const avg = published.length
    ? published.reduce((s, r) => s + r.rating, 0) / published.length
    : null;

  return (
    <div className="min-h-screen flex flex-col">
      <NavHeader />
      <main className="flex-1 p-6 max-w-4xl mx-auto w-full">
        <h2 className="text-2xl font-bold">Recenze</h2>
        <p className="text-sm text-slate-500 mb-4">
          {avg === null
            ? 'Zatím žádná zveřejněná recenze.'
            : `Průměr ${avg.toLocaleString('cs-CZ', { maximumFractionDigits: 1 })} z 5 (${published.length} zveřejněných).`}{' '}
          Zveřejněné recenze se ukazují u služeb ve widgetu.
        </p>

        <ReviewSettingsCard />

        {error && (
          <div className="bg-red-50 border border-red-200 text-red-800 text-sm p-3 rounded mb-4">
            {error}
          </div>
        )}

        <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-left">
              <tr>
                <th className="px-4 py-3 font-semibold">Datum</th>
                <th className="px-4 py-3 font-semibold">Hodnocení</th>
                <th className="px-4 py-3 font-semibold">Komentář</th>
                <th className="px-4 py-3 font-semibold">Služba / pracovník</th>
                <th className="px-4 py-3 font-semibold">Stav</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody>
              {!loading && reviews.length === 0 && (
                <tr>
                  <td colSpan={6} className="text-center py-8 text-slate-500">
                    Žádné recenze.
                  </td>
                </tr>
              )}
              {reviews.map((r) => (
                <tr key={r.id} className="border-b border-slate-100 align-top">
                  <td className="px-4 py-3 whitespace-nowrap">
                    {new Date(r.createdAt).toLocaleDateString('cs-CZ')}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap" aria-label={`${r.rating} z 5`}>
                    {'★'.repeat(r.rating)}
                    <span className="text-slate-300">{'★'.repeat(5 - r.rating)}</span>
                  </td>
                  <td className="px-4 py-3">{r.comment ?? '—'}</td>
                  <td className="px-4 py-3 text-slate-600">
                    {(r.serviceId && serviceName[r.serviceId]) ?? '—'}
                    {r.employeeId && employeeName[r.employeeId]
                      ? ` · ${employeeName[r.employeeId]}`
                      : ''}
                  </td>
                  <td className="px-4 py-3">{STATUS_LABEL[r.status] ?? r.status}</td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <button
                      onClick={() => toggle(r)}
                      className="text-brand-700 hover:underline font-medium"
                    >
                      {r.status === 'published' ? 'Skrýt' : 'Zveřejnit'}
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
