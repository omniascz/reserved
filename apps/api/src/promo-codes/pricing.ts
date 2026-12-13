// Slevy online rezervací: slevový kód, last-minute, early bird, časové akce
// (šťastné hodiny, bleskový výprodej) a příplatky (prémiové hodiny) — čisté funkce.
// Slevy se nesčítají: použije se ta, která je pro zákazníka výhodnější.
// Příplatek se přičte vždy (k ceně před slevou).

import { isoWeekday, toLocalParts } from '../common/local-time.js';
import { sql } from 'drizzle-orm';

/** Časové pravidlo ceny: příplatek nebo sleva v dny/hodiny, volitelně jen v rozsahu dat. */
export interface TimePriceRule {
  kind: 'surcharge' | 'discount';
  name: string;
  /** ISO dny 1–7; prázdné = každý den. */
  days: number[];
  /** Místní čas provozovny HH:MM, `to` výlučně (až do 24:00). */
  from: string;
  to: string;
  percent: number;
  /** null/prázdné = všechny služby. */
  serviceIds: string[] | null;
  /** Rozsah dat termínu YYYY-MM-DD (bleskový výprodej); null = bez omezení. */
  dateFrom: string | null;
  dateTo: string | null;
}

export interface AutoPricingRules {
  lastMinute?: { hoursBefore: number; percent: number } | null;
  earlyBird?: { daysBefore: number; percent: number } | null;
  timePriceRules?: TimePriceRule[];
}

/** Kde a pro co se počítá časové pravidlo. */
export interface PricingContext {
  timezone: string;
  serviceId: string;
}

function matchingRules(
  rules: AutoPricingRules,
  startsAt: Date,
  ctx: PricingContext,
  kind: TimePriceRule['kind'],
): TimePriceRule[] {
  const local = toLocalParts(startsAt, ctx.timezone);
  const time = local.time.slice(0, 5);
  return (rules.timePriceRules ?? []).filter(
    (r) =>
      r.kind === kind &&
      (!r.serviceIds?.length || r.serviceIds.includes(ctx.serviceId)) &&
      (!r.dateFrom || local.date >= r.dateFrom) &&
      (!r.dateTo || local.date <= r.dateTo) &&
      (r.days.length === 0 || r.days.includes(isoWeekday(local.date))) &&
      time >= r.from &&
      time < r.to,
  );
}

/** Nejvyšší platný příplatek pro termín (nebo null). */
export function timeSurcharge(
  rules: AutoPricingRules,
  startsAt: Date,
  ctx: PricingContext,
  priceHellers: number,
): { label: string; surchargeHellers: number } | null {
  const best = matchingRules(rules, startsAt, ctx, 'surcharge').sort(
    (a, b) => b.percent - a.percent,
  )[0];
  return best
    ? {
        label: `${best.name} +${best.percent} %`,
        surchargeHellers: Math.round((priceHellers * best.percent) / 100),
      }
    : null;
}

export interface PromoLike {
  code: string;
  discountPercent: number | null;
  discountHellers: number | null;
}

export interface AppliedDiscount {
  kind: 'promo' | 'last_minute' | 'early_bird' | 'time_discount';
  label: string;
  discountHellers: number;
}

export function autoDiscount(
  rules: AutoPricingRules,
  startsAt: Date,
  now: Date,
  priceHellers: number,
  ctx?: PricingContext,
): AppliedDiscount | null {
  const hours = (startsAt.getTime() - now.getTime()) / 3_600_000;
  const pick = (percent: number) => Math.round((priceHellers * percent) / 100);
  const candidates: AppliedDiscount[] = [];
  if (rules.lastMinute && hours >= 0 && hours <= rules.lastMinute.hoursBefore) {
    candidates.push({
      kind: 'last_minute',
      label: `Last-minute −${rules.lastMinute.percent} %`,
      discountHellers: pick(rules.lastMinute.percent),
    });
  }
  if (rules.earlyBird && hours >= rules.earlyBird.daysBefore * 24) {
    candidates.push({
      kind: 'early_bird',
      label: `Early bird −${rules.earlyBird.percent} %`,
      discountHellers: pick(rules.earlyBird.percent),
    });
  }
  if (ctx) {
    for (const r of matchingRules(rules, startsAt, ctx, 'discount')) {
      candidates.push({
        kind: 'time_discount',
        label: `${r.name} −${r.percent} %`,
        discountHellers: pick(r.percent),
      });
    }
  }
  return bestDiscount(...candidates);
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

/**
 * Nejnižší ceníková cena služby (nebo varianty) za posledních 30 dní z
 * `service_price_history` — údaj, který se ukazuje u každé slevy.
 * Bere záznamy změněné v okně + poslední záznam před ním (ten platil na začátku okna).
 */
export async function lowestListPrice30d(
  tx: { execute: (q: ReturnType<typeof sql>) => Promise<unknown> },
  serviceId: string,
  variantId: string | null,
  now: Date,
): Promise<number | null> {
  const since = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const res = (await tx.execute(sql`
    WITH okno AS (
      SELECT price_hellers, variants FROM service_price_history
       WHERE service_id = ${serviceId} AND changed_at >= ${since}::timestamptz
      UNION ALL
      (SELECT price_hellers, variants FROM service_price_history
        WHERE service_id = ${serviceId} AND changed_at < ${since}::timestamptz
        ORDER BY changed_at DESC LIMIT 1)
    )
    SELECT min(
      CASE WHEN ${variantId}::text IS NULL THEN price_hellers
           ELSE (SELECT (v->>'priceHellers')::int FROM jsonb_array_elements(coalesce(variants, '[]'::jsonb)) v
                  WHERE v->>'id' = ${variantId}::text)
      END) AS nejnizsi
    FROM okno`)) as Array<{ nejnizsi: number | null }>;
  const v = res[0]?.nejnizsi;
  return v === null || v === undefined ? null : Number(v);
}
