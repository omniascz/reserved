'use client';

// Nastavení recenzí: žádost po návštěvě, automatické zveřejnění, odkaz na Google.

import { useEffect, useState } from 'react';
import { getReviewSettings, updateReviewSettings, type ReviewSettings } from '@/lib/api';

export function ReviewSettingsCard() {
  const [s, setS] = useState<ReviewSettings | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    getReviewSettings()
      .then(setS)
      .catch((e) => setMsg({ ok: false, text: e instanceof Error ? e.message : 'Chyba' }));
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!s) return;
    try {
      setS(
        await updateReviewSettings({ ...s, googleReviewUrl: s.googleReviewUrl?.trim() || null }),
      );
      setMsg({ ok: true, text: 'Uloženo.' });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Uložení se nepovedlo.' });
    }
  }

  if (!s) return msg ? <p className="text-sm text-red-700 mb-4">{msg.text}</p> : null;

  return (
    <form
      onSubmit={save}
      data-testid="review-settings"
      className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 mb-6 space-y-3 text-sm"
    >
      <h3 className="font-semibold">Nastavení</h3>
      <label className="block">
        <span className="font-medium">Poslat žádost o hodnocení (hodin po návštěvě)</span>
        <input
          type="number"
          min={0}
          max={336}
          value={s.requestAfterHours}
          onChange={(e) => setS({ ...s, requestAfterHours: Number(e.target.value) })}
          className="block mt-1 w-32 border border-slate-300 rounded px-3 py-2"
        />
        <span className="text-xs text-slate-500">
          0 = neposílat. Jde e-mailem jednou k dokončené návštěvě (stav „Dokončeno“).
        </span>
      </label>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={s.autoPublish}
          onChange={(e) => setS({ ...s, autoPublish: e.target.checked })}
        />
        <span className="font-medium">Zveřejnit recenzi hned (bez schválení)</span>
      </label>
      <label className="block">
        <span className="font-medium">Odkaz na hodnocení na Googlu</span>
        <input
          type="url"
          placeholder="https://g.page/r/…/review"
          value={s.googleReviewUrl ?? ''}
          onChange={(e) => setS({ ...s, googleReviewUrl: e.target.value })}
          className="block mt-1 w-full border border-slate-300 rounded px-3 py-2"
        />
        <span className="text-xs text-slate-500">
          Najdete v Google profilu firmy → „Požádat o recenze“. Prázdné = Google nenabízet.
        </span>
      </label>
      <label className="block">
        <span className="font-medium">Nabídnout Google od</span>
        <select
          value={s.googleBoostMinRating}
          onChange={(e) => setS({ ...s, googleBoostMinRating: Number(e.target.value) })}
          className="ml-2 border border-slate-300 rounded px-2 py-1"
        >
          {[3, 4, 5].map((n) => (
            <option key={n} value={n}>
              {n} hvězdiček
            </option>
          ))}
        </select>
      </label>
      <div className="flex items-center gap-3">
        <button
          type="submit"
          className="px-4 py-2 bg-brand-600 hover:bg-brand-700 text-white rounded font-medium"
        >
          Uložit nastavení
        </button>
        {msg && <span className={msg.ok ? 'text-emerald-700' : 'text-red-700'}>{msg.text}</span>}
      </div>
    </form>
  );
}
