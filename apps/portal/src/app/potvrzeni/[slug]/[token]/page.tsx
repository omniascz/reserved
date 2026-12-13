'use client';

// Potvrzení účasti na rezervaci — odkaz z výzvy salonu (e-mail/SMS).
// Nic se nestane samotným otevřením odkazu; rozhoduje až tlačítko.

import { useState } from 'react';
import { useParams } from 'next/navigation';

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4010/api/v1';

type State = 'ready' | 'confirmed' | 'declined' | 'invalid';

export default function ConfirmAttendancePage() {
  const { slug, token } = useParams<{ slug: string; token: string }>();
  const [state, setState] = useState<State>('ready');
  const [busy, setBusy] = useState(false);

  async function respond(action: 'confirm' | 'decline') {
    setBusy(true);
    try {
      const r = await fetch(`${API_BASE}/public/${slug}/confirm/${token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      if (!r.ok) return setState('invalid');
      setState(action === 'confirm' ? 'confirmed' : 'declined');
    } catch {
      setState('invalid');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center p-6">
      <div className="bg-white rounded-2xl shadow-md p-8 max-w-md w-full text-center">
        {state === 'ready' && (
          <>
            <h1 className="text-2xl font-bold mb-2">Potvrzení účasti</h1>
            <p className="text-slate-600 mb-6">Přijdete na svou rezervaci?</p>
            <div className="flex gap-3 justify-center">
              <button
                type="button"
                disabled={busy}
                onClick={() => respond('confirm')}
                className="px-5 py-2.5 rounded-lg bg-slate-900 text-white font-semibold disabled:opacity-50"
              >
                Ano, přijdu
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => respond('decline')}
                className="px-5 py-2.5 rounded-lg border border-slate-300 font-semibold disabled:opacity-50"
              >
                Nemohu přijít
              </button>
            </div>
          </>
        )}
        {state === 'confirmed' && (
          <>
            <h1 className="text-2xl font-bold mb-2">Děkujeme</h1>
            <p className="text-slate-600">Účast je potvrzená. Těšíme se na vás.</p>
          </>
        )}
        {state === 'declined' && (
          <>
            <h1 className="text-2xl font-bold mb-2">Rezervace zrušena</h1>
            <p className="text-slate-600">
              Termín jsme uvolnili pro další zákazníky. Děkujeme za dání vědět.
            </p>
          </>
        )}
        {state === 'invalid' && (
          <>
            <h1 className="text-2xl font-bold mb-2">Odkaz neplatí</h1>
            <p className="text-slate-600">
              Odkaz je neplatný nebo už byl použit. Pokud potřebujete termín změnit, napište prosím
              přímo salonu.
            </p>
          </>
        )}
      </div>
    </main>
  );
}
