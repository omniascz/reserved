'use client';

// Věrnostní program: zapnutí, body za dokončenou rezervaci, úrovně a odměny.
// Body konkrétního zákazníka se spravují v jeho kartě (CustomerLoyalty).

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { NavHeader } from '@/components/NavHeader';
import {
  AdminApiError,
  clearAuth,
  createLoyaltyReward,
  createLoyaltyTier,
  getAccessToken,
  getLoyaltySettings,
  listLoyaltyRewards,
  listLoyaltyTiers,
  updateLoyaltySettings,
  type LoyaltyReward,
  type LoyaltyRewardKind,
  type LoyaltySettings,
  type LoyaltyTier,
} from '@/lib/api';

const REWARD_KIND_LABEL: Record<LoyaltyRewardKind, string> = {
  discount_percent: 'Sleva v %',
  discount_amount: 'Sleva v Kč',
  free_item: 'Zdarma',
  custom: 'Jiné',
};

const input = 'px-3 py-2 border border-slate-300 rounded-lg';
const card = 'bg-white rounded-xl shadow-sm border border-slate-200 p-5 mb-6';
const btn = 'bg-brand-600 hover:bg-brand-700 text-white px-4 py-2 rounded font-medium';

export default function LoyaltyPage() {
  const router = useRouter();
  const [settings, setSettings] = useState<LoyaltySettings | null>(null);
  const [tiers, setTiers] = useState<LoyaltyTier[]>([]);
  const [rewards, setRewards] = useState<LoyaltyReward[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [tierForm, setTierForm] = useState({ name: '', minPoints: 0, perk: '' });
  const [rewardForm, setRewardForm] = useState({
    name: '',
    pointsCost: 100,
    kind: 'discount_percent' as LoyaltyRewardKind,
    value: 10,
  });

  useEffect(() => {
    if (!getAccessToken()) router.replace('/login');
  }, [router]);

  const reload = useCallback(async () => {
    try {
      const [s, t, r] = await Promise.all([
        getLoyaltySettings(),
        listLoyaltyTiers(),
        listLoyaltyRewards(),
      ]);
      setSettings(s);
      setTiers(t);
      setRewards(r);
    } catch (e) {
      if (e instanceof AdminApiError && e.status === 401) {
        clearAuth();
        router.replace('/login');
      } else {
        setError(e instanceof Error ? e.message : 'Chyba');
      }
    }
  }, [router]);

  useEffect(() => {
    reload();
  }, [reload]);

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      await reload();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chyba');
      return false;
    }
  }

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!settings) return;
    if (await run(() => updateLoyaltySettings(settings))) {
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    }
  }

  async function addTier(e: React.FormEvent) {
    e.preventDefault();
    const ok = await run(() =>
      createLoyaltyTier({
        name: tierForm.name,
        minPoints: tierForm.minPoints,
        perk: tierForm.perk || null,
      }),
    );
    if (ok) setTierForm({ name: '', minPoints: 0, perk: '' });
  }

  async function addReward(e: React.FormEvent) {
    e.preventDefault();
    const ok = await run(() =>
      createLoyaltyReward({
        name: rewardForm.name,
        pointsCost: rewardForm.pointsCost,
        kind: rewardForm.kind,
        // Sleva v Kč se zadává v korunách, API chce haléře.
        value: rewardForm.kind === 'discount_amount' ? rewardForm.value * 100 : rewardForm.value,
      }),
    );
    if (ok) setRewardForm({ ...rewardForm, name: '' });
  }

  return (
    <div className="min-h-screen flex flex-col">
      <NavHeader />
      <main className="flex-1 p-6 max-w-4xl mx-auto w-full">
        <h2 className="text-2xl font-bold">Věrnostní program</h2>
        <p className="text-sm text-slate-500 mb-4">
          Zákazník dostane body za každou dokončenou rezervaci a vymění je za odměnu. Body
          jednotlivých zákazníků najdete v jejich kartě v sekci Zákazníci.
        </p>

        {error && (
          <div className="bg-red-50 border border-red-200 text-red-800 text-sm p-3 rounded mb-4">
            {error}
          </div>
        )}

        {settings && (
          <form onSubmit={saveSettings} className={card} data-testid="loyalty-settings">
            <h3 className="font-semibold mb-3">Nastavení</h3>
            <label className="flex items-center gap-2 mb-3">
              <input
                type="checkbox"
                checked={settings.enabled}
                onChange={(e) => setSettings({ ...settings, enabled: e.target.checked })}
              />
              Věrnostní program zapnutý
            </label>
            <label className="block text-sm font-medium mb-1">Body za dokončenou rezervaci</label>
            <div className="flex items-center gap-3">
              <input
                type="number"
                min={0}
                max={100000}
                value={settings.pointsPerCompletedBooking}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    pointsPerCompletedBooking: Number(e.target.value) || 0,
                  })
                }
                className={`${input} w-32`}
              />
              <button type="submit" className={btn}>
                Uložit
              </button>
              {saved && <span className="text-sm text-emerald-700">Uloženo.</span>}
            </div>
            <fieldset
              className="mt-5 border-t border-slate-200 pt-4"
              data-testid="stamp-card-settings"
            >
              <legend className="font-semibold">Razítková karta</legend>
              <p className="text-sm text-slate-500 mb-2">
                Každá dokončená návštěva = 1 razítko. Plná karta pošle klientovi e-mailem
                jednorázový kód na odměnu (platí 6 měsíců).
              </p>
              <label className="flex items-center gap-2 mb-2">
                <input
                  type="checkbox"
                  checked={!!settings.stampCard?.enabled}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      stampCard: {
                        stampsRequired: 10,
                        rewardPercent: 100,
                        serviceIds: [],
                        ...settings.stampCard,
                        enabled: e.target.checked,
                      },
                    })
                  }
                />
                Razítková karta zapnutá
              </label>
              {settings.stampCard?.enabled && (
                <div className="flex flex-wrap gap-4 text-sm">
                  <label>
                    Razítek na plnou kartu{' '}
                    <input
                      type="number"
                      min={2}
                      max={50}
                      value={settings.stampCard.stampsRequired}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          stampCard: {
                            ...settings.stampCard!,
                            stampsRequired: Number(e.target.value) || 10,
                          },
                        })
                      }
                      className={`${input} w-20`}
                    />
                  </label>
                  <label>
                    Odměna: sleva %{' '}
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={settings.stampCard.rewardPercent}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          stampCard: {
                            ...settings.stampCard!,
                            rewardPercent: Number(e.target.value) || 100,
                          },
                        })
                      }
                      className={`${input} w-20`}
                    />
                  </label>
                  <span className="text-slate-500 self-center">(100 % = služba zdarma)</span>
                </div>
              )}
            </fieldset>
          </form>
        )}

        <section className={card}>
          <h3 className="font-semibold mb-1">Úrovně</h3>
          <p className="text-sm text-slate-500 mb-3">
            Úroveň se počítá ze všech kdy získaných bodů, utrácení ji nesnižuje.
          </p>
          <table className="w-full text-sm mb-4">
            <thead className="border-b border-slate-200 text-left">
              <tr>
                <th className="py-2">Název</th>
                <th className="py-2">Od bodů</th>
                <th className="py-2">Výhoda</th>
              </tr>
            </thead>
            <tbody>
              {tiers.length === 0 && (
                <tr>
                  <td colSpan={3} className="py-4 text-slate-500">
                    Zatím žádná úroveň.
                  </td>
                </tr>
              )}
              {tiers.map((t) => (
                <tr key={t.id} className="border-b border-slate-100">
                  <td className="py-2 font-medium">{t.name}</td>
                  <td className="py-2">{t.minPoints}</td>
                  <td className="py-2 text-slate-600">{t.perk ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <form onSubmit={addTier} className="flex flex-wrap gap-2 items-end">
            <input
              required
              placeholder="Název, např. Zlatý"
              value={tierForm.name}
              onChange={(e) => setTierForm({ ...tierForm, name: e.target.value })}
              className={input}
            />
            <label className="text-sm">
              Od bodů
              <input
                type="number"
                min={0}
                value={tierForm.minPoints}
                onChange={(e) =>
                  setTierForm({ ...tierForm, minPoints: Number(e.target.value) || 0 })
                }
                className={`${input} w-24 ml-1`}
              />
            </label>
            <input
              placeholder="Výhoda (nepovinné)"
              value={tierForm.perk}
              onChange={(e) => setTierForm({ ...tierForm, perk: e.target.value })}
              className={`${input} flex-1 min-w-[160px]`}
            />
            <button type="submit" className={btn}>
              Přidat úroveň
            </button>
          </form>
        </section>

        <section className={card}>
          <h3 className="font-semibold mb-3">Odměny</h3>
          <table className="w-full text-sm mb-4">
            <thead className="border-b border-slate-200 text-left">
              <tr>
                <th className="py-2">Odměna</th>
                <th className="py-2">Cena v bodech</th>
                <th className="py-2">Druh</th>
                <th className="py-2">Aktivní</th>
              </tr>
            </thead>
            <tbody>
              {rewards.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-4 text-slate-500">
                    Zatím žádná odměna.
                  </td>
                </tr>
              )}
              {rewards.map((r) => (
                <tr key={r.id} className="border-b border-slate-100">
                  <td className="py-2 font-medium">{r.name}</td>
                  <td className="py-2">{r.pointsCost}</td>
                  <td className="py-2">
                    {REWARD_KIND_LABEL[r.kind] ?? r.kind}
                    {r.kind === 'discount_percent' && ` ${r.value} %`}
                    {r.kind === 'discount_amount' &&
                      ` ${(r.value / 100).toLocaleString('cs-CZ')} Kč`}
                  </td>
                  <td className="py-2">{r.isActive ? 'ano' : 'ne'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <form onSubmit={addReward} className="flex flex-wrap gap-2 items-end">
            <input
              required
              placeholder="Název, např. Sleva 10 %"
              value={rewardForm.name}
              onChange={(e) => setRewardForm({ ...rewardForm, name: e.target.value })}
              className={`${input} flex-1 min-w-[160px]`}
            />
            <label className="text-sm">
              Body
              <input
                type="number"
                min={1}
                value={rewardForm.pointsCost}
                onChange={(e) =>
                  setRewardForm({ ...rewardForm, pointsCost: Number(e.target.value) || 1 })
                }
                className={`${input} w-24 ml-1`}
              />
            </label>
            <select
              aria-label="Druh odměny"
              value={rewardForm.kind}
              onChange={(e) =>
                setRewardForm({ ...rewardForm, kind: e.target.value as LoyaltyRewardKind })
              }
              className={input}
            >
              {Object.entries(REWARD_KIND_LABEL).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
            {(rewardForm.kind === 'discount_percent' || rewardForm.kind === 'discount_amount') && (
              <label className="text-sm">
                {rewardForm.kind === 'discount_percent' ? '%' : 'Kč'}
                <input
                  type="number"
                  min={0}
                  value={rewardForm.value}
                  onChange={(e) =>
                    setRewardForm({ ...rewardForm, value: Number(e.target.value) || 0 })
                  }
                  className={`${input} w-24 ml-1`}
                />
              </label>
            )}
            <button type="submit" className={btn}>
              Přidat odměnu
            </button>
          </form>
        </section>
      </main>
    </div>
  );
}
