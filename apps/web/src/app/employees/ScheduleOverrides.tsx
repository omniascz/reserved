'use client';

// Výjimky v rozpisu: dovolená / volno nebo jiná směna na konkrétní den.

import { useCallback, useEffect, useState } from 'react';
import {
  deleteScheduleOverride,
  listScheduleOverrides,
  saveScheduleOverride,
  type ScheduleOverride,
} from '@/lib/api';

export function ScheduleOverrides({ employeeId }: { employeeId: string }) {
  const [rows, setRows] = useState<ScheduleOverride[]>([]);
  const [od, setOd] = useState('');
  const [doDne, setDoDne] = useState('');
  const [volno, setVolno] = useState(true);
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('17:00');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setRows(await listScheduleOverrides(employeeId));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chyba');
    }
  }, [employeeId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function add() {
    setError(null);
    if (!od) return setError('Vyberte den.');
    const last = doDne || od;
    if (last < od) return setError('„Do“ musí být po „od“.');
    if (!volno && start >= end) return setError('Konec směny musí být po začátku.');
    // Rozsah dní (dovolená) = jedna výjimka na každý den.
    const days: string[] = [];
    for (
      let d = new Date(`${od}T00:00:00Z`);
      d <= new Date(`${last}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + 1)
    ) {
      days.push(d.toISOString().slice(0, 10));
      if (days.length > 62) return setError('Najednou nejvýš 62 dní.');
    }
    try {
      for (const date of days) {
        await saveScheduleOverride(employeeId, {
          date,
          startTime: volno ? null : start,
          endTime: volno ? null : end,
          note: note.trim() || null,
        });
      }
      setOd('');
      setDoDne('');
      setNote('');
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chyba');
    }
  }

  return (
    <div className="md:col-span-2" data-testid="schedule-overrides">
      <span className="block text-sm font-medium mb-1">Výjimky (dovolená, volno, jiná směna)</span>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <input
          type="date"
          aria-label="Výjimka od"
          value={od}
          onChange={(e) => setOd(e.target.value)}
          className="border border-slate-300 rounded px-2 py-1"
        />
        <span>do</span>
        <input
          type="date"
          aria-label="Výjimka do"
          value={doDne}
          onChange={(e) => setDoDne(e.target.value)}
          className="border border-slate-300 rounded px-2 py-1"
        />
        <select
          aria-label="Druh výjimky"
          value={volno ? 'off' : 'shift'}
          onChange={(e) => setVolno(e.target.value === 'off')}
          className="border border-slate-300 rounded px-2 py-1"
        >
          <option value="off">volno</option>
          <option value="shift">jiná směna</option>
        </select>
        {!volno && (
          <>
            <input
              type="time"
              aria-label="Směna od"
              value={start}
              onChange={(e) => setStart(e.target.value)}
              className="border border-slate-300 rounded px-2 py-1"
            />
            <span>–</span>
            <input
              type="time"
              aria-label="Směna do"
              value={end}
              onChange={(e) => setEnd(e.target.value)}
              className="border border-slate-300 rounded px-2 py-1"
            />
          </>
        )}
        <input
          aria-label="Poznámka k výjimce"
          placeholder="poznámka (např. dovolená)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className="border border-slate-300 rounded px-2 py-1"
        />
        <button type="button" onClick={add} className="px-3 py-1 rounded bg-slate-800 text-white">
          Přidat výjimku
        </button>
      </div>
      {error && <p className="text-sm text-red-700 mt-1">{error}</p>}
      {rows.length > 0 && (
        <ul className="mt-2 text-sm space-y-1">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center gap-3">
              <span className="w-24">{new Date(r.date).toLocaleDateString('cs-CZ')}</span>
              <span>
                {r.startTime && r.endTime
                  ? `${r.startTime.slice(0, 5)}–${r.endTime.slice(0, 5)}`
                  : 'volno'}
              </span>
              {r.note && <span className="text-slate-500">{r.note}</span>}
              <button
                type="button"
                onClick={async () => {
                  await deleteScheduleOverride(employeeId, r.id).catch((e) =>
                    setError(e instanceof Error ? e.message : 'Chyba'),
                  );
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
    </div>
  );
}
