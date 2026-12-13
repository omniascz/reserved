'use client';

// Záznam z návštěvy v detailu rezervace: co se dělalo (vidí historie klienta),
// interní poznámka, kdy pozvat znovu + vyplněné vstupní formuláře.

import { useEffect, useState } from 'react';
import {
  createAppointmentRecord,
  listAppointmentRecords,
  listBookingIntakeSubmissions,
  type AppointmentRecord,
  type IntakeField,
  type IntakeSubmission,
} from '@/lib/api';

export function VisitRecords({ bookingId }: { bookingId: string }) {
  const [records, setRecords] = useState<AppointmentRecord[]>([]);
  const [forms, setForms] = useState<
    Array<IntakeSubmission & { formName: string; fields: IntakeField[] }>
  >([]);
  const [summary, setSummary] = useState('');
  const [privateNote, setPrivateNote] = useState('');
  const [followUp, setFollowUp] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listAppointmentRecords(bookingId)
      .then(setRecords)
      .catch(() => setRecords([]));
    listBookingIntakeSubmissions(bookingId)
      .then(setForms)
      .catch(() => setForms([]));
  }, [bookingId]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const r = await createAppointmentRecord({
        bookingId,
        summary: summary.trim(),
        privateNote: privateNote.trim() || null,
        followUpAt: followUp ? new Date(`${followUp}T09:00:00`).toISOString() : null,
      });
      setRecords((rs) => [r, ...rs]);
      setSummary('');
      setPrivateNote('');
      setFollowUp('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chyba');
    }
  }

  const input = 'w-full border border-slate-300 rounded px-2 py-1.5';
  return (
    <section
      className="mt-4 border-t border-slate-200 pt-4 space-y-3 text-sm"
      data-testid="visit-records"
    >
      <h4 className="font-semibold">Záznam z návštěvy</h4>
      {records.map((r) => (
        <div key={r.id} className="bg-slate-50 rounded p-2">
          <div className="whitespace-pre-line">{r.summary}</div>
          {r.privateNote && <div className="text-slate-500">Interní: {r.privateNote}</div>}
          {r.followUpAt && (
            <div className="text-slate-500">
              Pozvat znovu: {new Date(r.followUpAt).toLocaleDateString('cs-CZ')}
            </div>
          )}
          <div className="text-xs text-slate-400">
            {new Date(r.createdAt).toLocaleString('cs-CZ')}
          </div>
        </div>
      ))}
      <form onSubmit={save} className="space-y-2">
        <textarea
          required
          aria-label="Co se dělalo"
          placeholder="Co se dělalo (střih, délka, přípravky…)"
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          className={input}
        />
        <input
          aria-label="Interní poznámka"
          placeholder="Interní poznámka (klient ji nevidí)"
          value={privateNote}
          onChange={(e) => setPrivateNote(e.target.value)}
          className={input}
        />
        <label className="flex items-center gap-2">
          Pozvat znovu
          <input
            type="date"
            value={followUp}
            onChange={(e) => setFollowUp(e.target.value)}
            className="border border-slate-300 rounded px-2 py-1"
          />
        </label>
        {error && <p className="text-red-700">{error}</p>}
        <button type="submit" className="px-3 py-1.5 rounded bg-slate-800 text-white">
          Uložit záznam
        </button>
      </form>
      {forms.length > 0 && (
        <div className="space-y-2" data-testid="booking-intake">
          <h4 className="font-semibold">Vyplněné formuláře</h4>
          {forms.map((s) => (
            <div key={s.id} className="border border-slate-200 rounded p-2">
              <div className="font-medium">{s.formName}</div>
              {s.fields.map((f) => {
                const v = s.answers[f.key];
                return (
                  <div key={f.key} className="flex gap-2">
                    <span className="text-slate-500">{f.label}:</span>
                    {f.type === 'signature' &&
                    typeof v === 'string' &&
                    v.startsWith('data:image/png') ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={v}
                        alt="Podpis"
                        className="h-12 bg-white border border-slate-200 rounded"
                      />
                    ) : (
                      <span>
                        {v === true ? 'ano' : v === false || v === undefined ? '—' : String(v)}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
