'use client';

// Doplňky služby (např. „Mytí vlasů“ +10 min, +100 Kč). Zákazník je vybírá ve widgetu.
// Tlačítka jsou type="button" — komponenta leží uvnitř formuláře služby.

import { useCallback, useEffect, useState } from 'react';
import {
  createServiceAddon,
  deleteServiceAddon,
  listServiceAddons,
  type ServiceAddon,
} from '@/lib/api';

export function ServiceAddonsEditor({ serviceId }: { serviceId: string }) {
  const [items, setItems] = useState<ServiceAddon[]>([]);
  const [name, setName] = useState('');
  const [minutes, setMinutes] = useState('');
  const [priceKc, setPriceKc] = useState('');
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(
    () =>
      listServiceAddons(serviceId)
        .then(setItems)
        .catch((e) => setError(String(e?.message ?? e))),
    [serviceId],
  );
  useEffect(() => {
    void reload();
  }, [reload]);

  async function add() {
    if (!name.trim()) return;
    setError(null);
    try {
      await createServiceAddon(serviceId, {
        name: name.trim(),
        extraMinutes: Number(minutes) || 0,
        extraPriceHellers: Math.round((Number(priceKc) || 0) * 100),
      });
      setName('');
      setMinutes('');
      setPriceKc('');
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Uložení se nepovedlo.');
    }
  }

  return (
    <div className="md:col-span-2 border border-slate-200 rounded p-3" data-testid="service-addons">
      <div className="text-sm font-medium mb-2">Doplňky (zákazník si je přiobjedná ve widgetu)</div>
      {items.length > 0 && (
        <ul className="text-sm mb-2 divide-y divide-slate-100">
          {items.map((a) => (
            <li key={a.id} className="flex items-center justify-between py-1">
              <span>
                {a.name} · +{a.extraMinutes} min · +
                {(a.extraPriceHellers / 100).toLocaleString('cs-CZ')} Kč
              </span>
              <button
                type="button"
                onClick={async () => {
                  await deleteServiceAddon(a.id);
                  await reload();
                }}
                className="text-red-600 hover:underline"
              >
                Smazat
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2 items-center">
        <input
          aria-label="Název doplňku"
          placeholder="Např. Mytí vlasů"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="border border-slate-300 rounded px-2 py-1 text-sm"
        />
        <input
          aria-label="Minut navíc"
          type="number"
          min={0}
          placeholder="+ min"
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
          className="w-20 border border-slate-300 rounded px-2 py-1 text-sm"
        />
        <input
          aria-label="Příplatek Kč"
          type="number"
          min={0}
          placeholder="+ Kč"
          value={priceKc}
          onChange={(e) => setPriceKc(e.target.value)}
          className="w-24 border border-slate-300 rounded px-2 py-1 text-sm"
        />
        <button
          type="button"
          onClick={add}
          className="px-3 py-1 rounded bg-slate-800 text-white text-sm"
        >
          Přidat doplněk
        </button>
      </div>
      {error && <p className="text-sm text-red-700 mt-1">{error}</p>}
    </div>
  );
}
