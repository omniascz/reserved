import { describe, expect, it } from 'vitest';
import { autoDiscount, bestDiscount, promoDiscount } from '../pricing.js';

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
