'use client';

// Doporučte nás: vlastní kód a odkaz ke sdílení (body za každé doporučení).

import { useEffect, useState } from 'react';
import { getMyReferral } from '@/lib/api';

export function ReferralCard() {
  const [ref, setRef] = useState<{ code: string; redemptions: number; shareUrl: string } | null>(
    null,
  );
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    getMyReferral()
      .then(setRef)
      .catch(() => setRef(null));
  }, []);

  if (!ref) return null;
  return (
    <section
      className="bg-white rounded-xl shadow-sm border border-slate-200 p-5 mb-6 space-y-2"
      data-testid="referral-card"
    >
      <h2 className="font-semibold">Doporučte nás</h2>
      <p className="text-sm text-slate-600">
        Pošlete odkaz kamarádovi. Po jeho první rezervaci dostanete oba věrnostní body.
      </p>
      <p className="text-sm">
        Váš kód: <strong className="font-mono">{ref.code}</strong> · doporučeno: {ref.redemptions}×
      </p>
      <div className="flex gap-2">
        <input
          readOnly
          value={ref.shareUrl}
          aria-label="Odkaz ke sdílení"
          className="flex-1 border border-slate-300 rounded px-3 py-2 text-sm"
        />
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText(ref.shareUrl).then(() => setCopied(true));
          }}
          className="px-3 py-2 rounded border border-slate-300 text-sm"
        >
          {copied ? 'Zkopírováno' : 'Kopírovat'}
        </button>
      </div>
    </section>
  );
}
