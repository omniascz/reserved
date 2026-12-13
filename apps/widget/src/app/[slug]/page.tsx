'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { getTenantInfo, type TenantInfo } from '@/lib/api';
import { ReservedApiError } from '@/lib/api';
import { BookingFlow } from '@/components/BookingFlow';
import { I18nProvider, useT } from '@/i18n/I18nProvider';
import { isLang } from '@/i18n/messages';
import { themeToCss } from '@/lib/theme';
import { initAutoResize } from '@/lib/auto-resize';

export default function TenantWidgetPage({ params }: { params: { slug: string } }) {
  const searchParams = useSearchParams();
  const langParam = searchParams.get('lang');
  const lang = isLang(langParam) ? langParam : 'cs';

  return (
    <I18nProvider lang={lang}>
      <PageInner slug={params.slug} />
    </I18nProvider>
  );
}

function PageInner({ slug }: { slug: string }) {
  const t = useT();
  // Návrat z platební brány po zaplacení zálohy (?zaloha=REFERENCE).
  const depositRef = useSearchParams().get('zaloha');
  const [tenant, setTenant] = useState<TenantInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getTenantInfo(slug)
      .then(setTenant)
      .catch((err) => {
        if (err instanceof ReservedApiError) {
          setError(err.message);
        } else {
          setError(t('cantLoad'));
        }
      });
  }, [slug, t]);

  // Auto-resize iframe (Sprint 8.1) — když je widget embed
  useEffect(() => {
    return initAutoResize();
  }, [tenant]);

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="max-w-md text-center space-y-3">
          <div className="text-5xl">😕</div>
          <h1 className="text-2xl font-bold">{t('notFound')}</h1>
          <p className="text-slate-600">{error}</p>
          <p className="text-sm text-slate-500">{t('notFoundHelp')}</p>
        </div>
      </div>
    );
  }

  if (!tenant) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-slate-400">{t('loading')}</div>
      </div>
    );
  }

  return (
    <>
      {/* Aplikuje tenant theme přes CSS custom properties */}
      <style dangerouslySetInnerHTML={{ __html: themeToCss(tenant.theme) }} />

      <div className="min-h-screen p-4 md:p-8">
        <div className="max-w-3xl mx-auto">
          {depositRef && (
            <div
              className="mb-4 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg p-3 text-sm"
              role="status"
            >
              {t('deposit.returned', { ref: depositRef })}
            </div>
          )}
          <header className="mb-6 flex items-center gap-3">
            {tenant.theme?.logoUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={tenant.theme.logoUrl} alt={tenant.name} className="h-12 w-auto" />
            )}
            <div>
              <p className="text-sm text-brand-600 font-semibold uppercase tracking-wide">
                {t('onlineBooking')}
              </p>
              <h1 className="text-3xl md:text-4xl font-bold">{tenant.name}</h1>
            </div>
          </header>
          <BookingFlow slug={slug} tenantName={tenant.name} />
        </div>
      </div>
    </>
  );
}
