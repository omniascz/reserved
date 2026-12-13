'use client';

// Hodnocení návštěvy — odkaz ze žádosti o recenzi (e-mail po návštěvě).
// Spokojeným zákazníkům (podle nastavení salonu) nabídne i hodnocení na Google.

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4010/api/v1';

interface Info {
  serviceName: string;
  employeeName: string | null;
  startsAt: string;
  alreadyReviewed: boolean;
}

type State = 'loading' | 'form' | 'done' | 'reviewed' | 'invalid';

export default function ReviewPage() {
  const { slug, token } = useParams<{ slug: string; token: string }>();
  const [state, setState] = useState<State>('loading');
  const [info, setInfo] = useState<Info | null>(null);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [googleUrl, setGoogleUrl] = useState<string | null>(null);

  useEffect(() => {
    fetch(`${API_BASE}/public/${slug}/reviews/by-token/${token}`)
      .then(async (r) => {
        if (!r.ok) return setState('invalid');
        const { data } = (await r.json()) as { data: Info };
        setInfo(data);
        setState(data.alreadyReviewed ? 'reviewed' : 'form');
      })
      .catch(() => setState('invalid'));
  }, [slug, token]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (rating < 1) return setError('Vyberte počet hvězdiček.');
    setBusy(true);
    setError(null);
    try {
      const r = await fetch(`${API_BASE}/public/${slug}/reviews/by-token/${token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating, comment: comment.trim() || null }),
      });
      if (!r.ok) {
        const body = (await r.json().catch(() => null)) as {
          error?: { code?: string; message?: string };
        } | null;
        if (body?.error?.code === 'ALREADY_REVIEWED') return setState('reviewed');
        return setError(body?.error?.message ?? 'Odeslání se nepovedlo.');
      }
      const { data } = (await r.json()) as { data: { googleReviewUrl: string | null } };
      setGoogleUrl(data.googleReviewUrl);
      setState('done');
    } catch {
      setError('Odeslání se nepovedlo. Zkuste to prosím znovu.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center p-6">
      <div className="bg-white rounded-2xl shadow-md p-8 max-w-md w-full">
        {state === 'loading' && <p className="text-center text-slate-500">Načítám…</p>}
        {state === 'invalid' && (
          <p className="text-center text-slate-700">Odkaz na hodnocení neplatí.</p>
        )}
        {state === 'reviewed' && (
          <p className="text-center text-slate-700">Tuto návštěvu jste už ohodnotili. Děkujeme!</p>
        )}
        {state === 'form' && info && (
          <form onSubmit={submit}>
            <h1 className="text-2xl font-bold mb-1">Jak jste byli spokojeni?</h1>
            <p className="text-slate-600 mb-5">
              {info.serviceName}
              {info.employeeName && ` · ${info.employeeName}`} ·{' '}
              {new Date(info.startsAt).toLocaleDateString('cs-CZ')}
            </p>
            <div className="flex gap-1 mb-4" role="radiogroup" aria-label="Hodnocení">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={rating === n}
                  aria-label={`${n} z 5 hvězdiček`}
                  onClick={() => setRating(n)}
                  className={`text-4xl leading-none ${n <= rating ? 'text-amber-500' : 'text-slate-300'}`}
                >
                  ★
                </button>
              ))}
            </div>
            <label className="block text-sm font-medium mb-1" htmlFor="review-comment">
              Komentář (nepovinný)
            </label>
            <textarea
              id="review-comment"
              rows={3}
              maxLength={2000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 mb-4"
            />
            {error && <p className="text-sm text-red-700 mb-3">{error}</p>}
            <button
              type="submit"
              disabled={busy}
              className="w-full px-5 py-2.5 rounded-lg bg-slate-900 text-white font-semibold disabled:opacity-50"
            >
              Odeslat hodnocení
            </button>
          </form>
        )}
        {state === 'done' && (
          <div className="text-center">
            <h1 className="text-2xl font-bold mb-2">Děkujeme!</h1>
            <p className="text-slate-600">Vaše hodnocení jsme dostali.</p>
            {googleUrl && (
              <>
                <p className="text-slate-600 mt-4">
                  Pomůžete nám ještě hodnocením na Googlu? Ostatní nás tak snáz najdou.
                </p>
                <a
                  href={googleUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block mt-3 px-5 py-2.5 rounded-lg bg-slate-900 text-white font-semibold"
                >
                  Ohodnotit na Googlu
                </a>
              </>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
