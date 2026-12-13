'use client';

// Odhlášení z nabídek a novinek salonu — odkaz z marketingové zprávy.
// Odhlásí až tlačítko (POST), ne samotné otevření odkazu.

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4010/api/v1';

type State =
  | { kind: 'loading' }
  | { kind: 'invalid' }
  | { kind: 'ready'; tenantName: string }
  | { kind: 'done'; tenantName: string };

export default function UnsubscribePage() {
  const { id } = useParams<{ id: string }>();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch(`${API_BASE}/public/unsubscribe/${id}`)
      .then(async (r) => {
        if (!r.ok) return setState({ kind: 'invalid' });
        const { data } = (await r.json()) as {
          data: { tenantName: string; unsubscribed: boolean };
        };
        setState({ kind: data.unsubscribed ? 'done' : 'ready', tenantName: data.tenantName });
      })
      .catch(() => setState({ kind: 'invalid' }));
  }, [id]);

  async function unsubscribe() {
    setBusy(true);
    try {
      const r = await fetch(`${API_BASE}/public/unsubscribe/${id}`, { method: 'POST' });
      if (!r.ok) return setState({ kind: 'invalid' });
      const { data } = (await r.json()) as { data: { tenantName: string } };
      setState({ kind: 'done', tenantName: data.tenantName });
    } catch {
      setState({ kind: 'invalid' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center p-6">
      <div className="bg-white rounded-2xl shadow-md p-8 max-w-md w-full text-center">
        {state.kind === 'loading' && <p className="text-slate-600">Načítám…</p>}
        {state.kind === 'invalid' && (
          <>
            <h1 className="text-2xl font-bold mb-2">Odkaz neplatí</h1>
            <p className="text-slate-600">
              Odkaz pro odhlášení je neúplný nebo neplatný. Napište prosím přímo salonu.
            </p>
          </>
        )}
        {state.kind === 'ready' && (
          <>
            <h1 className="text-2xl font-bold mb-2">Odhlásit nabídky</h1>
            <p className="text-slate-600 mb-6">
              Už nechcete dostávat novinky a nabídky od <strong>{state.tenantName}</strong>?
              Potvrzení a připomínky vašich rezervací chodit dál budou.
            </p>
            <button
              onClick={unsubscribe}
              disabled={busy}
              className="bg-slate-900 hover:bg-slate-700 text-white font-semibold px-6 py-2.5 rounded-lg disabled:opacity-50"
            >
              Odhlásit
            </button>
          </>
        )}
        {state.kind === 'done' && (
          <>
            <h1 className="text-2xl font-bold mb-2">Odhlášeno</h1>
            <p className="text-slate-600">
              Od <strong>{state.tenantName}</strong> vám už nabídky chodit nebudou. Potvrzení a
              připomínky rezervací dostanete dál.
            </p>
          </>
        )}
      </div>
    </main>
  );
}
