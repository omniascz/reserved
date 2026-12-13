'use client';

// Grafika na sociální sítě a letáky ze šablon (Booksy mezera 12). Vše se kreslí
// v prohlížeči (canvas) v barvách salonu a stáhne jako PNG; nic se nikam neposílá.

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import { NavHeader } from '@/components/NavHeader';
import {
  getAccessToken,
  getPublicTenantName,
  getTenantSlug,
  getTheme,
  listReviews,
  listServices,
  type AdminReview,
  type AdminService,
} from '@/lib/api';

const WIDGET_URL = process.env.NEXT_PUBLIC_WIDGET_URL ?? 'http://localhost:4004';

const FORMATS = {
  post: { label: 'Příspěvek 1080×1080', w: 1080, h: 1080 },
  story: { label: 'Story 1080×1920', w: 1080, h: 1920 },
  a5: { label: 'Leták A5 k tisku (300 dpi)', w: 1748, h: 2480 },
} as const;
type Format = keyof typeof FORMATS;

const TEMPLATES = {
  promo: 'Akce / sleva',
  review: 'Recenze klienta',
  prices: 'Ceník',
  flyer: 'Leták s QR kódem na rezervaci',
} as const;
type Template = keyof typeof TEMPLATES;

/** Zalomí text do řádků podle šířky; vrací y pod posledním řádkem. */
function wrap(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxW: number,
  lh: number,
) {
  let line = '';
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxW && line) {
      ctx.fillText(line, x, y);
      line = word;
      y += lh;
    } else line = next;
  }
  if (line) ctx.fillText(line, x, y);
  return y + lh;
}

/** Načte obrázek; když nejde (chybí, cizí server bez CORS), vrátí null – grafika se nakreslí bez něj. */
function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((ok) => {
    const img = new Image();
    img.crossOrigin = 'anonymous'; // jinak by canvas nešel stáhnout
    img.onload = () => ok(img);
    img.onerror = () => ok(null);
    img.src = src;
  });
}

/** Obrázek přes celou plochu se zachováním poměru (jako CSS object-fit: cover). */
function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, w: number, h: number) {
  const k = Math.max(w / img.width, h / img.height);
  const iw = img.width * k;
  const ih = img.height * k;
  ctx.drawImage(img, (w - iw) / 2, (h - ih) / 2, iw, ih);
}

const kc = (h: number) => `${(h / 100).toLocaleString('cs-CZ')} Kč`;

