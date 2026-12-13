'use client';

// Fotky z návštěvy (před/po). Zmenšení v prohlížeči (max 1280 px, JPEG) kvůli
// limitu API; zobrazení přes přihlášené stažení → lokální blob URL.

import { useEffect, useState } from 'react';
import {
  clientPhotoObjectUrl,
  deleteClientPhoto,
  listBookingPhotos,
  uploadBookingPhoto,
  type ClientPhoto,
} from '@/lib/api';

async function shrinkToJpeg(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.82).split(',')[1]!;
}

export function ClientPhotos({ bookingId }: { bookingId: string }) {
  const [photos, setPhotos] = useState<Array<ClientPhoto & { url?: string }>>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let urls: string[] = [];
    let alive = true;
    listBookingPhotos(bookingId)
      .then(async (list) => {
        const withUrls = await Promise.all(
          list.map(async (p) => ({
            ...p,
            url: await clientPhotoObjectUrl(p.id).catch(() => undefined),
          })),
        );
        urls = withUrls.flatMap((p) => (p.url ? [p.url] : []));
        if (alive) setPhotos(withUrls);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [bookingId]);

  async function add(file: File) {
    setBusy(true);
    setError(null);
    try {
      const p = await uploadBookingPhoto(bookingId, {
        contentType: 'image/jpeg',
        dataBase64: await shrinkToJpeg(file),
        note: note.trim() || null,
      });
      setPhotos((ps) => [{ ...p, url: URL.createObjectURL(file) }, ...ps]);
      setNote('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Nahrání se nepodařilo.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="mt-4 border-t border-slate-200 pt-4 space-y-2 text-sm"
      data-testid="client-photos"
    >
      <h4 className="font-semibold">Fotky z návštěvy</h4>
      <p className="text-xs text-slate-500">
        Vidí je jen personál salonu (nejsou na žádné veřejné adrese).
      </p>
      <div className="flex flex-wrap gap-2">
        {photos.map((p) => (
          <figure key={p.id} className="w-28">
            {p.url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={p.url}
                alt={p.note ?? 'Fotka z návštěvy'}
                className="w-28 h-28 object-cover rounded border border-slate-200"
              />
            ) : (
              <div className="w-28 h-28 bg-slate-100 rounded" />
            )}
            {p.note && (
              <figcaption className="text-xs text-slate-500 truncate">{p.note}</figcaption>
            )}
            <button
              type="button"
              className="text-xs text-red-600"
              onClick={async () => {
                if (!window.confirm('Smazat fotku?')) return;
                await deleteClientPhoto(p.id);
                setPhotos((ps) => ps.filter((x) => x.id !== p.id));
              }}
            >
              Smazat
            </button>
          </figure>
        ))}
      </div>
      <div className="flex flex-wrap gap-2 items-center">
        <input
          aria-label="Popisek fotky"
          placeholder="Popisek (např. před / po)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className="border border-slate-300 rounded px-2 py-1.5"
        />
        <label className="px-3 py-1.5 rounded bg-slate-800 text-white cursor-pointer">
          {busy ? 'Nahrávám…' : 'Přidat fotku'}
          <input
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void add(f);
            }}
          />
        </label>
      </div>
      {error && <p className="text-red-700">{error}</p>}
    </section>
  );
}
