'use client';

// Kampaně: hromadná zpráva zákazníkům se souhlasem s nabídkami
// (všem, těm co dlouho nebyli, nebo podle štítku). Odkaz na odhlášení
// doplní ke každé zprávě systém při odeslání.

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { NavHeader } from '@/components/NavHeader';
import {
  AdminApiError,
  clearAuth,
  createCampaign,
  getAccessToken,
  listCampaigns,
  previewCampaignAudience,
  cancelCampaignSchedule,
  sendCampaign,
  type AdminCampaign,
  type CampaignAudience,
} from '@/lib/api';

const AUDIENCE_LABEL: Record<CampaignAudience['type'], string> = {
  all_optin: 'Všichni se souhlasem',
  inactive_days: 'Nebyli déle než…',
  tag: 'Podle štítku',
};

function audienceText(a: CampaignAudience): string {
  if (a.type === 'inactive_days') return `Nebyli ${a.days} dní`;
  if (a.type === 'tag') return `Štítek „${a.tag}“`;
  return AUDIENCE_LABEL.all_optin;
}

const field = 'w-full border border-slate-300 rounded px-3 py-2';

// Hotové šablony kampaní (předvyplní formulář; text si salon upraví).
const SABLONY = [
  {
    name: 'Chybíte nám (win-back)',
    channel: 'email' as const,
    subject: 'Dlouho jsme se neviděli',
    body: 'Dobrý den,\n\ndlouho jsme vás u nás neviděli. Rádi vás zase uvidíme — rezervaci si můžete udělat online kdykoli.\n\nTěšíme se!',
    audience: { type: 'inactive_days' as const, days: 60 },
  },
  {
    name: 'Volné termíny tento týden',
    channel: 'sms' as const,
    subject: '',
    body: 'Tento týden máme ještě volné termíny. Rezervujte online, dokud jsou volné.',
    audience: { type: 'all_optin' as const, days: undefined },
  },
  {
    name: 'Sezónní akce',
    channel: 'email' as const,
    subject: 'Speciální nabídka jen tento měsíc',
    body: 'Dobrý den,\n\ntento měsíc pro vás máme speciální nabídku: [popište akci, případně slevový kód].\n\nRezervujte online.',
    audience: { type: 'all_optin' as const, days: undefined },
  },
  {
    name: 'Nová služba',
    channel: 'email' as const,
    subject: 'Nově u nás: [název služby]',
    body: 'Dobrý den,\n\nnově nabízíme [název služby]. Vyzkoušejte ji — rezervace je online.',
    audience: { type: 'all_optin' as const, days: undefined },
  },
];

