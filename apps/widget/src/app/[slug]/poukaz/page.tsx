'use client';

// Online nákup dárkového poukazu: hodnota, pro koho, e-mail kupujícího → platební brána.
// Po zaplacení (?zaplaceno=KÓD) poukaz aktivuje webhook a pošle ho e-mailem.

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { getTenantInfo, purchaseVoucher, type TenantInfo } from '@/lib/api';
import { formatPrice } from '@/lib/format';
import { themeToCss } from '@/lib/theme';

const HODNOTY = [500, 1000, 1500, 2000];

export default function VoucherPage({ params }: { params: { slug: string } }) {
  const paidCode = useSearchParams().get('zaplaceno');
  const [tenant, setTenant] = useState<TenantInfo | null>(null);
  const [value, setValue] = useState(1000);
  const [custom, setCustom] = useState('');
  const [recipientName, setRecipientName] = useState('');
  const [recipientEmail, setRecipientEmail] = useState('');
  const [purchaserEmail, setPurchaserEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getTenantInfo(params.slug)
      .then(setTenant)
      .catch((e) => setError(e instanceof Error ? e.message : 'Salon nenalezen.'));
  }, [params.slug]);

  const amountKc = custom ? Number(custom) : value;

  async function buy(e: React.FormEvent) {
    e.preventDefault();
    if (!(amountKc >= 100 && amountKc <= 100_000)) {
      setError('Hodnota poukazu musí být 100–100 000 Kč.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await purchaseVoucher(params.slug, {
        valueHellers: Math.round(amountKc * 100),
        recipientName: recipientName.trim() || null,
        recipientEmail: recipientEmail.trim() || null,
        purchaserEmail: purchaserEmail.trim(),
      });
      window.top!.location.href = r.checkoutUrl;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nákup se nepodařil.');
      setBusy(false);
    }
  }

  const field = 'w-full border border-slate-300 rounded-lg px-3 py-2';
  return (
    <>
      {tenant && <style dangerouslySetInnerHTML={{ __html: themeToCss(tenant.theme) }} />}
      <div className="min-h-screen p-4 md:p-8">
        <div className="max-w-xl mx-auto space-y-6">
          <header>
            <p className="text-sm text-brand-600 font-semibold uppercase tracking-wide">
              Dárkový poukaz
            </p>
            <h1 className="text-3xl font-bold">{tenant?.name ?? '…'}</h1>
          </header>
          {paidCode ? (
            <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-4" role="status">
              Děkujeme! Poukaz <strong className="font-mono">{paidCode}</strong> je zaplacený a
              pošleme ho e-mailem (příjemci, jinak vám).
            </div>
          ) : (
            <form
              onSubmit={buy}
              className="bg-white rounded-xl border border-slate-200 p-5 space-y-4"
              data-testid="voucher-form"
            >
              <fieldset>
                <legend className="font-medium mb-2">Hodnota poukazu</legend>
                <div className="flex flex-wrap gap-2">
                  {HODNOTY.map((h) => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => {
                        setValue(h);
                        setCustom('');
                      }}
                      aria-pressed={!custom && value === h}
                      className={`px-4 py-2 rounded-lg border ${!custom && value === h ? 'bg-brand-600 text-white border-brand-600' : 'border-slate-300'}`}
                    >
                      {formatPrice(h * 100, 'CZK')}
                    </button>
                  ))}
                  <input
                    type="number"
                    min={100}
                    max={100000}
                    aria-label="Jiná částka v Kč"
                    placeholder="jiná částka"
                    value={custom}
                    onChange={(e) => setCustom(e.target.value)}
                    className="w-32 border border-slate-300 rounded-lg px-3 py-2"
                  />
                </div>
              </fieldset>
              <label className="block text-sm">
                Pro koho (jméno na poukazu)
                <input
                  value={recipientName}
                  onChange={(e) => setRecipientName(e.target.value)}
                  className={field}
                />
              </label>
              <label className="block text-sm">
                E-mail obdarovaného (nepovinné — jinak poukaz přijde vám)
                <input
                  type="email"
                  value={recipientEmail}
                  onChange={(e) => setRecipientEmail(e.target.value)}
                  className={field}
                />
              </label>
              <label className="block text-sm">
                Váš e-mail
                <input
                  type="email"
                  required
                  value={purchaserEmail}
                  onChange={(e) => setPurchaserEmail(e.target.value)}
                  className={field}
                />
              </label>
              {error && <p className="text-sm text-red-700">{error}</p>}
              <button
                type="submit"
                disabled={busy}
                className="w-full bg-brand-600 hover:bg-brand-700 text-white font-semibold py-3 rounded-lg disabled:opacity-50"
              >
                Zaplatit{' '}
                {Number.isFinite(amountKc) ? formatPrice(Math.round(amountKc * 100), 'CZK') : ''}
              </button>
            </form>
          )}
        </div>
      </div>
    </>
  );
}
