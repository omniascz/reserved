'use client';

import { FormEvent, useState } from 'react';
import { requestPasswordReset, AdminApiError } from '@/lib/api';
import { NAZEV_PRODUKTU } from '@/lib/znacka';

const INPUT =
  'w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500';

export default function ForgotPasswordPage() {
  const [tenantSlug, setTenantSlug] = useState('');
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(ev: FormEvent) {
    ev.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await requestPasswordReset(tenantSlug.trim(), email.trim());
      setSent(true);
    } catch (e) {
      setError(e instanceof AdminApiError ? e.message : 'Odeslání se nepovedlo.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <div className="bg-white p-8 rounded-xl shadow-md border border-slate-200 w-full max-w-md">
        <h1 className="text-2xl font-bold mb-1">Zapomenuté heslo</h1>
        <p className="text-slate-500 text-sm mb-6">{NAZEV_PRODUKTU} – administrace</p>

        {sent ? (
          <div className="bg-green-50 border border-green-200 text-green-800 text-sm p-3 rounded">
            Pokud u salonu existuje účet s tímto e-mailem, poslali jsme na něj odkaz pro nové heslo.
            Odkaz platí 2 hodiny.
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <div className="bg-red-50 border border-red-200 text-red-800 text-sm p-3 rounded">
                {error}
              </div>
            )}
            <div>
              <label className="block text-sm font-medium mb-1" htmlFor="slug">
                Slug salonu
              </label>
              <input
                id="slug"
                required
                value={tenantSlug}
                onChange={(e) => setTenantSlug(e.target.value)}
                className={INPUT}
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1" htmlFor="email">
                Email
              </label>
              <input
                id="email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={INPUT}
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full bg-brand-600 hover:bg-brand-700 text-white font-semibold py-2.5 rounded-lg disabled:opacity-50"
            >
              {loading ? 'Odesílám…' : 'Poslat odkaz'}
            </button>
          </form>
        )}
        <p className="mt-4 text-center text-sm">
          <a href="/login" className="text-brand-700 hover:underline">
            Zpět na přihlášení
          </a>
        </p>
      </div>
    </div>
  );
}
