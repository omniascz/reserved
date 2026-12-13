'use client';

// Úprava textů e-mailů zákazníkům (potvrzení, připomínka, přesun, zrušení).

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { NavHeader } from '@/components/NavHeader';
import {
  AdminApiError,
  clearAuth,
  getAccessToken,
  getMessageTemplates,
  setMessageTemplate,
  type MessageTemplates,
} from '@/lib/api';

const NAZEV: Record<string, string> = {
  booking_confirmed: 'Potvrzení rezervace',
  booking_reminder: 'Připomínka před návštěvou',
  booking_rescheduled: 'Přesun termínu',
  booking_cancelled: 'Zrušení rezervace',
};

export default function MessagesPage() {
  const router = useRouter();
  const [data, setData] = useState<MessageTemplates | null>(null);
  const [draft, setDraft] = useState<Record<string, { subject: string; body: string }>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!getAccessToken()) router.replace('/login');
  }, [router]);

  const apply = useCallback((d: MessageTemplates) => {
    setData(d);
    setDraft(Object.fromEntries(d.templates.map((t) => [t.code, t.custom ?? t.default])));
  }, []);

  useEffect(() => {
    getMessageTemplates()
      .then(apply)
      .catch((err) => {
        if (err instanceof AdminApiError && err.status === 401) {
          clearAuth();
          router.replace('/login');
        } else setError(err instanceof Error ? err.message : 'Chyba');
      });
  }, [apply, router]);

  async function save(code: string, reset: boolean) {
    setError(null);
    setMsg(null);
    try {
      apply(await setMessageTemplate(code, reset ? null : draft[code]!));
      setMsg(reset ? 'Vráceno na výchozí text.' : 'Uloženo.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chyba');
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <NavHeader />
      <main className="flex-1 p-6 max-w-4xl mx-auto w-full space-y-6">
        <div>
          <h2 className="text-2xl font-bold">Texty zpráv zákazníkům</h2>
          <p className="text-sm text-slate-500">
            Proměnné ve dvojitých složených závorkách se nahradí skutečnými údaji:{' '}
            {data?.placeholders.map((p) => (
              <code key={p} className="mr-1 bg-slate-100 px-1 rounded">{`{{${p}}}`}</code>
            ))}
          </p>
        </div>
        {msg && (
          <p className="text-sm text-emerald-700" role="status">
            {msg}
          </p>
        )}
        {error && <p className="text-sm text-red-700">{error}</p>}
        {data?.templates.map((t) => (
          <section
            key={t.code}
            className="bg-white rounded-xl border border-slate-200 p-4 space-y-2"
            data-testid={`tpl-${t.code}`}
          >
            <h3 className="font-semibold">
              {NAZEV[t.code] ?? t.code}{' '}
              <span className="text-xs font-normal text-slate-500">
                {t.isCustom ? '(vlastní text)' : '(výchozí text)'}
              </span>
            </h3>
            <label className="block text-sm">
              Předmět
              <input
                value={draft[t.code]?.subject ?? ''}
                onChange={(e) =>
                  setDraft({ ...draft, [t.code]: { ...draft[t.code]!, subject: e.target.value } })
                }
                className="mt-1 w-full border border-slate-300 rounded px-3 py-2"
              />
            </label>
            <label className="block text-sm">
              Text
              <textarea
                rows={10}
                value={draft[t.code]?.body ?? ''}
                onChange={(e) =>
                  setDraft({ ...draft, [t.code]: { ...draft[t.code]!, body: e.target.value } })
                }
                className="mt-1 w-full border border-slate-300 rounded px-3 py-2 font-mono text-sm"
              />
            </label>
            <div className="flex gap-2 justify-end">
              {t.isCustom && (
                <button
                  type="button"
                  onClick={() => save(t.code, true)}
                  className="px-3 py-2 rounded border border-slate-300"
                >
                  Vrátit výchozí
                </button>
              )}
              <button
                type="button"
                onClick={() => save(t.code, false)}
                className="px-3 py-2 rounded bg-brand-600 text-white font-semibold"
              >
                Uložit
              </button>
            </div>
          </section>
        ))}
      </main>
    </div>
  );
}
