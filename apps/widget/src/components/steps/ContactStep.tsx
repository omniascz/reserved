'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useT } from '@/i18n/I18nProvider';
import {
  confirmBooking,
  getPriceQuote,
  redeemReferral,
  type PriceQuote,
  type AvailableSlot,
  type BookingConfirmation,
  type HoldResult,
  type PublicEmployee,
  type PublicService,
  ReservedApiError,
} from '@/lib/api';
import { formatDate, formatTime, formatPrice } from '@/lib/format';
import { CountdownTimer } from '../CountdownTimer';

export function ContactStep({
  slug,
  service,
  employee,
  slot,
  hold,
  variantId = null,
  tenantName,
  onConfirm,
  onBack,
}: {
  slug: string;
  service: PublicService;
  employee: PublicEmployee;
  slot: AvailableSlot;
  hold: HoldResult;
  variantId?: string | null;
  tenantName: string;
  onConfirm: (confirmation: BookingConfirmation) => void;
  onBack: () => void;
}) {
  const t = useT();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const [marketing, setMarketing] = useState(false);
  const [forOther, setForOther] = useState(false);
  const mobile = service.mobile?.enabled ? service.mobile : null;
  const [visitAddress, setVisitAddress] = useState('');
  const [otherName, setOtherName] = useState('');
  const [otherRelation, setOtherRelation] = useState<
    'child' | 'partner' | 'parent' | 'friend' | 'other'
  >('child');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  // Sleva: náhled z API (last-minute / early bird hned, kód po „Použít“).
  const basePrice = hold.priceHellers ?? service.priceHellers;
  // Doporučovací odkaz ?ref=REF-… předvyplní kód.
  const refParam = useSearchParams().get('ref');
  const [promoInput, setPromoInput] = useState(refParam ?? '');
  const [referralCode, setReferralCode] = useState<string | null>(
    refParam?.toUpperCase().startsWith('REF-') ? refParam.toUpperCase() : null,
  );
  const [promoCode, setPromoCode] = useState<string | null>(null);
  const [quote, setQuote] = useState<PriceQuote | null>(null);
  const [promoError, setPromoError] = useState<string | null>(null);

  useEffect(() => {
    getPriceQuote(slug, {
      serviceId: service.id,
      startsAt: slot.startsAt,
      priceHellers: basePrice,
      variantId,
    })
      .then(setQuote)
      .catch(() => setQuote(null));
  }, [slug, service.id, slot.startsAt, basePrice, variantId]);

  async function applyPromo() {
    setPromoError(null);
    const code = promoInput.trim();
    if (!code) return;
    // Doporučovací kód (REF-…) cenu nemění — uplatní se po rezervaci (body oběma).
    if (code.toUpperCase().startsWith('REF-')) {
      setReferralCode(code.toUpperCase());
      return;
    }
    try {
      const q = await getPriceQuote(slug, {
        serviceId: service.id,
        startsAt: slot.startsAt,
        priceHellers: basePrice,
        code,
        variantId,
      });
      if (!q.codeValid) {
        setPromoError(t('promo.invalid'));
        return;
      }
      setPromoCode(code);
      setQuote(q);
    } catch {
      setPromoError(t('promo.invalid'));
    }
  }

  useEffect(() => {
    setError(null);
  }, [name, email, phone]);

  async function handleSubmit(ev: React.FormEvent) {
    ev.preventDefault();
    if (expired) return;
    if (!email.trim() && !phone.trim()) {
      setError(t('contact.emailOrPhone'));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const data = await confirmBooking(slug, {
        sessionToken: hold.sessionToken,
        customerName: name,
        customerEmail: email.trim() || null,
        customerPhone: phone || null,
        customerNote: note || null,
        marketingOptIn: marketing,
        promoCode,
        visitAddress: mobile ? visitAddress.trim() : null,
        forPerson:
          forOther && otherName.trim().length >= 2
            ? { name: otherName.trim(), relation: otherRelation }
            : null,
      });
      if (referralCode && email.trim()) {
        // Neplatný doporučovací kód rezervaci neruší.
        await redeemReferral(slug, referralCode, email.trim()).catch(() => undefined);
      }
      onConfirm({ ...data, customerEmail: email.trim() });
    } catch (e) {
      if (e instanceof ReservedApiError) {
        if (e.code === 'HOLD_EXPIRED') {
          setExpired(true);
          setError(t('contact.holdExpired'));
        } else if (e.code === 'TENANT_EMAIL_UNVERIFIED') {
          // Vlastní hláška, ne obecná chyba: klient musí pochopit, že problém
          // není u něj. Přes i18n, aby fungovala i v anglické verzi widgetu.
          setError(t('common.tenantUnverified'));
        } else {
          setError(e.message);
        }
      } else {
        setError(e instanceof Error ? e.message : t('contact.genericError'));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <h2 className="text-xl font-bold">{t('contact.title')}</h2>
        <button onClick={onBack} className="text-sm text-slate-500 hover:text-slate-900">
          {t('common.back')}
        </button>
      </div>

      <div className="bg-brand-50 border border-brand-100 rounded-lg p-4 space-y-2 text-sm">
        <div className="flex items-center justify-between">
          <div>
            <div className="font-semibold text-slate-900">{tenantName}</div>
            <div className="text-slate-600">{service.name}</div>
            <div className="text-slate-600">
              {employee.displayName ?? `${employee.firstName} ${employee.lastName}`}
            </div>
          </div>
          <div className="text-right">
            <div className="font-semibold">{formatDate(slot.startsAt)}</div>
            <div className="text-slate-700">
              {formatTime(slot.startsAt)} – {formatTime(slot.endsAt)}
            </div>
            <div className="text-slate-900 font-bold mt-1">
              {service.priceType === 'free' ? (
                t('price.free')
              ) : quote?.discount ? (
                <span data-testid="price-discounted">
                  <s className="text-slate-400 font-normal mr-1">
                    {formatPrice(
                      basePrice + (quote.surcharge?.surchargeHellers ?? 0),
                      service.currency,
                    )}
                  </s>
                  {formatPrice(quote.finalPriceHellers, service.currency)}
                </span>
              ) : quote?.surcharge ? (
                <span data-testid="price-surcharged">
                  {formatPrice(quote.finalPriceHellers, service.currency)}
                </span>
              ) : (
                `${service.priceType === 'from' ? `${t('price.from')} ` : ''}${formatPrice(basePrice, service.currency)}`
              )}
            </div>
            {quote?.surcharge && (
              <div className="text-xs text-amber-700">{quote.surcharge.label}</div>
            )}
            {mobile && mobile.travelFeeHellers > 0 && (
              <div className="text-xs text-slate-700" data-testid="travel-fee">
                + {t('mobile.fee')} {formatPrice(mobile.travelFeeHellers, service.currency)}
              </div>
            )}
            {quote?.discount && (
              <div className="text-xs text-emerald-700">{quote.discount.label}</div>
            )}
            {quote?.discount && quote.lowest30dHellers !== null && (
              <div className="text-xs text-slate-500" data-testid="lowest-30d">
                {t('price.lowest30d')} {formatPrice(quote.lowest30dHellers, service.currency)}
              </div>
            )}
          </div>
        </div>
        <CountdownTimer expiresAt={hold.expiresAt} onExpire={() => setExpired(true)} />
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-800 text-sm p-3 rounded">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="name">
            {t('contact.name')}
          </label>
          <input
            id="name"
            type="text"
            required
            minLength={2}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>
        <div>
          <p className="text-xs text-slate-500 mb-2">{t('contact.emailOrPhone')}</p>
          <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="email">
            {t('contact.email')}
          </label>
          <input
            id="email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="phone">
            {t('contact.phone')}
          </label>
          <input
            id="phone"
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+420 …"
            className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="note">
            {t('contact.note')}
          </label>
          <textarea
            id="note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>

        {mobile && (
          <div data-testid="visit-address">
            <label className="block text-sm font-medium mb-1" htmlFor="visit-address">
              {t('mobile.address')} *
            </label>
            <input
              id="visit-address"
              value={visitAddress}
              onChange={(e) => setVisitAddress(e.target.value)}
              required
              minLength={5}
              maxLength={300}
              autoComplete="street-address"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
            {mobile.areaNote && (
              <p className="text-xs text-slate-500 mt-1">
                {t('mobile.area')} {mobile.areaNote}
              </p>
            )}
          </div>
        )}

        <div className="text-sm text-slate-700 space-y-2" data-testid="for-other">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={forOther}
              onChange={(e) => setForOther(e.target.checked)}
            />
            {t('contact.forOther')}
          </label>
          {forOther && (
            <div className="flex flex-wrap gap-2">
              <input
                aria-label={t('contact.otherName')}
                placeholder={t('contact.otherName')}
                value={otherName}
                onChange={(e) => setOtherName(e.target.value)}
                required
                minLength={2}
                className="flex-1 min-w-40 px-3 py-2 border border-slate-300 rounded-lg"
              />
              <select
                aria-label={t('contact.relation')}
                value={otherRelation}
                onChange={(e) => setOtherRelation(e.target.value as typeof otherRelation)}
                className="px-3 py-2 border border-slate-300 rounded-lg"
              >
                {(['child', 'partner', 'parent', 'friend', 'other'] as const).map((r) => (
                  <option key={r} value={r}>
                    {t(`relation.${r}`)}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <label className="flex items-start gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={marketing}
            onChange={(e) => setMarketing(e.target.checked)}
            className="mt-1"
          />
          {t('contact.marketing')}
        </label>

        <div>
          <label className="block text-sm font-medium mb-1" htmlFor="promo">
            {t('promo.label')}
          </label>
          <div className="flex gap-2">
            <input
              id="promo"
              value={promoInput}
              onChange={(e) => setPromoInput(e.target.value)}
              className="flex-1 border border-slate-300 rounded-lg px-3 py-2 uppercase"
            />
            <button
              type="button"
              onClick={applyPromo}
              className="px-4 py-2 rounded-lg border border-slate-300 font-semibold"
            >
              {t('promo.apply')}
            </button>
          </div>
          {promoError && <p className="text-sm text-red-700 mt-1">{promoError}</p>}
          {referralCode && <p className="text-sm text-emerald-700 mt-1">{t('promo.referral')}</p>}
          {promoCode && quote?.discount?.kind === 'promo' && (
            <p className="text-sm text-emerald-700 mt-1">
              {t('promo.applied', { label: quote.discount.label })}
            </p>
          )}
        </div>

        <button
          type="submit"
          disabled={submitting || expired}
          className="w-full bg-brand-600 hover:bg-brand-700 text-white font-semibold py-3 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition"
        >
          {submitting ? t('contact.submitting') : t('contact.submit')}
        </button>

        <p className="text-xs text-slate-500 text-center">{t('contact.gdpr')}</p>
      </form>
    </div>
  );
}
