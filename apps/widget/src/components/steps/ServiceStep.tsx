'use client';

import { useEffect, useState } from 'react';
import { useT } from '@/i18n/I18nProvider';
import { listServices, type PublicService } from '@/lib/api';
import { formatPrice, formatDuration } from '@/lib/format';

export function ServiceStep({
  slug,
  onPick,
}: {
  slug: string;
  onPick: (service: PublicService, addonIds: string[]) => void;
}) {
  const t = useT();
  const [services, setServices] = useState<PublicService[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Služba s doplňky: nejdřív nabídka doplňků, pak teprve další krok.
  const [withAddons, setWithAddons] = useState<PublicService | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [variant, setVariant] = useState<string | null>(null);
  const pick = (s: PublicService, addons: string[], v: string | null) =>
    onPick(s, [...(v ? [`v:${v}`] : []), ...addons]);

  useEffect(() => {
    listServices(slug)
      .then(setServices)
      .catch((e) => setError(e?.message ?? t('service.error')));
  }, [slug, t]);

  if (error) return <div className="text-red-600">{error}</div>;
  if (!services) return <div className="text-slate-400">{t('service.loading')}</div>;
  if (services.length === 0)
    return <div className="text-slate-500 text-center py-8">{t('service.none')}</div>;

  return (
    <div className="space-y-4">
      <h2 className="text-xl font-bold">{t('service.title')}</h2>
      <div className="grid sm:grid-cols-2 gap-3">
        {services.map((s) => (
          <button
            key={s.id}
            onClick={() => {
              if (s.addons?.length || s.variants?.length) {
                setWithAddons(s);
                setChosen([]);
                setVariant(null);
              } else pick(s, [], null);
            }}
            className="text-left p-4 border border-slate-200 rounded-lg hover:border-brand-500 hover:shadow-md transition group"
            style={s.color ? { borderLeftColor: s.color, borderLeftWidth: '4px' } : undefined}
          >
            <div className="font-semibold text-slate-900 group-hover:text-brand-700">{s.name}</div>
            {s.description && (
              <div className="text-sm text-slate-500 mt-1 line-clamp-2">{s.description}</div>
            )}
            <div className="flex justify-between mt-3 text-sm">
              <span className="text-slate-500">{formatDuration(s.durationMinutes)}</span>
              <span className="font-semibold text-slate-900">
                {s.priceType === 'free'
                  ? t('price.free')
                  : s.variants?.length
                    ? `${t('price.from')} ${formatPrice(Math.min(...s.variants.map((v) => v.priceHellers)), s.currency)}`
                    : `${s.priceType === 'from' ? `${t('price.from')} ` : ''}${formatPrice(s.priceHellers, s.currency)}`}
              </span>
            </div>
          </button>
        ))}
      </div>
      {withAddons && (
        <div className="border border-brand-300 rounded-lg p-4 space-y-2" data-testid="addons">
          {!!withAddons.variants?.length && (
            <fieldset className="space-y-2" data-testid="variants">
              <legend className="font-semibold">
                {withAddons.name} – {t('service.variant')}
              </legend>
              {withAddons.variants.map((v) => (
                <label key={v.id} className="flex items-center gap-2 text-sm cursor-pointer">
                  <input
                    type="radio"
                    name="variant"
                    checked={variant === v.id}
                    onChange={() => setVariant(v.id)}
                  />
                  <span className="flex-1">{v.name}</span>
                  <span className="text-slate-500">
                    {formatDuration(v.durationMinutes)} ·{' '}
                    {formatPrice(v.priceHellers, withAddons.currency)}
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          {!!withAddons.addons?.length && (
            <div className="font-semibold">
              {withAddons.name} – {t('service.addons')}
            </div>
          )}
          {(withAddons.addons ?? []).map((a) => (
            <label key={a.id} className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={chosen.includes(a.id)}
                onChange={(e) =>
                  setChosen((c) => (e.target.checked ? [...c, a.id] : c.filter((x) => x !== a.id)))
                }
              />
              <span className="flex-1">{a.name}</span>
              <span className="text-slate-500">
                {a.extraMinutes > 0 && `+${formatDuration(a.extraMinutes)} `}
                {a.extraPriceHellers > 0 &&
                  `+${formatPrice(a.extraPriceHellers, withAddons.currency)}`}
              </span>
            </label>
          ))}
          <button
            type="button"
            onClick={() => pick(withAddons, chosen, variant)}
            disabled={!!withAddons.variants?.length && !variant}
            className="mt-2 px-4 py-2 rounded-lg bg-brand-600 text-white font-semibold disabled:opacity-50"
          >
            {t('service.continue')}
          </button>
        </div>
      )}
    </div>
  );
}
