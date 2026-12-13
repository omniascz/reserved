'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { NavHeader } from '@/components/NavHeader';
import { ServiceAddonsEditor } from './ServiceAddonsEditor';
import {
  AdminApiError,
  clearAuth,
  createService,
  createServiceCategory,
  deleteService,
  getAccessToken,
  listServiceArchetypes,
  listServiceCategories,
  listServicesFull,
  updateService,
  type AdminServiceCategory,
  type AdminServiceFull,
  type ServiceArchetypeSpec,
} from '@/lib/api';

interface FormState {
  id: string | null;
  name: string;
  description: string;
  categoryId: string;
  durationMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  priceHellers: number;
  color: string;
  isPublic: boolean;
  capacity: number;
  depositPercent: string;
  archetype: string;
  sortOrder: number;
  isActive: boolean;
  priceType: 'fixed' | 'from' | 'free';
  /** Omezení rezervace na dny (ISO 1–7) a hodiny; prázdné dny = bez omezení. */
  windowDays: number[];
  windowFrom: string;
  windowTo: string;
  /** Varianty; cena v Kč jako text (editace), id u existujících. */
  variants: Array<{ id?: string; name: string; durationMinutes: number; priceKc: string }>;
  /** Výjezd ke klientovi: poplatek za cestu v Kč (text kvůli editaci). */
  mobileEnabled: boolean;
  travelFeeKc: string;
  areaNote: string;
}

const DAYS = ['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne'];

const EMPTY_FORM: FormState = {
  id: null,
  name: '',
  description: '',
  categoryId: '',
  durationMinutes: 60,
  bufferBeforeMinutes: 0,
  bufferAfterMinutes: 0,
  priceHellers: 50000,
  color: '#3b82f6',
  isPublic: true,
  capacity: 1,
  depositPercent: '',
  archetype: '',
  sortOrder: 0,
  isActive: true,
  priceType: 'fixed',
  windowDays: [],
  windowFrom: '',
  windowTo: '',
  variants: [],
  mobileEnabled: false,
  travelFeeKc: '0',
  areaNote: '',
};

function formatPrice(hellers: number): string {
  return new Intl.NumberFormat('cs-CZ', { style: 'currency', currency: 'CZK' }).format(
    hellers / 100,
  );
}

