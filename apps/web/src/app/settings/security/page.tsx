'use client';

// Zabezpečení účtu: dvoufázové přihlášení kódem z aplikace (Google/Microsoft Authenticator…).

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { NavHeader } from '@/components/NavHeader';
import {
  disableTwoFactor,
  enableTwoFactor,
  getAccessToken,
  getTwoFactorStatus,
  setupTwoFactor,
} from '@/lib/api';

export default function SecurityPage() {
  const router = useRouter();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [pending, setPending] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!getAccessToken()) {
      router.replace('/login');
      return;
    }
    getTwoFactorStatus()
      .then((s) => setEnabled(s.enabled))
      .catch((e) => setError(e instanceof Error ? e.message : 'Chyba'));
  }, [router]);

  async function run(fn: () => Promise<void>) {
    setError(null);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chyba');
    }
  }

  const input = 'border border-slate-300 rounded px-3 py-2';
  return (
    <div className="min-h-screen flex flex-col">
      <NavHeader />
      <main className="flex-1 p-6 max-w-2xl mx-auto w-full space-y-4">
        <h2 className="text-2xl font-bold">Zabezpečení účtu</h2>
        {error && (
          <div className="bg-red-50 border border-red-200 text-red-800 text-sm p-3 rounded">
            {error}
          </div>
        )}
        {msg && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm p-3 rounded">
            {msg}
          </div>
        )}
        <section
          className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-sm"
          data-testid="two-factor"
        >
          <h3 className="font-semibold">Dvoufázové přihlášení</h3>
          <p className="text-slate-600">
            Kromě hesla bude přihlášení chtít šestimístný kód z aplikace v telefonu. Když někdo
            zjistí vaše heslo, bez telefonu se nepřihlásí.
          </p>
          {enabled === null && <p className="text-slate-500">Načítám…</p>}
          {enabled === true && (
            <>
              <p className="text-emerald-700 font-medium" data-testid="two-factor-on">
                Zapnuto
              </p>
              <form
                className="flex flex-wrap gap-2 items-end"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(async () => {
                    await disableTwoFactor(password, code);
                    setEnabled(false);
                    setCode('');
                    setPassword('');
                    setMsg('Dvoufázové přihlášení je vypnuté.');
                  });
                }}
              >
                <input
                  type="password"
                  required
                  placeholder="Heslo"
                  aria-label="Heslo"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={input}
                />
                <input
                  required
                  inputMode="numeric"
                  placeholder="Kód z aplikace"
                  aria-label="Kód z aplikace"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className={input}
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded border border-red-300 text-red-700"
                >
                  Vypnout
                </button>
              </form>
            </>
          )}
          {enabled === false && !pending && (
            <button
              onClick={() => void run(async () => setPending(await setupTwoFactor()))}
              className="px-4 py-2 rounded bg-brand-600 text-white font-medium"
            >
              Zapnout dvoufázové přihlášení
            </button>
          )}
          {enabled === false && pending && (
            <div className="space-y-3">
              <ol className="list-decimal pl-5 space-y-1">
                <li>
                  V telefonu otevřete ověřovací aplikaci a zvolte „Přidat účet / Zadat klíč ručně“.
                </li>
                <li>
                  Opište klíč:{' '}
                  <code
                    className="font-mono bg-slate-100 px-2 py-1 rounded select-all"
                    data-testid="two-factor-secret"
                  >
                    {pending.secret.match(/.{1,4}/g)?.join(' ')}
                  </code>{' '}
                  (typ: časový kód). Na telefonu lze rovnou otevřít{' '}
                  <a href={pending.otpauthUrl} className="text-brand-700 underline">
                    tento odkaz
                  </a>
                  .
                </li>
                <li>Opište šestimístný kód, který aplikace ukáže:</li>
              </ol>
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(async () => {
                    await enableTwoFactor(code);
                    setEnabled(true);
                    setPending(null);
                    setCode('');
                    setMsg('Hotovo — příště se po hesle zeptáme na kód z aplikace.');
                  });
                }}
              >
                <input
                  required
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="123456"
                  aria-label="Ověřovací kód"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className={input}
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded bg-brand-600 text-white font-medium"
                >
                  Ověřit a zapnout
                </button>
              </form>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
