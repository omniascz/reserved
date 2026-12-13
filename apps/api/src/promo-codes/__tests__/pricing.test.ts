import { describe, expect, it } from 'vitest';
import { autoDiscount, bestDiscount, promoDiscount, timeSurcharge } from '../pricing.js';

const now = new Date('2026-12-13T10:00:00Z');
const at = (h: number) => new Date(now.getTime() + h * 3_600_000);
const rules = {
  lastMinute: { hoursBefore: 4, percent: 20 },
  earlyBird: { daysBefore: 14, percent: 10 },
};

describe('automatické slevy', () => {
  it('last-minute do X hodin, early bird od X dní, mezi tím nic', () => {
    expect(autoDiscount(rules, at(3), now, 45000)?.discountHellers).toBe(9000);
    expect(autoDiscount(rules, at(4), now, 45000)?.kind).toBe('last_minute');
    expect(autoDiscount(rules, at(5), now, 45000)).toBeNull();
    expect(autoDiscount(rules, at(14 * 24), now, 45000)?.discountHellers).toBe(4500);
    expect(autoDiscount(rules, at(-1), now, 45000)).toBeNull();
    expect(autoDiscount({}, at(1), now, 45000)).toBeNull();
  });
});

describe('slevový kód', () => {
  it('procenta, pevná částka max do ceny', () => {
    expect(
      promoDiscount({ code: 'A', discountPercent: 15, discountHellers: null }, 45000)
        .discountHellers,
    ).toBe(6750);
    expect(
      promoDiscount({ code: 'B', discountPercent: null, discountHellers: 100000 }, 45000)
        .discountHellers,
    ).toBe(45000);
  });

  it('slevy se nesčítají – bere se výhodnější', () => {
    const p = promoDiscount({ code: 'A', discountPercent: 15, discountHellers: null }, 45000);
    const a = autoDiscount(rules, at(2), now, 45000);
    expect(bestDiscount(p, a)?.kind).toBe('last_minute');
    expect(bestDiscount(p, null)?.kind).toBe('promo');
    expect(bestDiscount(null, null)).toBeNull();
  });
});

describe('časové ceny (příplatek, šťastné hodiny, výprodej)', () => {
  const ctx = { timezone: 'Europe/Prague', serviceId: 'svc-1' };
  const base = { serviceIds: null, dateFrom: null, dateTo: null };
  const r = {
    timePriceRules: [
      {
        ...base,
        kind: 'surcharge' as const,
        name: 'Víkend',
        days: [6, 7],
        from: '00:00',
        to: '24:00',
        percent: 20,
      },
      {
        ...base,
        kind: 'discount' as const,
        name: 'Šťastné',
        days: [1],
        from: '13:00',
        to: '15:00',
        percent: 15,
        serviceIds: ['svc-1'],
      },
    ],
  };
  // Pondělí 14. 12. 2026, Praha = UTC+1.
  it('příplatek jen o víkendu, sleva jen v okně (konec okna nepatří)', () => {
    expect(timeSurcharge(r, new Date('2026-12-19T09:00:00Z'), ctx, 40000)?.surchargeHellers).toBe(
      8000,
    );
    expect(timeSurcharge(r, new Date('2026-12-14T09:00:00Z'), ctx, 40000)).toBeNull();
    expect(
      autoDiscount(r, new Date('2026-12-14T12:30:00Z'), now, 40000, ctx)?.discountHellers,
    ).toBe(6000);
    expect(autoDiscount(r, new Date('2026-12-14T14:00:00Z'), now, 40000, ctx)).toBeNull();
    expect(
      autoDiscount(r, new Date('2026-12-14T12:30:00Z'), now, 40000, { ...ctx, serviceId: 'jina' }),
    ).toBeNull();
  });
});
