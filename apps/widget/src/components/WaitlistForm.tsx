'use client';

// „Dejte mi vědět, když se uvolní“: zápis na čekací listinu pro den bez volna.

import { useState } from 'react';
import { joinWaitlist } from '@/lib/api';
import { useT } from '@/i18n/I18nProvider';

export function WaitlistForm({
  slug,
  serviceId,
  employeeId,
  date,
}: {
  slug: string;
  serviceId: string;
  employeeId: string | null;
  date: string;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (done) return <p className="text-emerald-700 text-center">{t('waitlist.done')}</p>;
  if (!open)
    return (
      <div className="text-center">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="text-brand-700 font-semibold underline"
        >
          {t('waitlist.open')}
        </button>
      </div>
    );

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim() && !phone.trim()) return setError(t('waitlist.contactRequired'));
    setBusy(true);
    setError(null);
    try {
      await joinWaitlist(slug, {
        serviceId,
        employeeId,
        desiredDate: date,
        customerName: name.trim(),
        customerEmail: email.trim() || null,
        customerPhone: phone.trim() || null,
      });
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="max-w-sm mx-auto space-y-2" data-testid="waitlist-form">
      <p className="text-sm text-slate-600">{t('waitlist.intro')}</p>
      <input
        aria-label={t('waitlist.name')}
        placeholder={t('waitlist.name')}
        required
        minLength={2}
        value={name}
        onChange={(e) => setName(e.target.value)}
        className="w-full border border-slate-300 rounded-lg px-3 py-2"
      />
      <input
        aria-label="E-mail"
        type="email"
        placeholder="E-mail"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        className="w-full border border-slate-300 rounded-lg px-3 py-2"
      />
      <input
        aria-label={t('waitlist.phone')}
        type="tel"
        placeholder="+420 …"
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        className="w-full border border-slate-300 rounded-lg px-3 py-2"
      />
      {error && <p className="text-sm text-red-700">{error}</p>}
      <button
        type="submit"
        disabled={busy}
        className="w-full px-4 py-2 rounded-lg bg-brand-600 text-white font-semibold disabled:opacity-50"
      >
        {t('waitlist.submit')}
      </button>
    </form>
  );
}
