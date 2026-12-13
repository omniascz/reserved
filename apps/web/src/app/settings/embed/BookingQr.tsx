'use client';

// Odkaz na rezervaci + QR kód ke stažení (letáky, vizitky, samolepky, výloha).
// QR se generuje v prohlížeči — odkaz se neposílá žádné cizí službě.

import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export function BookingQr({ url }: { url: string }) {
  const [png, setPng] = useState<string | null>(null);
  const [svg, setSvg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    // Velké rozlišení kvůli tisku; úroveň opravy M snese i drobné poškození.
    QRCode.toDataURL(url, { width: 1024, margin: 2, errorCorrectionLevel: 'M' })
      .then(setPng)
      .catch(() => setPng(null));
    QRCode.toString(url, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' })
      .then((s) => setSvg(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(s)}`))
      .catch(() => setSvg(null));
  }, [url]);

  return (
    <section
      className="bg-white border border-slate-200 rounded-xl p-6 mb-6"
      data-testid="booking-qr"
    >
      <h2 className="font-bold text-lg mb-3">Odkaz a QR kód na rezervaci</h2>
      <div className="flex flex-wrap gap-6 items-start">
        {png && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={png}
            alt={`QR kód: ${url}`}
            className="w-40 h-40 border border-slate-200 rounded"
          />
        )}
        <div className="space-y-3 text-sm flex-1 min-w-60">
          <p>
            Odkaz pro Instagram, Facebook, WhatsApp nebo SMS:{' '}
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className="text-brand-700 break-all"
              data-testid="booking-url"
            >
              {url}
            </a>
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="px-3 py-1.5 rounded border border-slate-300"
              onClick={async () => {
                await navigator.clipboard.writeText(url);
                setCopied(true);
              }}
            >
              {copied ? 'Zkopírováno' : 'Kopírovat odkaz'}
            </button>
            {png && (
              <a
                href={png}
                download="rezervace-qr.png"
                className="px-3 py-1.5 rounded bg-brand-600 text-white font-semibold"
              >
                Stáhnout QR (PNG)
              </a>
            )}
            {svg && (
              <a
                href={svg}
                download="rezervace-qr.svg"
                className="px-3 py-1.5 rounded border border-slate-300"
              >
                Stáhnout QR (SVG pro tiskárnu)
              </a>
            )}
          </div>
          <p className="text-xs text-slate-500">
            QR vytiskněte na vizitky, letáky, samolepky nebo do výlohy — po naskenování se otevře
            rezervace.
          </p>
        </div>
      </div>
    </section>
  );
}
