'use client';

// Věrnostní body zákazníka: zůstatek, úroveň, ruční úprava a výměna za odměnu.

import { useCallback, useEffect, useState } from 'react';
import {
  adjustCustomerPoints,
  getCustomerLoyalty,
  getCustomerLoyaltyTier,
  listLoyaltyRewards,
  redeemCustomerReward,
  type LoyaltyReward,
  type LoyaltyTransaction,
} from '@/lib/api';

const TYPE_LABEL: Record<string, string> = {
  earn_booking: 'Rezervace',
  redeem: 'Uplatněno',
  admin_adjust: 'Ruční úprava',
};

export function CustomerLoyalty({ customerId }: { customerId: string }) {
  const [balance, setBalance] = useState(0);
  const [stampCard, setStampCard] = useState<{ stamps: number; required: number } | null>(null);
  const [transactions, setTransactions] = useState<LoyaltyTransaction[]>([]);
  const [tierText, setTierText] = useState<string | null>(null);
  const [rewards, setRewards] = useState<LoyaltyReward[]>([]);
  const [points, setPoints] = useState(0);
  const [note, setNote] = useState('');
  const [rewardId, setRewardId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const [l, t, r] = await Promise.all([
        getCustomerLoyalty(customerId),
        getCustomerLoyaltyTier(customerId),
        listLoyaltyRewards(true),
      ]);
      setBalance(l.balance);
      setStampCard(l.stampCard);
      setTransactions(l.transactions);
      setRewards(r);
      setTierText(
        [
          t.currentTier ? `Úroveň ${t.currentTier.name}` : null,
          t.nextTier ? `do úrovně ${t.nextTier.name} zbývá ${t.pointsToNext} b.` : null,
        ]
          .filter(Boolean)
          .join(', ') || null,
      );
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chyba');
    }
  }, [customerId]);

  useEffect(() => {
    reload();
  }, [reload]);

  async function adjust(e: React.FormEvent) {
    e.preventDefault();
    if (points === 0) return;
    setInfo(null);
    try {
      await adjustCustomerPoints(customerId, points, note);
      setPoints(0);
      setNote('');
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chyba');
    }
  }

  async function redeem(e: React.FormEvent) {
    e.preventDefault();
    if (!rewardId) return;
    try {
      const r = await redeemCustomerReward(customerId, rewardId);
      setInfo(`Odměna vydána, kód pro obsluhu: ${r.redemption.code}`);
      setRewardId('');
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chyba');
    }
  }

  const input = 'px-3 py-2 border border-slate-300 rounded-lg text-sm';
  const btn = 'bg-brand-600 hover:bg-brand-700 text-white px-3 py-2 rounded text-sm font-medium';

  return (
    <div
      className="bg-white rounded-xl shadow-sm border border-slate-200 p-5"
      data-testid="loyalty-panel"
    >
      <h3 className="font-semibold mb-1">Věrnostní body: {balance}</h3>
      {stampCard && (
        <p className="text-sm mb-2" data-testid="stamp-card">
          Razítková karta:{' '}
          <span aria-hidden="true">
            {'●'.repeat(Math.min(stampCard.stamps, stampCard.required))}
            {'○'.repeat(Math.max(0, stampCard.required - stampCard.stamps))}
          </span>{' '}
          {stampCard.stamps} z {stampCard.required}
        </p>
      )}
      {tierText && <p className="text-sm text-slate-600 mb-2">{tierText}</p>}
      {error && <p className="text-sm text-red-700 mb-2">{error}</p>}
      {info && <p className="text-sm text-emerald-700 mb-2">{info}</p>}

      <form onSubmit={adjust} className="flex flex-wrap gap-2 mb-2">
        <input
          type="number"
          aria-label="Body (záporné = odebrat)"
          value={points}
          onChange={(e) => setPoints(Number(e.target.value) || 0)}
          className={`${input} w-24`}
        />
        <input
          required
          placeholder="Důvod úpravy"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className={`${input} flex-1 min-w-[140px]`}
        />
        <button type="submit" className={btn}>
          Připsat / odebrat
        </button>
      </form>

      {rewards.length > 0 && (
        <form onSubmit={redeem} className="flex flex-wrap gap-2 mb-3">
          <select
            aria-label="Odměna"
            value={rewardId}
            onChange={(e) => setRewardId(e.target.value)}
            className={`${input} flex-1`}
          >
            <option value="">Vyměnit body za odměnu…</option>
            {rewards.map((r) => (
              <option key={r.id} value={r.id} disabled={r.pointsCost > balance}>
                {r.name} ({r.pointsCost} b.)
              </option>
            ))}
          </select>
          <button type="submit" className={btn} disabled={!rewardId}>
            Vydat
          </button>
        </form>
      )}

      {transactions.length > 0 && (
        <ul className="text-sm divide-y divide-slate-100">
          {transactions.slice(0, 10).map((t) => (
            <li key={t.id} className="py-1 flex justify-between gap-2">
              <span>
                {new Date(t.createdAt).toLocaleDateString('cs-CZ')} · {TYPE_LABEL[t.type] ?? t.type}
                {t.note ? ` · ${t.note}` : ''}
              </span>
              <span className={t.points < 0 ? 'text-red-700' : 'text-emerald-700'}>
                {t.points > 0 ? '+' : ''}
                {t.points}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