export default function ServicesPage() {
  const router = useRouter();
  const [services, setServices] = useState<AdminServiceFull[]>([]);
  const [categories, setCategories] = useState<AdminServiceCategory[]>([]);
  // Hromadná úprava: vybrané služby + akce.
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkPercent, setBulkPercent] = useState('');
  const [bulkCategory, setBulkCategory] = useState('');
  const [bulkMsg, setBulkMsg] = useState<string | null>(null);

  async function runBulk(
    label: string,
    change: (s: AdminServiceFull) => Parameters<typeof updateService>[1],
  ) {
    setBulkMsg(null);
    const targets = services.filter((s) => selected.includes(s.id));
    let done = 0;
    for (const s of targets) {
      try {
        await updateService(s.id, change(s));
        done++;
      } catch (e) {
        setError(`${s.name}: ${e instanceof Error ? e.message : 'chyba'}`);
      }
    }
    setBulkMsg(`${label}: upraveno ${done} z ${targets.length}.`);
    setSelected([]);
    reload();
  }
  const [archetypes, setArchetypes] = useState<ServiceArchetypeSpec[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<FormState | null>(null);
  const [showNewCategory, setShowNewCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');

  useEffect(() => {
    if (!getAccessToken()) router.replace('/login');
  }, [router]);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [s, c, a] = await Promise.all([
        listServicesFull(),
        listServiceCategories(),
        listServiceArchetypes(),
      ]);
      setServices(s);
      setCategories(c);
      setArchetypes(a);
    } catch (e) {
      if (e instanceof AdminApiError && e.status === 401) {
        clearAuth();
        router.replace('/login');
      } else {
        setError(e instanceof Error ? e.message : 'Chyba');
      }
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    reload();
  }, [reload]);

  function startNew() {
    setEditing({ ...EMPTY_FORM });
  }

  function startEdit(s: AdminServiceFull) {
    setEditing({
      id: s.id,
      name: s.name,
      description: s.description ?? '',
      categoryId: s.categoryId ?? '',
      durationMinutes: s.durationMinutes,
      bufferBeforeMinutes: s.bufferBeforeMinutes,
      bufferAfterMinutes: s.bufferAfterMinutes,
      priceHellers: s.priceHellers,
      color: s.color ?? '#3b82f6',
      isPublic: s.isPublic,
      capacity: s.capacity,
      depositPercent: s.depositPercent == null ? '' : String(s.depositPercent),
      archetype: s.archetype ?? '',
      sortOrder: s.sortOrder,
      isActive: s.isActive,
      priceType: s.metadata?.priceType ?? 'fixed',
      windowDays: s.metadata?.bookingWindow?.days ?? [],
      windowFrom: s.metadata?.bookingWindow?.from ?? '',
      windowTo: s.metadata?.bookingWindow?.to ?? '',
      variants: (s.metadata?.variants ?? []).map((v) => ({
        id: v.id,
        name: v.name,
        durationMinutes: v.durationMinutes,
        priceKc: String(v.priceHellers / 100),
      })),
      mobileEnabled: !!s.metadata?.mobile?.enabled,
      travelFeeKc: String((s.metadata?.mobile?.travelFeeHellers ?? 0) / 100),
      areaNote: s.metadata?.mobile?.areaNote ?? '',
    });
  }

  async function handleSave() {
    if (!editing) return;
    setError(null);
    try {
      const payload = {
        name: editing.name,
        description: editing.description || null,
        categoryId: editing.categoryId || null,
        durationMinutes: editing.durationMinutes,
        bufferBeforeMinutes: editing.bufferBeforeMinutes,
        bufferAfterMinutes: editing.bufferAfterMinutes,
        priceHellers: editing.priceHellers,
        color: editing.color || null,
        isPublic: editing.isPublic,
        capacity: editing.capacity,
        depositPercent: editing.depositPercent === '' ? null : Number(editing.depositPercent),
        archetype: editing.archetype || null,
        sortOrder: editing.sortOrder,
        priceType: editing.priceType,
        // Okno platí, když je vybraný aspoň den nebo zadaný čas; jinak bez omezení.
        bookingWindow:
          editing.windowDays.length > 0 || editing.windowFrom || editing.windowTo
            ? {
                days: editing.windowDays,
                from: editing.windowFrom || '00:00',
                to: editing.windowTo || '23:59',
              }
            : null,
        variants: editing.variants
          .filter((v) => v.name.trim())
          .map((v) => ({
            ...(v.id && { id: v.id }),
            name: v.name.trim(),
            durationMinutes: v.durationMinutes,
            priceHellers: Math.round(Number(v.priceKc.replace(',', '.')) * 100),
          })),
        mobile: editing.mobileEnabled
          ? {
              enabled: true,
              travelFeeHellers: Math.max(
                0,
                Math.round(Number(editing.travelFeeKc.replace(',', '.')) * 100) || 0,
              ),
              areaNote: editing.areaNote.trim() || null,
            }
          : null,
      };
      if (editing.id) {
        await updateService(editing.id, { ...payload, isActive: editing.isActive });
      } else {
        await createService(payload);
      }
      setEditing(null);
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chyba');
    }
  }

  async function handleDelete(s: AdminServiceFull) {
    if (!confirm(`Smazat službu "${s.name}"? Existující rezervace zůstanou.`)) return;
    try {
      await deleteService(s.id);
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chyba');
    }
  }

  async function handleCreateCategory() {
    if (!newCategoryName.trim()) return;
    try {
      const created = await createServiceCategory({ name: newCategoryName.trim() });
      setNewCategoryName('');
      setShowNewCategory(false);
      await reload();
      if (editing) setEditing({ ...editing, categoryId: created.id });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chyba');
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <NavHeader />
      <main className="flex-1 p-6 max-w-5xl mx-auto w-full">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-2xl font-bold">Služby</h2>
            <p className="text-sm text-slate-500">
              Co všechno tvůj salon nabízí. Cena, délka, kategorie. Bez nich není rezervační flow.
            </p>
          </div>
          <button
            onClick={startNew}
            className="bg-brand-600 hover:bg-brand-700 text-white font-semibold px-4 py-2 rounded-lg"
          >
            + Nová služba
          </button>
        </div>

        {error && (
          <div className="bg-red-50 border border-red-200 text-red-800 text-sm p-3 rounded mb-4">
            {error}
          </div>
        )}

        {editing && (
          <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
            <div className="bg-white rounded-lg shadow-xl max-w-2xl w-full p-6 max-h-[90vh] overflow-y-auto">
              <h3 className="text-lg font-bold mb-4">
                {editing.id ? 'Upravit službu' : 'Nová služba'}
              </h3>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="md:col-span-2">
                  <label className="block text-sm font-medium mb-1">Název *</label>
                  <input
                    type="text"
                    required
                    placeholder="Střih, Masáž 60min, ..."
                    value={editing.name}
                    onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                    className="w-full border border-slate-300 rounded px-3 py-2"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-sm font-medium mb-1">Popis</label>
                  <textarea
                    rows={2}
                    value={editing.description}
                    onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                    className="w-full border border-slate-300 rounded px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">Cena (Kč) *</label>
                  <input
                    type="number"
                    required
                    min="0"
                    value={editing.priceHellers / 100}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        priceHellers: Math.round(Number(e.target.value) * 100),
                      })
                    }
                    className="w-full border border-slate-300 rounded px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">Délka (minut) *</label>
                  <input
                    type="number"
                    required
                    min="5"
                    max="1440"
                    value={editing.durationMinutes}
                    onChange={(e) =>
                      setEditing({ ...editing, durationMinutes: Number(e.target.value) || 60 })
                    }
                    className="w-full border border-slate-300 rounded px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">Buffer před (min)</label>
                  <input
                    type="number"
                    min="0"
                    max="240"
                    value={editing.bufferBeforeMinutes}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        bufferBeforeMinutes: Number(e.target.value) || 0,
                      })
                    }
                    className="w-full border border-slate-300 rounded px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">Buffer po (min)</label>
                  <input
                    type="number"
                    min="0"
                    max="240"
                    value={editing.bufferAfterMinutes}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        bufferAfterMinutes: Number(e.target.value) || 0,
                      })
                    }
                    className="w-full border border-slate-300 rounded px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1" htmlFor="svc-price-type">
                    Zobrazení ceny
                  </label>
                  <select
                    id="svc-price-type"
                    value={editing.priceType}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        priceType: e.target.value as FormState['priceType'],
                      })
                    }
                    className="w-full border border-slate-300 rounded px-3 py-2"
                  >
                    <option value="fixed">Pevná cena</option>
                    <option value="from">Cena „od“ (konečná na místě)</option>
                    <option value="free">Zdarma</option>
                  </select>
                </div>
                <div className="md:col-span-2 space-y-2" data-testid="service-variants">
                  <span className="block text-sm font-medium">
                    Varianty (např. krátké / dlouhé vlasy) — zákazník jednu vybere; prázdné = bez
                    variant
                  </span>
                  {editing.variants.map((v, i) => {
                    const set = (patch: Partial<FormState['variants'][number]>) =>
                      setEditing({
                        ...editing,
                        variants: editing.variants.map((x, j) =>
                          j === i ? { ...x, ...patch } : x,
                        ),
                      });
                    return (
                      <div key={i} className="flex flex-wrap gap-2 items-center text-sm">
                        <input
                          aria-label={`Název varianty ${i + 1}`}
                          placeholder="Název"
                          value={v.name}
                          onChange={(e) => set({ name: e.target.value })}
                          className="flex-1 min-w-40 border border-slate-300 rounded px-2 py-1.5"
                        />
                        <input
                          type="number"
                          min={5}
                          aria-label={`Délka varianty ${i + 1} v minutách`}
                          value={v.durationMinutes}
                          onChange={(e) => set({ durationMinutes: Number(e.target.value) })}
                          className="w-20 border border-slate-300 rounded px-2 py-1.5"
                        />
                        min
                        <input
                          inputMode="decimal"
                          aria-label={`Cena varianty ${i + 1} v Kč`}
                          value={v.priceKc}
                          onChange={(e) => set({ priceKc: e.target.value })}
                          className="w-24 border border-slate-300 rounded px-2 py-1.5"
                        />
                        Kč
                        <button
                          type="button"
                          onClick={() =>
                            setEditing({
                              ...editing,
                              variants: editing.variants.filter((_, j) => j !== i),
                            })
                          }
                          className="text-red-600"
                        >
                          Odebrat
                        </button>
                      </div>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() =>
                      setEditing({
                        ...editing,
                        variants: [
                          ...editing.variants,
                          {
                            name: '',
                            durationMinutes: editing.durationMinutes,
                            priceKc: String(editing.priceHellers / 100),
                          },
                        ],
                      })
                    }
                    className="text-sm text-brand-700 hover:underline"
                  >
                    + Přidat variantu
                  </button>
                </div>
                <div className="md:col-span-2 space-y-2 text-sm" data-testid="service-mobile">
                  <label className="flex items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={editing.mobileEnabled}
                      onChange={(e) => setEditing({ ...editing, mobileEnabled: e.target.checked })}
                    />
                    Výjezd ke klientovi (klient zadá adresu)
                  </label>
                  {editing.mobileEnabled && (
                    <div className="flex flex-wrap gap-3">
                      <label>
                        Poplatek za cestu (Kč){' '}
                        <input
                          inputMode="decimal"
                          value={editing.travelFeeKc}
                          onChange={(e) => setEditing({ ...editing, travelFeeKc: e.target.value })}
                          className="w-24 border border-slate-300 rounded px-2 py-1"
                        />
                      </label>
                      <label className="flex-1 min-w-48">
                        Kam jezdíte{' '}
                        <input
                          value={editing.areaNote}
                          placeholder="např. Praha 1–10"
                          maxLength={200}
                          onChange={(e) => setEditing({ ...editing, areaNote: e.target.value })}
                          className="w-full border border-slate-300 rounded px-2 py-1"
                        />
                      </label>
                    </div>
                  )}
                </div>
                <div className="md:col-span-2" data-testid="service-window">
                  <span className="block text-sm font-medium mb-1">
                    Rezervovat jen v tyto dny a hodiny (prázdné = celá pracovní doba)
                  </span>
                  <div className="flex flex-wrap items-center gap-3 text-sm">
                    {DAYS.map((d, i) => (
                      <label key={d} className="inline-flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={editing.windowDays.includes(i + 1)}
                          onChange={(e) =>
                            setEditing({
                              ...editing,
                              windowDays: e.target.checked
                                ? [...editing.windowDays, i + 1].sort()
                                : editing.windowDays.filter((x) => x !== i + 1),
                            })
                          }
                        />
                        {d}
                      </label>
                    ))}
                    <label className="inline-flex items-center gap-1">
                      od
                      <input
                        type="time"
                        aria-label="Rezervovat od"
                        value={editing.windowFrom}
                        onChange={(e) => setEditing({ ...editing, windowFrom: e.target.value })}
                        className="border border-slate-300 rounded px-2 py-1"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1">
                      do
                      <input
                        type="time"
                        aria-label="Rezervovat do"
                        value={editing.windowTo}
                        onChange={(e) => setEditing({ ...editing, windowTo: e.target.value })}
                        className="border border-slate-300 rounded px-2 py-1"
                      />
                    </label>
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1" htmlFor="svc-deposit">
                    Záloha při rezervaci (%)
                  </label>
                  <input
                    id="svc-deposit"
                    type="number"
                    min="0"
                    max="100"
                    placeholder="bez zálohy"
                    value={editing.depositPercent}
                    onChange={(e) => setEditing({ ...editing, depositPercent: e.target.value })}
                    className="w-full border border-slate-300 rounded px-3 py-2"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-sm font-medium mb-1">Kategorie</label>
                  <div className="flex gap-2">
                    <select
                      value={editing.categoryId}
                      onChange={(e) => setEditing({ ...editing, categoryId: e.target.value })}
                      className="flex-1 border border-slate-300 rounded px-3 py-2"
                    >
                      <option value="">— bez kategorie —</option>
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    {!showNewCategory ? (
                      <button
                        type="button"
                        onClick={() => setShowNewCategory(true)}
                        className="text-sm text-brand-600 hover:underline"
                      >
                        + Nová
                      </button>
                    ) : (
                      <>
                        <input
                          type="text"
                          placeholder="Název"
                          value={newCategoryName}
                          onChange={(e) => setNewCategoryName(e.target.value)}
                          className="border border-slate-300 rounded px-2 py-1 text-sm"
                        />
                        <button
                          type="button"
                          onClick={handleCreateCategory}
                          className="text-sm bg-brand-600 text-white px-2 py-1 rounded"
                        >
                          OK
                        </button>
                      </>
                    )}
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">Barva v kalendáři</label>
                  <input
                    type="color"
                    value={editing.color}
                    onChange={(e) => setEditing({ ...editing, color: e.target.value })}
                    className="w-full border border-slate-300 rounded px-1 py-1 h-10"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">Typ služby (archetyp)</label>
                  <select
                    value={editing.archetype}
                    onChange={(e) => {
                      const id = e.target.value;
                      const spec = archetypes.find((a) => a.id === id);
                      // Výběr archetypu předvyplní kapacitu jeho defaultem.
                      setEditing({
                        ...editing,
                        archetype: id,
                        capacity: spec ? spec.defaultCapacity : editing.capacity,
                      });
                    }}
                    className="w-full border border-slate-300 rounded px-3 py-2"
                  >
                    <option value="">Bez archetypu (klasická služba)</option>
                    {archetypes.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label}
                      </option>
                    ))}
                  </select>
                  {editing.archetype && (
                    <p className="text-xs text-slate-500 mt-1">
                      {archetypes.find((a) => a.id === editing.archetype)?.description}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">Kapacita (skupinová)</label>
                  <input
                    type="number"
                    min="1"
                    max="500"
                    value={editing.capacity}
                    onChange={(e) =>
                      setEditing({ ...editing, capacity: Number(e.target.value) || 1 })
                    }
                    className="w-full border border-slate-300 rounded px-3 py-2"
                  />
                </div>
                {editing.id && <ServiceAddonsEditor serviceId={editing.id} />}
                <div className="md:col-span-2 flex flex-wrap gap-4">
                  <label className="inline-flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={editing.isPublic}
                      onChange={(e) => setEditing({ ...editing, isPublic: e.target.checked })}
                    />
                    Veřejná (zobrazit ve widgetu)
                  </label>
                  <label className="inline-flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={editing.isActive}
                      onChange={(e) => setEditing({ ...editing, isActive: e.target.checked })}
                    />
                    Aktivní
                  </label>
                </div>
              </div>

              <div className="flex justify-end gap-2 mt-6">
                <button
                  onClick={() => setEditing(null)}
                  className="px-4 py-2 border border-slate-300 rounded font-medium hover:bg-slate-50"
                >
                  Zrušit
                </button>
                <button
                  onClick={handleSave}
                  className="px-4 py-2 bg-brand-600 hover:bg-brand-700 text-white rounded font-medium"
                >
                  Uložit
                </button>
              </div>
            </div>
          </div>
        )}

        {selected.length > 0 && (
          <div
            className="mt-4 bg-white rounded-xl border border-brand-300 p-3 flex flex-wrap items-center gap-3 text-sm"
            data-testid="bulk-bar"
          >
            <strong>Vybráno {selected.length}</strong>
            <label className="inline-flex items-center gap-1">
              Cena ±
              <input
                type="number"
                aria-label="Změna ceny v procentech"
                value={bulkPercent}
                onChange={(e) => setBulkPercent(e.target.value)}
                className="w-20 border border-slate-300 rounded px-2 py-1"
              />
              %
            </label>
            <button
              type="button"
              disabled={!bulkPercent || Number(bulkPercent) <= -100}
              onClick={() =>
                runBulk('Cena', (s) => ({
                  // Zaokrouhlit na celé koruny.
                  priceHellers:
                    Math.round((s.priceHellers * (1 + Number(bulkPercent) / 100)) / 100) * 100,
                }))
              }
              className="px-3 py-1 rounded bg-slate-800 text-white disabled:opacity-40"
            >
              Změnit ceny
            </button>
            <select
              aria-label="Hromadně přesunout do kategorie"
              value={bulkCategory}
              onChange={(e) => setBulkCategory(e.target.value)}
              className="border border-slate-300 rounded px-2 py-1"
            >
              <option value="">— kategorie —</option>
              <option value="none">Bez kategorie</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!bulkCategory}
              onClick={() =>
                runBulk('Kategorie', () => ({
                  categoryId: bulkCategory === 'none' ? null : bulkCategory,
                }))
              }
              className="px-3 py-1 rounded bg-slate-800 text-white disabled:opacity-40"
            >
              Přesunout
            </button>
            <button
              type="button"
              onClick={() => runBulk('Widget', () => ({ isPublic: false }))}
              className="px-3 py-1 rounded border border-slate-300"
            >
              Skrýt ve widgetu
            </button>
            <button
              type="button"
              onClick={() => runBulk('Widget', () => ({ isPublic: true }))}
              className="px-3 py-1 rounded border border-slate-300"
            >
              Zobrazit ve widgetu
            </button>
          </div>
        )}
        {bulkMsg && <p className="mt-2 text-sm text-emerald-700">{bulkMsg}</p>}

        <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden mt-4">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="px-2 py-3 w-8">
                  <input
                    type="checkbox"
                    aria-label="Vybrat všechny služby"
                    checked={services.length > 0 && selected.length === services.length}
                    onChange={(e) => setSelected(e.target.checked ? services.map((s) => s.id) : [])}
                  />
                </th>
                <th className="text-left px-4 py-3 font-semibold">Služba</th>
                <th className="text-left px-4 py-3 font-semibold">Kategorie</th>
                <th className="text-center px-4 py-3 font-semibold">Délka</th>
                <th className="text-right px-4 py-3 font-semibold">Cena</th>
                <th className="text-center px-4 py-3 font-semibold">Stav</th>
                <th className="w-32"></th>
              </tr>
            </thead>
            <tbody>
              {!loading && services.length === 0 && (
                <tr>
                  <td colSpan={7} className="text-center py-8 text-slate-500">
                    Žádné služby. Vytvoř první (např. „Střih dámský 60 min za 500 Kč").
                  </td>
                </tr>
              )}
              {services.map((s) => {
                const cat = categories.find((c) => c.id === s.categoryId);
                return (
                  <tr key={s.id} className="border-b border-slate-100">
                    <td className="px-2 py-3">
                      <input
                        type="checkbox"
                        aria-label={`Vybrat ${s.name}`}
                        checked={selected.includes(s.id)}
                        onChange={(e) =>
                          setSelected((c) =>
                            e.target.checked ? [...c, s.id] : c.filter((x) => x !== s.id),
                          )
                        }
                      />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        {s.color && (
                          <span
                            className="inline-block w-3 h-3 rounded-full"
                            style={{ backgroundColor: s.color }}
                          />
                        )}
                        <div>
                          <div className="font-medium">{s.name}</div>
                          {s.description && (
                            <div className="text-xs text-slate-500">{s.description}</div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{cat?.name ?? '—'}</td>
                    <td className="text-center px-4 py-3">{s.durationMinutes} min</td>
                    <td className="text-right px-4 py-3 font-medium">
                      {formatPrice(s.priceHellers)}
                    </td>
                    <td className="text-center px-4 py-3 text-xs">
                      {s.isActive ? (
                        <span className="text-green-700">✓ aktivní</span>
                      ) : (
                        <span className="text-slate-400">× neaktivní</span>
                      )}
                      {!s.isPublic && <div className="text-amber-600">jen interně</div>}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={() => startEdit(s)}
                        className="text-brand-600 hover:underline text-sm mr-3"
                      >
                        Upravit
                      </button>
                      <button
                        onClick={() => handleDelete(s)}
                        className="text-red-600 hover:underline text-sm"
                      >
                        Smazat
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </main>
    </div>
  );
}
