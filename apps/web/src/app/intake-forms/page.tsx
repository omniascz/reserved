'use client';

// Vstupní formuláře: dotazník / souhlas (např. alergie, GDPR, podpis), který zákazník
// vyplní ve widgetu po rezervaci. Přehled vyplněných odpovědí vč. podpisu.

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { NavHeader } from '@/components/NavHeader';
import {
  AdminApiError,
  clearAuth,
  createIntakeForm,
  getAccessToken,
  listIntakeForms,
  listIntakeSubmissions,
  listServices,
  updateIntakeForm,
  type AdminService,
  type IntakeField,
  type IntakeForm,
  type IntakeSubmission,
} from '@/lib/api';

const TYPY: Record<IntakeField['type'], string> = {
  text: 'Krátký text',
  textarea: 'Delší text',
  select: 'Výběr z možností',
  checkbox: 'Zaškrtávací souhlas',
  date: 'Datum',
  signature: 'Podpis',
};

const novePole = (i: number): IntakeField => ({
  key: `pole${i}`,
  label: '',
  type: 'text',
  required: false,
});

export default function IntakeFormsPage() {
  const router = useRouter();
  const [forms, setForms] = useState<IntakeForm[]>([]);
  const [services, setServices] = useState<AdminService[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [fields, setFields] = useState<IntakeField[]>([novePole(1)]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [subs, setSubs] = useState<IntakeSubmission[]>([]);

  const reload = useCallback(async () => {
    try {
      const [f, s] = await Promise.all([listIntakeForms(), listServices()]);
      setForms(f);
      setServices(s);
    } catch (e) {
      if (e instanceof AdminApiError && e.status === 401) {
        clearAuth();
        router.replace('/login');
        return;
      }
      setError(e instanceof Error ? e.message : 'Chyba');
    }
  }, [router]);

  useEffect(() => {
    if (!getAccessToken()) {
      router.replace('/login');
      return;
    }
    void reload();
  }, [reload, router]);

  const setField = (i: number, patch: Partial<IntakeField>) =>
    setFields((fs) => fs.map((f, j) => (j === i ? { ...f, ...patch } : f)));

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await createIntakeForm({
        name: name.trim(),
        description: description.trim() || null,
        serviceId: serviceId || null,
        fields: fields
          .filter((f) => f.label.trim())
          .map((f, i) => ({
            ...f,
            key: `pole${i + 1}`,
            label: f.label.trim(),
            options: f.type === 'select' ? (f.options ?? []).filter(Boolean) : undefined,
          })),
      });
      setName('');
      setDescription('');
      setServiceId('');
      setFields([novePole(1)]);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chyba');
    }
  }

  async function toggle(f: IntakeForm) {
    try {
      await updateIntakeForm(f.id, { isActive: !f.isActive });
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chyba');
    }
  }

  async function open(f: IntakeForm) {
    if (openId === f.id) {
      setOpenId(null);
      return;
    }
    try {
      setSubs(await listIntakeSubmissions(f.id));
      setOpenId(f.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chyba');
    }
  }

  const input = 'border border-slate-300 rounded px-2 py-1.5';
  return (
    <div className="min-h-screen flex flex-col">
      <NavHeader />
      <main className="flex-1 p-6 max-w-4xl mx-auto w-full space-y-6">
        <div>
          <h2 className="text-2xl font-bold">Vstupní formuláře</h2>
          <p className="text-sm text-slate-500">
            Dotazník nebo souhlas, který zákazník vyplní ve widgetu hned po rezervaci (např.
            alergie, souhlas se zpracováním údajů, podpis).
          </p>
        </div>
        {error && (
          <div className="bg-red-50 border border-red-200 text-red-800 text-sm p-3 rounded">
            {error}
          </div>
        )}

        <form
          onSubmit={create}
          className="bg-white border border-slate-200 rounded-lg p-4 space-y-3 text-sm"
        >
          <h3 className="font-semibold">Nový formulář</h3>
          <div className="grid md:grid-cols-2 gap-3">
            <label className="block">
              Název
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={`${input} w-full`}
              />
            </label>
            <label className="block">
              Pro službu
              <select
                value={serviceId}
                onChange={(e) => setServiceId(e.target.value)}
                className={`${input} w-full`}
              >
                <option value="">Všechny služby</option>
                {services.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="block">
            Úvodní text
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={`${input} w-full`}
            />
          </label>
          <div className="space-y-2" data-testid="intake-fields">
            {fields.map((f, i) => (
              <div key={i} className="flex flex-wrap gap-2 items-center">
                <input
                  aria-label={`Otázka ${i + 1}`}
                  placeholder="Otázka / text souhlasu"
                  value={f.label}
                  onChange={(e) => setField(i, { label: e.target.value })}
                  className={`${input} flex-1 min-w-48`}
                />
                <select
                  aria-label={`Typ pole ${i + 1}`}
                  value={f.type}
                  onChange={(e) => setField(i, { type: e.target.value as IntakeField['type'] })}
                  className={input}
                >
                  {Object.entries(TYPY).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
                {f.type === 'select' && (
                  <input
                    aria-label={`Možnosti ${i + 1}`}
                    placeholder="možnosti oddělené čárkou"
                    value={(f.options ?? []).join(',')}
                    onChange={(e) =>
                      setField(i, { options: e.target.value.split(',').map((o) => o.trim()) })
                    }
                    className={input}
                  />
                )}
                <label className="flex gap-1 items-center">
                  <input
                    type="checkbox"
                    checked={f.required}
                    onChange={(e) => setField(i, { required: e.target.checked })}
                  />
                  povinné
                </label>
                <button
                  type="button"
                  onClick={() => setFields((fs) => fs.filter((_, j) => j !== i))}
                  className="text-red-600"
                  disabled={fields.length === 1}
                >
                  Odebrat
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => setFields((fs) => [...fs, novePole(fs.length + 1)])}
              className="text-brand-700 hover:underline"
            >
              + Přidat pole
            </button>
          </div>
          <button type="submit" className="bg-brand-600 text-white px-4 py-2 rounded font-medium">
            Vytvořit formulář
          </button>
        </form>

        <div
          className="bg-white border border-slate-200 rounded-lg divide-y"
          data-testid="intake-list"
        >
          {forms.length === 0 && (
            <p className="p-4 text-sm text-slate-500">Zatím žádný formulář.</p>
          )}
          {forms.map((f) => (
            <div key={f.id} className="p-4 text-sm space-y-2">
              <div className="flex justify-between gap-3">
                <div>
                  <div className="font-medium">
                    {f.name} {!f.isActive && <span className="text-slate-400">(vypnuto)</span>}
                  </div>
                  <div className="text-slate-500">
                    {services.find((s) => s.id === f.serviceId)?.name ?? 'Všechny služby'} ·{' '}
                    {f.fields.length} polí
                  </div>
                </div>
                <div className="space-x-3 whitespace-nowrap">
                  <button onClick={() => open(f)} className="text-brand-700 hover:underline">
                    {openId === f.id ? 'Skrýt vyplněné' : 'Vyplněné'}
                  </button>
                  <button onClick={() => toggle(f)} className="text-brand-700 hover:underline">
                    {f.isActive ? 'Vypnout' : 'Zapnout'}
                  </button>
                </div>
              </div>
              {openId === f.id && (
                <div className="space-y-2" data-testid="intake-submissions">
                  {subs.length === 0 && <p className="text-slate-500">Zatím nikdo nevyplnil.</p>}
                  {subs.map((s) => (
                    <div key={s.id} className="border border-slate-200 rounded p-3">
                      <div className="text-slate-500 mb-1">
                        {s.customerEmail} · {new Date(s.createdAt).toLocaleString('cs-CZ')}
                      </div>
                      <dl className="space-y-1">
                        {f.fields.map((fl) => {
                          const v = s.answers[fl.key];
                          return (
                            <div key={fl.key} className="flex gap-2">
                              <dt className="text-slate-500">{fl.label}:</dt>
                              <dd>
                                {fl.type === 'signature' &&
                                typeof v === 'string' &&
                                v.startsWith('data:image/png') ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img
                                    src={v}
                                    alt="Podpis"
                                    className="h-16 border border-slate-200 rounded bg-white"
                                  />
                                ) : v === true ? (
                                  'ano'
                                ) : v === false || v === undefined ? (
                                  'ne / nevyplněno'
                                ) : (
                                  String(v)
                                )}
                              </dd>
                            </div>
                          );
                        })}
                      </dl>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