export default function CampaignsPage() {
  const router = useRouter();
  const [campaigns, setCampaigns] = useState<AdminCampaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [channel, setChannel] = useState<'email' | 'sms' | 'whatsapp'>('email');
  const [planAt, setPlanAt] = useState<Record<string, string>>({});
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [audienceType, setAudienceType] = useState<CampaignAudience['type']>('all_optin');
  const [days, setDays] = useState('60');
  const [tag, setTag] = useState('');
  const [preview, setPreview] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!getAccessToken()) router.replace('/login');
  }, [router]);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setCampaigns(await listCampaigns());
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

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    try {
      const audience: CampaignAudience =
        audienceType === 'inactive_days'
          ? { type: audienceType, days: Number(days) }
          : audienceType === 'tag'
            ? { type: audienceType, tag: tag.trim() }
            : { type: audienceType };
      await createCampaign({
        name: name.trim(),
        channel,
        subject: channel === 'email' ? subject.trim() || null : null,
        body,
        audience,
      });
      setName('');
      setSubject('');
      setBody('');
      setInfo('Kampaň uložena jako koncept. Před odesláním zkontrolujte příjemce.');
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chyba');
    }
  }

  async function showAudience(c: AdminCampaign) {
    try {
      const p = await previewCampaignAudience(c.id);
      const sample = p.sample.map((s) => s.name).join(', ');
      setPreview({
        ...preview,
        [c.id]: `${p.count} příjemců${sample ? ` (např. ${sample})` : ''}`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chyba');
    }
  }

  function applyTemplate(t: (typeof SABLONY)[number]) {
    setName(t.name);
    setChannel(t.channel);
    setSubject(t.subject);
    setBody(t.body);
    setAudienceType(t.audience.type);
    if (t.audience.days) setDays(String(t.audience.days));
  }

  async function schedule(c: AdminCampaign) {
    const at = planAt[c.id];
    if (!at) return;
    setError(null);
    try {
      const r = await sendCampaign(c.id, new Date(at).toISOString());
      setInfo(
        `Kampaň „${c.name}“ naplánována na ${new Date(at).toLocaleString('cs-CZ')}: ${r.sentCount} zpráv.`,
      );
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chyba');
    }
  }

  async function unschedule(c: AdminCampaign) {
    setError(null);
    try {
      const r = await cancelCampaignSchedule(c.id);
      setInfo(`Plán kampaně „${c.name}“ zrušen (${r.removed} zpráv nebude odesláno).`);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chyba');
    }
  }

  async function send(c: AdminCampaign) {
    if (!window.confirm(`Odeslat kampaň „${c.name}“? Odeslání nejde vrátit.`)) return;
    setError(null);
    try {
      const r = await sendCampaign(c.id);
      setInfo(`Kampaň „${c.name}“ zařazena k odeslání: ${r.sentCount} zpráv.`);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chyba');
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <NavHeader />
      <main className="flex-1 p-6 max-w-4xl mx-auto w-full space-y-6">
        <div>
          <h2 className="text-2xl font-bold">Kampaně</h2>
          <p className="text-sm text-slate-500">
            Zpráva odejde jen zákazníkům se souhlasem s novinkami a nabídkami. Odkaz na odhlášení se
            ke každé zprávě přidá automaticky.
          </p>
        </div>

        {error && (
          <div className="bg-red-50 border border-red-200 text-red-800 text-sm p-3 rounded">
            {error}
          </div>
        )}
        {info && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm p-3 rounded">
            {info}
          </div>
        )}

        <form
          onSubmit={create}
          className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 grid grid-cols-2 gap-3 text-sm"
          data-testid="campaign-form"
        >
          <h3 className="col-span-2 font-semibold">Nová kampaň</h3>
          <div
            className="col-span-2 flex flex-wrap gap-2 items-center"
            data-testid="campaign-templates"
          >
            <span className="text-slate-500">Hotové šablony:</span>
            {SABLONY.map((t) => (
              <button
                key={t.name}
                type="button"
                onClick={() => applyTemplate(t)}
                className="px-2 py-1 rounded border border-slate-300 hover:bg-slate-50"
              >
                {t.name}
              </button>
            ))}
          </div>
          <label className="col-span-2">
            Název (jen pro vás)
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={field}
            />
          </label>
          <label>
            Kanál
            <select
              value={channel}
              onChange={(e) => setChannel(e.target.value as 'email' | 'sms' | 'whatsapp')}
              className={field}
            >
              <option value="email">E-mail</option>
              <option value="sms">SMS</option>
              <option value="whatsapp">WhatsApp (vyžaduje propojený účet BulkGate)</option>
            </select>
          </label>
          <label>
            Komu
            <select
              value={audienceType}
              onChange={(e) => setAudienceType(e.target.value as CampaignAudience['type'])}
              className={field}
            >
              {Object.entries(AUDIENCE_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          {audienceType === 'inactive_days' && (
            <label className="col-span-2">
              Bez rezervace posledních (dní)
              <input
                type="number"
                min={1}
                required
                value={days}
                onChange={(e) => setDays(e.target.value)}
                className={field}
              />
            </label>
          )}
          {audienceType === 'tag' && (
            <label className="col-span-2">
              Štítek zákazníka
              <input
                required
                value={tag}
                onChange={(e) => setTag(e.target.value)}
                className={field}
              />
            </label>
          )}
          {channel === 'email' && (
            <label className="col-span-2">
              Předmět
              <input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className={field}
              />
            </label>
          )}
          <label className="col-span-2">
            Text zprávy
            <textarea
              required
              rows={5}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              className={field}
            />
            {channel === 'sms' && (
              <span className="text-xs text-slate-500">
                {body.length} znaků. SMS má 160 znaků (s diakritikou 70); odkaz na odhlášení se
                přidá navíc.
              </span>
            )}
          </label>
          <div className="col-span-2 flex justify-end">
            <button
              type="submit"
              className="bg-brand-600 hover:bg-brand-700 text-white font-semibold px-5 py-2 rounded"
            >
              Uložit koncept
            </button>
          </div>
        </form>

        <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-left">
              <tr>
                <th className="px-4 py-3 font-semibold">Kampaň</th>
                <th className="px-4 py-3 font-semibold">Kanál</th>
                <th className="px-4 py-3 font-semibold">Komu</th>
                <th className="px-4 py-3 font-semibold">Stav</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody>
              {!loading && campaigns.length === 0 && (
                <tr>
                  <td colSpan={5} className="text-center py-8 text-slate-500">
                    Zatím žádná kampaň.
                  </td>
                </tr>
              )}
              {campaigns.map((c) => (
                <tr key={c.id} className="border-b border-slate-100 align-top">
                  <td className="px-4 py-3">
                    <div className="font-medium">{c.name}</div>
                    {preview[c.id] && <div className="text-xs text-slate-500">{preview[c.id]}</div>}
                  </td>
                  <td className="px-4 py-3">
                    {c.channel === 'sms' ? 'SMS' : c.channel === 'whatsapp' ? 'WhatsApp' : 'E-mail'}
                  </td>
                  <td className="px-4 py-3">{audienceText(c.audience)}</td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {c.status === 'sent'
                      ? `Odesláno ${c.sentCount}× (${new Date(c.sentAt ?? c.createdAt).toLocaleDateString('cs-CZ')})`
                      : c.status === 'scheduled'
                        ? `Naplánováno na ${new Date(c.sentAt ?? c.createdAt).toLocaleString('cs-CZ')} (${c.sentCount} zpráv)`
                        : 'Koncept'}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap space-x-3">
                    {c.status === 'scheduled' && (
                      <button
                        onClick={() => unschedule(c)}
                        className="text-red-600 hover:underline font-medium"
                      >
                        Zrušit plán
                      </button>
                    )}
                    {c.status === 'draft' && (
                      <>
                        <input
                          type="datetime-local"
                          aria-label={`Naplánovat kampaň ${c.name}`}
                          value={planAt[c.id] ?? ''}
                          onChange={(e) => setPlanAt({ ...planAt, [c.id]: e.target.value })}
                          className="border border-slate-300 rounded px-1 py-0.5 text-xs"
                        />
                        <button
                          onClick={() => schedule(c)}
                          disabled={!planAt[c.id]}
                          className="text-brand-700 hover:underline font-medium disabled:opacity-40"
                        >
                          Naplánovat
                        </button>
                        <button
                          onClick={() => showAudience(c)}
                          className="text-brand-700 hover:underline font-medium"
                        >
                          Příjemci
                        </button>
                        <button
                          onClick={() => send(c)}
                          className="text-brand-700 hover:underline font-medium"
                        >
                          Odeslat
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </main>
    </div>
  );
}
