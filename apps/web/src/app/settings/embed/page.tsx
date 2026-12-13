'use client';

// Sprint 8.1: Embed code generator — tenant zkopiruje a vlozi na svuj web.
//
// Generuje 3 varianty:
//   1. Iframe responzivni (nejjednodussi)
//   2. Iframe s auto-resize (postMessage listener)
//   3. Tlacitko + popup (otevre widget v novem okne)

import { BookingQr } from './BookingQr';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { NavHeader } from '@/components/NavHeader';
import { clearAuth, getAccessToken, getTenantSlug, AdminApiError } from '@/lib/api';
import { NAZEV_PRODUKTU, kontakt } from '@/lib/znacka';

const WIDGET_URL = process.env.NEXT_PUBLIC_WIDGET_URL ?? 'http://localhost:4004';

type EmbedKind =
  | 'sdk'
  | 'sdk-modal'
  | 'timetable'
  | 'calendar'
  | 'iframe-resize'
  | 'iframe'
  | 'button';

export default function EmbedSettingsPage() {
  const router = useRouter();
  // Slug je v localStorage, který server nezná. Kdyby se četl rovnou při
  // renderu, server by vždy spadl do větve "nepodařilo načíst" a prohlížeč by
  // vykreslil celou stránku → React by ty dva stromy nespároval a serverový
  // render zahodil. Proto ho doplňujeme až po připojení v prohlížeči a do té
  // doby rozlišujeme "ještě nevím" (null) od "není" (prázdný řetězec).
  const [slug, setSlug] = useState<string | null>(null);
  const [kind, setKind] = useState<EmbedKind>('sdk');
  const [lang, setLang] = useState<'cs' | 'en'>('cs');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!getAccessToken()) router.replace('/login');
  }, [router]);

  useEffect(() => {
    setSlug(getTenantSlug() ?? '');
  }, []);

  if (slug === null) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-slate-400">Načítám…</div>
      </div>
    );
  }

  if (!slug) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-slate-500">Tenant slug se nepodařilo načíst.</div>
      </div>
    );
  }

  const widgetSrc = `${WIDGET_URL}/${slug}${lang === 'en' ? '?lang=en' : ''}`;

  const SNIPPETS: Record<EmbedKind, { label: string; description: string; code: string }> = {
    sdk: {
      label: '⭐ 1-řádkový script (nejjednodušší)',
      description: `Vlož jeden řádek a ${NAZEV_PRODUKTU} automaticky vytvoří widget s auto-resize. Žádný iframe ručně, žádný extra JS.`,
      code: `<script src="${WIDGET_URL}/embed.js" data-slug="${slug}"${
        lang === 'en' ? ' data-lang="en"' : ''
      } defer></script>`,
    },
    'sdk-modal': {
      label: '⭐ 1-řádkový script — popup tlačítko',
      description:
        'Místo iframe se vloží tlačítko, které otevře widget v modal okně. Jeden řádek, vše vyřešeno.',
      code: `<script src="${WIDGET_URL}/embed.js" data-slug="${slug}"${
        lang === 'en' ? ' data-lang="en"' : ''
      } data-mode="modal" data-button-text="Rezervovat termín" defer></script>`,
    },
    timetable: {
      label: '📅 Rozvrh lekcí (timetable)',
      description:
        'Týdenní mřížka skupinových lekcí s volnými místy a přihlášením/pořadníkem přímo na stránce. Pro fitness/EMS/jógu. Doporučená širší šířka.',
      code: `<script src="${WIDGET_URL}/embed.js" data-slug="${slug}"${
        lang === 'en' ? ' data-lang="en"' : ''
      } data-view="timetable" data-max-width="1000" defer></script>`,
    },
    calendar: {
      label: '🗓️ Měsíční kalendář (objednání 1:1)',
      description:
        'Měsíční kalendář dostupnosti — návštěvník vybere den, čas a objedná se. Pro 1:1 služby (barber, ordinace, konzultace). Klient si vybere službu v rozbalovátku.',
      code: `<script src="${WIDGET_URL}/embed.js" data-slug="${slug}"${
        lang === 'en' ? ' data-lang="en"' : ''
      } data-view="calendar" defer></script>`,
    },
    iframe: {
      label: 'Jednoduchý iframe (pokročilé)',
      description:
        'Fixní výška 800px. Funguje všude. Vhodné když nepotřebuješ aby se výška měnila podle obsahu.',
      code: `<iframe
  src="${widgetSrc}"
  width="100%"
  height="800"
  style="border:0; max-width:600px;"
  title="Online rezervace"
></iframe>`,
    },
    'iframe-resize': {
      label: 'Iframe s auto-resize (doporučené)',
      description:
        'Výška iframe se automaticky přizpůsobuje obsahu widgetu — žádný scroll uvnitř. Vyžaduje malý JS snippet.',
      code: `<iframe
  id="reserved-widget"
  src="${widgetSrc}"
  width="100%"
  height="600"
  style="border:0; max-width:600px;"
  title="Online rezervace"
></iframe>
<script>
  window.addEventListener('message', function(e) {
    if (e.data && e.data.type === 'reserved:resize') {
      var f = document.getElementById('reserved-widget');
      if (f) f.style.height = e.data.height + 'px';
    }
  });
</script>`,
    },
    button: {
      label: 'Tlačítko (popup)',
      description:
        'Místo iframe na stránce zobrazíme tlačítko, které otevře widget v novém okně. Vhodné pokud chceš mít rezervaci minimalistickou.',
      code: `<a
  href="${widgetSrc}"
  target="_blank"
  rel="noopener"
  style="display:inline-block; background:#3b82f6; color:#fff; padding:12px 24px; border-radius:8px; text-decoration:none; font-weight:600;"
>
  Rezervovat online →
</a>`,
    },
  };

  async function copyCode(): Promise<void> {
    try {
      await navigator.clipboard.writeText(SNIPPETS[kind].code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      alert('Kopírování selhalo. Označ kód a zkopíruj ručně.');
    }
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <NavHeader />
      <main className="max-w-4xl mx-auto p-6">
        <h1 className="text-3xl font-bold mb-2">Vložit widget na můj web</h1>
        <p className="text-slate-600 mb-8">
          Zkopíruj jeden z níže uvedených kódů a vlož ho na svůj web tam, kam chceš rezervační
          formulář. Funguje na všech systémech (Wordpress, Squarespace, Wix, vlastní web…).
        </p>

        {/* Varianty */}
        <BookingQr url={`${WIDGET_URL}/${slug}`} />
        <section className="bg-white border border-slate-200 rounded-xl p-6 mb-6">
          <h2 className="font-bold text-lg mb-3">1. Vyber způsob vložení</h2>
          <div className="space-y-2">
            {(Object.keys(SNIPPETS) as EmbedKind[]).map((k) => (
              <label
                key={k}
                className={`block border-2 rounded-lg p-3 cursor-pointer transition ${
                  kind === k
                    ? 'border-brand-500 bg-brand-50'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <input
                  type="radio"
                  name="kind"
                  value={k}
                  checked={kind === k}
                  onChange={() => setKind(k)}
                  className="mr-2"
                />
                <strong>{SNIPPETS[k].label}</strong>
                <p className="text-sm text-slate-600 mt-1 ml-6">{SNIPPETS[k].description}</p>
              </label>
            ))}
          </div>
        </section>

        {/* Jazyk */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 mb-6">
          <h2 className="font-bold text-lg mb-3">2. Jazyk widgetu</h2>
          <div className="flex gap-3">
            <label className="cursor-pointer">
              <input
                type="radio"
                name="lang"
                value="cs"
                checked={lang === 'cs'}
                onChange={() => setLang('cs')}
                className="mr-2"
              />
              Čeština
            </label>
            <label className="cursor-pointer">
              <input
                type="radio"
                name="lang"
                value="en"
                checked={lang === 'en'}
                onChange={() => setLang('en')}
                className="mr-2"
              />
              English
            </label>
          </div>
          <p className="text-xs text-slate-500 mt-2">
            Pokud potřebuješ obě verze, vlož na svůj web 2 widgety s různým jazykem.
          </p>
        </section>

        {/* Snippet */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 mb-6">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-bold text-lg">3. Zkopíruj kód</h2>
            <button
              onClick={copyCode}
              className="bg-brand-600 hover:bg-brand-700 text-white font-semibold px-4 py-2 rounded-lg text-sm"
            >
              {copied ? '✓ Zkopírováno' : '📋 Zkopírovat kód'}
            </button>
          </div>
          <pre className="bg-slate-900 text-slate-100 p-4 rounded-lg overflow-x-auto text-xs">
            <code>{SNIPPETS[kind].code}</code>
          </pre>
        </section>

        {/* Instrukce pro platformy */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 mb-6">
          <h2 className="font-bold text-lg mb-3">4. Vlož na svůj web</h2>

          <details className="mb-3">
            <summary className="cursor-pointer font-semibold">📝 Wordpress</summary>
            <ol className="text-sm text-slate-700 mt-2 ml-6 space-y-1 list-decimal">
              <li>Vytvoř novou stránku nebo edituj existující</li>
              <li>
                Přepni do <strong>HTML / Code</strong> bloku (ne Visual)
              </li>
              <li>Vlož kód</li>
              <li>Publikuj</li>
            </ol>
          </details>

          <details className="mb-3">
            <summary className="cursor-pointer font-semibold">🟦 Squarespace</summary>
            <ol className="text-sm text-slate-700 mt-2 ml-6 space-y-1 list-decimal">
              <li>
                Edit stránku → přidat blok → <strong>Code</strong>
              </li>
              <li>Vlož kód</li>
              <li>Save</li>
            </ol>
          </details>

          <details className="mb-3">
            <summary className="cursor-pointer font-semibold">⚡ Webflow</summary>
            <ol className="text-sm text-slate-700 mt-2 ml-6 space-y-1 list-decimal">
              <li>
                Drag <strong>Embed</strong> element z Add panelu
              </li>
              <li>Vlož kód do dialogu</li>
              <li>Publish</li>
            </ol>
          </details>

          <details className="mb-3">
            <summary className="cursor-pointer font-semibold">🛠️ Vlastní web / HTML</summary>
            <p className="text-sm text-slate-700 mt-2 ml-6">
              Vlož kód mezi <code>&lt;body&gt;</code> tagy tam, kam chceš rezervační formulář. Žádné
              dependencies, vše je samostatné.
            </p>
          </details>

          <details>
            <summary className="cursor-pointer font-semibold">🛍️ Shopify, Wix, jiné</summary>
            <p className="text-sm text-slate-700 mt-2 ml-6">
              Většina platforem má <strong>Embed HTML / Custom Code</strong> blok. Hledej v editoru
              stránky. Pokud nemůžeš najít, napiš na{' '}
              <a href={`mailto:${kontakt('podpora')}`} className="text-brand-700 hover:underline">
                {kontakt('podpora')}
              </a>{' '}
              — pomůžeme.
            </p>
          </details>
        </section>

        {/* Měření konverzí */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 mb-6">
          <h2 className="font-bold text-lg mb-3">
            5. Měření rezervací (Meta pixel, Google Analytics)
          </h2>
          <p className="text-sm text-slate-700 mb-3">
            Když zákazník dokončí rezervaci ve vloženém widgetu, váš web se to dozví — reklama tak
            může počítat rezervace jako konverze. Platí pro vložení přes <code>embed.js</code>.
          </p>
          <ul className="text-sm text-slate-700 ml-6 space-y-2 list-disc">
            <li>
              <strong>Google Tag Manager</strong> — nic nenastavujete. Do <code>dataLayer</code> se
              zapíše událost <code>reserved_booking</code> s hodnotou a měnou.
            </li>
            <li>
              <strong>Meta pixel</strong> — přidejte do kódu{' '}
              <code>data-meta-event=&quot;Schedule&quot;</code> (nebo <code>Purchase</code>). Pixel
              musí být na stránce nainstalovaný. Událost nese <code>eventID</code> pro deduplikaci s
              Conversions API.
            </li>
            <li>
              <strong>Google Analytics 4</strong> — přidejte{' '}
              <code>data-ga-event=&quot;purchase&quot;</code>.
            </li>
            <li>
              <strong>Vlastní kód</strong> —{' '}
              <code>window.addEventListener(&apos;reserved:booking&apos;, (e) =&gt; …)</code>, údaje
              jsou v <code>e.detail</code>.
            </li>
          </ul>
        </section>

        {/* Preview link */}
        <section className="bg-amber-50 border border-amber-200 rounded-xl p-6">
          <h2 className="font-bold mb-2">💡 Vyzkoušej widget před vložením</h2>
          <p className="text-sm text-slate-700 mb-3">
            Otevři widget v novém okně a projdi celý flow rezervace tak, jak ho uvidí klient.
          </p>
          <a
            href={widgetSrc}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block bg-white border border-slate-300 hover:border-brand-500 text-slate-900 font-semibold px-4 py-2 rounded-lg"
          >
            Otevřít widget {lang === 'en' && '(EN)'} →
          </a>
        </section>
      </main>
    </div>
  );
}
