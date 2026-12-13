'use client';

// Sdílená provozovna (pronájem křesla): víc samostatných podniků pod jednou adresou.
// Každý má vlastní účet, klienty a kalendář; společná je veřejná stránka místa.

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { NavHeader } from '@/components/NavHeader';
import { getAccessToken, sharedLocationApi, type SharedLocation } from '@/lib/api';

const WIDGET_URL = process.env.NEXT_PUBLIC_WIDGET_URL ?? 'http://localhost:4004';
const input = 'border border-slate-300 rounded px-2 py-1';
const btn = 'bg-brand-600 hover:bg-brand-700 text-white font-semibold px-3 py-1.5 rounded text-sm';

export default function SharedLocationSettings() {
  const router = useRouter();
  const [loc, setLoc] = useState<SharedLocation | null | undefined>(undefined);
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [invite, setInvite] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  const reload = useCallback(() => {
    sharedLocationApi
      .get()
      .then(setLoc)
      .catch((e) => setMsg(e instanceof Error ? e.message : 'Nepodařilo se načíst.'));
  }, []);

  useEffect(() => {
    if (!getAccessToken()) {
      router.replace('/login');
      return;
    }
    reload();
  }, [router, reload]);

  async function act(fn: () => Promise<unknown>, ok: string) {
    setMsg(null);
    try {
      await fn();
      setMsg(ok);
      reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Akce se nepovedla.');
    }
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <NavHeader />
      <main className="max-w-3xl mx-auto p-6 space-y-6" data-testid="shared-location-settings">
        <div>
          <h1 className="text-3xl font-bold mb-2">Sdílená provozovna</h1>
          <p className="text-slate-600">
            Pronajímáte křesla, nebo jste v cizím salonu? Podniky na jedné adrese mohou mít
            společnou stránku, kde si klient vybere, u koho se objedná. Účty, klienti, kalendáře i
            platby zůstávají oddělené.
          </p>
        </div>
        {msg && (
          <p className="text-sm" role="status">
            {msg}
          </p>
        )}
        {loc === null && (
          <>
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-2 text-sm">
              <h2 className="font-semibold">Jsem provozovatel – založit místo</h2>
              <input
                aria-label="Název místa"
                placeholder="Název (např. Barber House Vinohrady)"
                className={`${input} w-full`}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <input
                aria-label="Adresa"
                placeholder="Adresa"
                className={`${input} w-full`}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
              />
              <button
                type="button"
                className={btn}
                disabled={name.trim().length < 2}
                onClick={() =>
                  void act(
                    () =>
                      sharedLocationApi.create({
                        name: name.trim(),
                        address: address.trim() || null,
                      }),
                    'Místo založeno.',
                  )
                }
              >
                Založit
              </button>
            </section>
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-2 text-sm">
              <h2 className="font-semibold">Mám kód od provozovatele – přidat se</h2>
              <input
                aria-label="Kód pozvánky"
                placeholder="Kód pozvánky"
                className={input}
                value={invite}
                onChange={(e) => setInvite(e.target.value)}
              />
              <button
                type="button"
                className={`${btn} ml-2`}
                disabled={invite.trim().length < 6}
                onClick={() =>
                  void act(() => sharedLocationApi.join(invite.trim()), 'Přidáno do místa.')
                }
              >
                Přidat se
              </button>
            </section>
          </>
        )}
        {loc && (
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3 text-sm">
            <h2 className="font-semibold text-lg">{loc.name}</h2>
            {loc.address && <p>{loc.address}</p>}
            <p>
              Veřejná stránka:{' '}
              <a
                className="text-brand-700 break-all"
                href={`${WIDGET_URL}/misto/${loc.code}`}
                target="_blank"
                rel="noreferrer"
                data-testid="shared-location-url"
              >
                {`${WIDGET_URL}/misto/${loc.code}`}
              </a>
            </p>
            {loc.inviteCode && (
              <p>
                Kód pro další podniky:{' '}
                <b className="font-mono" data-testid="invite-code">
                  {loc.inviteCode}
                </b>
              </p>
            )}
            <ul className="divide-y divide-slate-100">
              {loc.members.map((m) => (
                <li key={m.tenantId} className="py-2 flex gap-2">
                  {m.name}
                  {loc.isHost && m.name && m.tenantId !== loc.members[0]?.tenantId && (
                    <button
                      type="button"
                      className="ml-auto text-red-600"
                      onClick={() =>
                        void act(() => sharedLocationApi.remove(m.tenantId), 'Podnik odebrán.')
                      }
                    >
                      Odebrat
                    </button>
                  )}
                </li>
              ))}
            </ul>
            <button
              type="button"
              className="text-red-700 hover:underline"
              onClick={() => {
                if (
                  window.confirm(
                    loc.isHost ? 'Zrušit celé sdílené místo?' : 'Opustit sdílené místo?',
                  )
                )
                  void act(
                    () => sharedLocationApi.leave(),
                    loc.isHost ? 'Místo zrušeno.' : 'Odešli jste z místa.',
                  );
              }}
            >
              {loc.isHost ? 'Zrušit místo' : 'Opustit místo'}
            </button>
          </section>
        )}
      </main>
    </div>
  );
}
