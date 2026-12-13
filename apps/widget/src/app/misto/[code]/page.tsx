'use client';

// Veřejná stránka sdílené provozovny: víc samostatných podniků pod jednou adresou,
// klient si vybere, u koho se objedná (vede na jejich vlastní rezervaci).

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { getSharedLocation, type SharedLocationView } from '@/lib/api';

export default function SharedLocationPage({ params }: { params: { code: string } }) {
  const [loc, setLoc] = useState<SharedLocationView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getSharedLocation(params.code)
      .then(setLoc)
      .catch((e) => setError(e instanceof Error ? e.message : 'Místo nenalezeno.'));
  }, [params.code]);

  if (error) return <p className="p-6 text-center text-red-700">{error}</p>;
  if (!loc) return <p className="p-6 text-center text-slate-500">Načítám…</p>;
  return (
    <main className="max-w-xl mx-auto p-6 space-y-4" data-testid="shared-location">
      <h1 className="text-2xl font-bold">{loc.name}</h1>
      {loc.address && <p className="text-slate-600">{loc.address}</p>}
      <p className="text-sm text-slate-500">Vyberte, u koho se chcete objednat:</p>
      <ul className="space-y-2">
        {loc.businesses.map((b) => (
          <li key={b.slug}>
            <Link
              href={`/${b.slug}`}
              className="block p-4 border border-slate-200 rounded-lg hover:border-brand-500 hover:shadow-md font-semibold"
            >
              {b.name}
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
