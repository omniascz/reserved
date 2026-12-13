// Slevy online rezervací: slevový kód, last-minute, early bird — čisté funkce.
// Slevy se nesčítají: použije se ta, která je pro zákazníka výhodnější.

export interface AutoPricingRules {
  lastMinute?: { hoursBefore: number; percent: number } | null;
  earlyBird?: { daysBefore: number; percent: number } | null;
}

export interface PromoLike {
  code: string;
  discountPercent: number | null;
  discountHellers: number | null;
}

export interface AppliedDiscount {
  kind: 'promo' | 'last_minute' | 'early_bird';
  label: string;
  discountHellers: number;
}

export function autoDiscount(
  rules: AutoPricingRules,
  startsAt: Date,
  now: Date,
  priceHellers: number,
): AppliedDiscount | null {
  const hours = (startsAt.getTime() - now.getTime()) / 3_600_000;
  const pick = (percent: number) => Math.round((priceHellers * percent) / 100);
  if (rules.lastMinute && hours >= 0 && hours <= rules.lastMinute.hoursBefore) {
    return {
      kind: 'last_minute',
      label: `Last-minute −${rules.lastMinute.percent} %`,
      discountHellers: pick(rules.lastMinute.percent),
    };
  }
  if (rules.earlyBird && hours >= rules.earlyBird.daysBefore * 24) {
    return {
      kind: 'early_bird',
      label: `Early bird −${rules.earlyBird.percent} %`,
      discountHellers: pick(rules.earlyBird.percent),
    };
  }
  return null;
}

export function promoDiscount(promo: PromoLike, priceHellers: number): AppliedDiscount {
  const raw = promo.discountPercent
    ? Math.round((priceHellers * promo.discountPercent) / 100)
    : (promo.discountHellers ?? 0);
  return {
    kind: 'promo',
    label: `Kód ${promo.code}`,
    discountHellers: Math.min(priceHellers, raw),
  };
}

/** Výhodnější z kódu a automatické slevy (nebo null). */
export function bestDiscount(...candidates: Array<AppliedDiscount | null>): AppliedDiscount | null {
  return candidates
    .filter((c): c is AppliedDiscount => !!c && c.discountHellers > 0)
    .reduce<AppliedDiscount | null>(
      (best, c) => (!best || c.discountHellers > best.discountHellers ? c : best),
      null,
    );
}
