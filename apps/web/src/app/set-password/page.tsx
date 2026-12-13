'use client';

import { FormEvent, Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { setPasswordWithToken, AdminApiError } from '@/lib/api';

const INPUT =
  'w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500';

function SetPasswordForm() {
  const params = useSearchParams();
  const token = params.get('token') ?? '';
  const isInvite = params.get('invite') === '1';
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [doneEmail, setDoneEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(ev: FormEvent) {
    ev.preventDefault();
    setError(null);
    if (password.length < 10) return setError('Heslo musí mít alespoň 10 znaků.');
    if (password !== password2) return setError('Hesla se neshodují.');
    setLoading(true);
    try {
      setDoneEmail(await setPasswordWithToken(token, password));
    } catch (e) {
      setError(e instanceof AdminApiError ? e.message : 'Heslo se nepodařilo nastavit.');
    } finally {
      setLoading(false);
    }
  }

  if (!token) {
    return (
      <p className="text-red-700 text-sm">Odkaz je neúplný. Otevřete ho prosím znovu z e-mailu.</p>
    );
  }
  if (doneEmail) {
    return (
      <div className="space-y-4">
        <div className="bg-green-50 border border-green-200 text-green-800 text-sm p-3 rounded">
          Heslo je nastavené. Přihlaste se e-mailem <strong>{doneEmail}</strong>.
        </div>
        <a
          href="/login"
          className="block text-center w-full bg-brand-600 hover:bg-brand-700 text-white font-semibold py-2.5 rounded-lg"
        >
          Přihlásit se
        </a>
      </div>
    );
  }
  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <p className="text-slate-600 text-sm">
        {isInvite ? 'Vítejte! Nastavte si heslo do administrace.' : 'Zadejte nové heslo.'}
      </p>
      {error && (
        <div className="bg-red-50 border border-red-200 text-red-800 text-sm p-3 rounded">
          {error}
        </div>
      )}
      <div>
        <label className="block text-sm font-medium mb-1" htmlFor="password">
          Nové heslo (aspoň 10 znaků)
        </label>
        <input
          id="password"
          type="password"
          autoComplete="new-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={INPUT}
        />
      </div>
      <div>
        <label className="block text-sm font-medium mb-1" htmlFor="password2">
          Heslo znovu
        </label>
        <input
          id="password2"
          type="password"
          autoComplete="new-password"
          required
          value={password2}
          onChange={(e) => setPassword2(e.target.value)}
          className={INPUT}
        />
      </div>
      <button
        type="submit"
        disabled={loading}
        className="w-full bg-brand-600 hover:bg-brand-700 text-white font-semibold py-2.5 rounded-lg disabled:opacity-50"
      >
        {loading ? 'Ukládám…' : 'Nastavit heslo'}
      </button>
    </form>
  );
}

export default function SetPasswordPage() {
  return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <div className="bg-white p-8 rounded-xl shadow-md border border-slate-200 w-full max-w-md">
        <h1 className="text-2xl font-bold mb-6">Nastavení hesla</h1>
        <Suspense fallback={null}>
          <SetPasswordForm />
        </Suspense>
      </div>
    </div>
  );
}