export default function GraphicsPage() {
  const router = useRouter();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [template, setTemplate] = useState<Template>('promo');
  const [format, setFormat] = useState<Format>('post');
  const [salon, setSalon] = useState('');
  const [color, setColor] = useState('#1f2937');
  const [headline, setHeadline] = useState('−20 % na první střih');
  const [text, setText] = useState('Platí do konce měsíce. Objednejte se online.');
  const [reviews, setReviews] = useState<AdminReview[]>([]);
  const [reviewId, setReviewId] = useState('');
  const [services, setServices] = useState<AdminService[]>([]);
  const [withQr, setWithQr] = useState(true);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [withLogo, setWithLogo] = useState(true);
  /** Fotka z počítače jako pozadí (zůstává v prohlížeči, nikam se nenahrává). */
  const [photo, setPhoto] = useState<string | null>(null);
  const slug = typeof window === 'undefined' ? null : getTenantSlug();
  const url = slug ? `${WIDGET_URL}/${slug}` : '';

  useEffect(() => {
    if (!getAccessToken()) {
      router.replace('/login');
      return;
    }
    getTheme()
      .then((t) => {
        if (t.primaryColor) setColor(t.primaryColor);
        if (t.logoUrl) setLogoUrl(t.logoUrl);
      })
      .catch(() => undefined);
    listReviews()
      .then((r) => {
        const good = r.filter((x) => x.status === 'published' && x.comment && x.rating >= 4);
        setReviews(good);
        if (good[0]) setReviewId(good[0].id);
      })
      .catch(() => undefined);
    listServices()
      .then(setServices)
      .catch(() => undefined);
    if (slug)
      getPublicTenantName(slug)
        .then(setSalon)
        .catch(() => undefined);
  }, [router, slug]);

  const draw = useCallback(async () => {
    const c = canvasRef.current;
    if (!c) return;
    const { w, h } = FORMATS[format];
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    const s = w / 1080; // měřítko písma
    const pad = 80 * s;
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, w, h);
    const bg = photo ? await loadImage(photo) : null;
    if (bg) {
      drawCover(ctx, bg, w, h);
      // Ztmavení v barvě salonu, aby byl bílý text čitelný i na světlé fotce.
      ctx.globalAlpha = 0.72;
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
    } else {
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.beginPath();
      ctx.arc(w * 0.9, h * 0.1, w * 0.45, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'top';
    ctx.font = `600 ${40 * s}px system-ui, sans-serif`;
    let nameX = pad;
    const logo = withLogo && logoUrl ? await loadImage(logoUrl) : null;
    if (logo) {
      const lh = 90 * s;
      const lw = (logo.width / logo.height) * lh;
      ctx.drawImage(logo, pad, pad - 25 * s, lw, lh);
      nameX = pad + lw + 24 * s;
    }
    ctx.fillText(salon.toUpperCase(), nameX, pad);
    let y = pad + 140 * s;
    const maxW = w - 2 * pad;
    if (template === 'promo' || template === 'flyer') {
      ctx.font = `800 ${(template === 'flyer' ? 96 : 110) * s}px system-ui, sans-serif`;
      y = wrap(ctx, headline, pad, y, maxW, 120 * s);
      ctx.font = `400 ${46 * s}px system-ui, sans-serif`;
      y = wrap(ctx, text, pad, y + 30 * s, maxW, 60 * s);
    } else if (template === 'review') {
      const r = reviews.find((x) => x.id === reviewId);
      ctx.font = `700 ${80 * s}px system-ui, sans-serif`;
      ctx.fillStyle = '#facc15';
      ctx.fillText('★'.repeat(r?.rating ?? 5), pad, y);
      ctx.fillStyle = '#ffffff';
      ctx.font = `italic 500 ${58 * s}px Georgia, serif`;
      y = wrap(ctx, `„${r?.comment ?? 'Vyberte recenzi'}“`, pad, y + 140 * s, maxW, 76 * s);
      ctx.font = `400 ${40 * s}px system-ui, sans-serif`;
      ctx.fillText('— spokojený klient', pad, y + 20 * s);
    } else {
      ctx.font = `800 ${90 * s}px system-ui, sans-serif`;
      ctx.fillText('Ceník', pad, y);
      y += 150 * s;
      ctx.font = `500 ${44 * s}px system-ui, sans-serif`;
      for (const sv of services.slice(0, format === 'post' ? 7 : 12)) {
        ctx.fillText(sv.name, pad, y);
        const p = kc(sv.priceHellers);
        ctx.fillText(p, w - pad - ctx.measureText(p).width, y);
        y += 72 * s;
      }
    }
    // Patička: QR + odkaz na rezervaci.
    const qrSize = (template === 'flyer' ? 520 : 260) * s;
    if (withQr && url) {
      const data = await QRCode.toDataURL(url, { width: Math.round(qrSize), margin: 1 });
      const img = new Image();
      await new Promise((ok) => {
        img.onload = ok;
        img.src = data;
      });
      ctx.drawImage(img, w - pad - qrSize, h - pad - qrSize, qrSize, qrSize);
    }
    ctx.fillStyle = '#ffffff';
    ctx.font = `600 ${38 * s}px system-ui, sans-serif`;
    ctx.fillText('Rezervace online', pad, h - pad - 110 * s);
    ctx.font = `400 ${30 * s}px system-ui, sans-serif`;
    wrap(
      ctx,
      url.replace(/^https?:\/\//, ''),
      pad,
      h - pad - 55 * s,
      w - 3 * pad - (withQr ? qrSize : 0),
      36 * s,
    );
  }, [
    format,
    color,
    salon,
    template,
    headline,
    text,
    reviews,
    reviewId,
    services,
    withQr,
    url,
    photo,
    logoUrl,
    withLogo,
  ]);

  useEffect(() => {
    void draw();
  }, [draw]);

  return (
    <div className="min-h-screen flex flex-col">
      <NavHeader />
      <main className="flex-1 p-6 max-w-6xl mx-auto w-full grid md:grid-cols-[320px_1fr] gap-6">
        <div className="space-y-3 text-sm" data-testid="graphics-form">
          <h2 className="text-2xl font-bold">Grafika a letáky</h2>
          <label className="block">
            Šablona
            <select
              className="w-full border rounded px-2 py-1"
              value={template}
              onChange={(e) => setTemplate(e.target.value as Template)}
            >
              {Object.entries(TEMPLATES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            Formát
            <select
              className="w-full border rounded px-2 py-1"
              value={format}
              onChange={(e) => setFormat(e.target.value as Format)}
            >
              {Object.entries(FORMATS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            Název salonu
            <input
              className="w-full border rounded px-2 py-1"
              value={salon}
              onChange={(e) => setSalon(e.target.value)}
            />
          </label>
          <label className="flex items-center gap-2">
            Barva <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
          </label>
          {(template === 'promo' || template === 'flyer') && (
            <>
              <label className="block">
                Nadpis
                <input
                  className="w-full border rounded px-2 py-1"
                  value={headline}
                  maxLength={80}
                  onChange={(e) => setHeadline(e.target.value)}
                />
              </label>
              <label className="block">
                Text
                <textarea
                  className="w-full border rounded px-2 py-1"
                  rows={3}
                  maxLength={200}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
              </label>
            </>
          )}
          {template === 'review' && (
            <label className="block">
              Recenze (4–5 ★ se zveřejněným textem)
              <select
                className="w-full border rounded px-2 py-1"
                value={reviewId}
                onChange={(e) => setReviewId(e.target.value)}
              >
                {reviews.length === 0 && <option value="">Zatím žádná vhodná recenze</option>}
                {reviews.map((r) => (
                  <option key={r.id} value={r.id}>
                    {'★'.repeat(r.rating)} {r.comment!.slice(0, 50)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {logoUrl && (
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={withLogo}
                onChange={(e) => setWithLogo(e.target.checked)}
              />{' '}
              Logo salonu
            </label>
          )}
          <label className="block">
            Fotka na pozadí (z počítače)
            <input
              type="file"
              accept="image/*"
              className="block w-full text-xs mt-1"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (photo) URL.revokeObjectURL(photo);
                setPhoto(f ? URL.createObjectURL(f) : null);
              }}
            />
          </label>
          {photo && (
            <button
              type="button"
              className="text-xs text-red-700 hover:underline"
              onClick={() => setPhoto(null)}
            >
              Odebrat fotku
            </button>
          )}
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={withQr} onChange={(e) => setWithQr(e.target.checked)} />{' '}
            QR kód na rezervaci
          </label>
          <button
            type="button"
            className="w-full bg-brand-600 hover:bg-brand-700 text-white font-semibold px-3 py-2 rounded"
            onClick={() => {
              const a = document.createElement('a');
              a.download = `${template}-${format}.png`;
              a.href = canvasRef.current!.toDataURL('image/png');
              a.click();
            }}
          >
            Stáhnout PNG
          </button>
          <p className="text-xs text-slate-500">
            Obrázek nahrajte na Instagram / Facebook, leták A5 vytiskněte.
          </p>
        </div>
        <canvas
          ref={canvasRef}
          data-testid="graphics-canvas"
          className="w-full h-auto border border-slate-200 rounded shadow-sm max-h-[80vh] object-contain"
          aria-label="Náhled grafiky"
        />
      </main>
    </div>
  );
}
