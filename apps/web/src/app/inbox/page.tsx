'use client';

// Schránka: zprávy z kontaktního formuláře na webu salonu. Odpověď e-mailem / telefonem.

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { NavHeader } from '@/components/NavHeader';
import {
  AdminApiError,
  clearAuth,
  getAccessToken,
  listContactMessages,
  setContactMessageStatus,
  type ContactMessage,
} from '@/lib/api';

export default function InboxPage() {
  const router = useRouter();
  const [all, setAll] = useState(false);
  const [msgs, setMsgs] = useState<ContactMessage[]>([]);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setMsgs(await listContactMessages(all));
    } catch (e) {
      if (e instanceof AdminApiError && e.status === 401) {
        clearAuth();
        router.replace('/login');
        return;
      }
      setError(e instanceof Error ? e.message : 'Chyba');
    }
  }, [all, router]);

  useEffect(() => {
    if (!getAccessToken()) {
      router.replace('/login');
      return;
    }
    void reload();
  }, [reload, router]);

  async function mark(m: ContactMessage) {
    try {
      await setContactMessageStatus(m.id, m.status === 'new' ? 'done' : 'new');
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chyba');
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <NavHeader />
      <main className="flex-1 p-6 max-w-3xl mx-auto w-full space-y-4">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold">Schránka</h2>
            <p className="text-sm text-slate-500">Zprávy z kontaktního formuláře na vašem webu.</p>
          </div>
          <label className="text-sm flex items-center gap-2">
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />i
            vyřízené
          </label>
        </div>
        {error && (
          <div className="bg-red-50 border border-red-200 text-red-800 text-sm p-3 rounded">
            {error}
          </div>
        )}
        <div className="space-y-3" data-testid="inbox">
          {msgs.length === 0 && <p className="text-sm text-slate-500">Žádné nové zprávy.</p>}
          {msgs.map((m) => (
            <article
              key={m.id}
              className="bg-white border border-slate-200 rounded-lg p-4 text-sm space-y-2"
            >
              <div className="flex justify-between gap-3">
                <div>
                  <span className="font-medium">{m.name}</span>{' '}
                  {m.status === 'done' && <span className="text-slate-400">(vyřízeno)</span>}
                  <div className="text-slate-500 space-x-3">
                    {m.email && (
                      <a className="text-brand-700 hover:underline" href={`mailto:${m.email}`}>
                        {m.email}
                      </a>
                    )}
                    {m.phone && (
                      <a className="text-brand-700 hover:underline" href={`tel:${m.phone}`}>
                        {m.phone}
                      </a>
                    )}
                  </div>
                </div>
                <div className="text-slate-400 whitespace-nowrap">
                  {new Date(m.createdAt).toLocaleString('cs-CZ')}
                </div>
              </div>
              <p className="whitespace-pre-line">{m.message}</p>
              <button
                onClick={() => mark(m)}
                className="text-brand-700 hover:underline font-medium"
              >
                {m.status === 'new' ? 'Vyřízeno' : 'Vrátit mezi nové'}
              </button>
            </article>
          ))}
        </div>
      </main>
    </div>
  );
}
