'use client';

import { useT } from '@/i18n/I18nProvider';
import type { BookingConfirmation } from '@/lib/api';
import { IntakeForms } from '../IntakeForms';
import { formatDate, formatPrice, formatTime } from '@/lib/format';

export function ConfirmationStep({
  confirmation,
  tenantName,
  slug,
  serviceId,
  onNew,
}: {
  confirmation: BookingConfirmation;
  tenantName: string;
  slug: string;
  serviceId: string | null;
  onNew: () => void;
}) {
  const t = useT();
  return (
    <div className="text-center space-y-6 py-4">
      <div className="text-6xl">✅</div>
      <div>
        <h2 className="text-2xl font-bold">{t('confirm.title')}</h2>
        <p className="text-slate-600 mt-2">{t('confirm.thanks', { tenant: tenantName })}</p>
        {confirmation.status === 'pending' && (
          <p className="mt-2 text-amber-700 font-medium" data-testid="pending-note">
            {t('confirm.pending')}
          </p>
        )}
      </div>

      {serviceId && confirmation.customerEmail && (
        <IntakeForms
          slug={slug}
          serviceId={serviceId}
          bookingId={confirmation.id}
          email={confirmation.customerEmail}
        />
      )}

      <div className="bg-slate-50 border border-slate-200 rounded-lg p-5 max-w-md mx-auto text-left">
        <dl className="space-y-2">
          <div className="flex justify-between">
            <dt className="text-slate-500">{t('confirm.reference')}</dt>
            <dd className="font-mono font-semibold">{confirmation.referenceCode}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-500">{t('confirm.day')}</dt>
            <dd className="font-semibold">{formatDate(confirmation.startsAt)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-500">{t('confirm.time')}</dt>
            <dd className="font-semibold">
              {formatTime(confirmation.startsAt)} – {formatTime(confirmation.endsAt)}
            </dd>
          </div>
        </dl>
      </div>

      {confirmation.deposit && (
        <div
          className="bg-amber-50 border border-amber-300 rounded-lg p-5 max-w-md mx-auto text-left space-y-3"
          data-testid="deposit"
        >
          <h3 className="font-bold">
            {t('deposit.title', {
              amount: formatPrice(
                confirmation.deposit.depositHellers,
                confirmation.currency ?? 'CZK',
              ),
            })}
          </h3>
          <p className="text-sm text-slate-700">{t('deposit.text')}</p>
          <a
            href={confirmation.deposit.checkoutUrl}
            target="_top"
            rel="noopener"
            className="block text-center px-4 py-2 rounded-lg bg-brand-600 text-white font-semibold"
          >
            {t('deposit.pay')}
          </a>
        </div>
      )}

      <button onClick={onNew} className="text-brand-600 hover:text-brand-700 font-semibold">
        {t('confirm.newBooking')}
      </button>
    </div>
  );
}
