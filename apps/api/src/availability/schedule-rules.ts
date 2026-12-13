// Střídání směn (lichý/sudý týden) a výjimky na konkrétní den — čisté funkce.

/** ISO číslo týdne (1–53) pro datum YYYY-MM-DD. */
export function isoWeek(date: string): number {
  const d = new Date(`${date}T00:00:00Z`);
  const dow = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dow); // čtvrtek téhož týdne určuje rok i týden
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  return Math.ceil(((d.getTime() - yearStart) / 86_400_000 + 1) / 7);
}

export interface ScheduleOverride {
  employeeId: string;
  startTime: string | null;
  endTime: string | null;
}

/**
 * 1) Vyřadí směny jiné parity týdne. 2) Pracovníkovi s výjimkou na ten den
 * nahradí směny výjimkou (bez časů = volno).
 */
export function applyScheduleRules<
  T extends {
    employeeId: string;
    dayOfWeek: number;
    startTime: string;
    endTime: string;
    weekParity?: string | null;
  },
>(rows: T[], date: string, overrides: ScheduleOverride[]): T[] {
  const odd = isoWeek(date) % 2 === 1;
  const byParity = rows.filter(
    (r) => !r.weekParity || r.weekParity === 'all' || (r.weekParity === 'odd') === odd,
  );
  if (overrides.length === 0) return byParity;
  const overridden = new Set(overrides.map((o) => o.employeeId));
  const result = byParity.filter((r) => !overridden.has(r.employeeId));
  for (const o of overrides) {
    if (!o.startTime || !o.endTime) continue; // volno
    const template = rows.find((r) => r.employeeId === o.employeeId);
    const dayOfWeek = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
    result.push({
      ...(template ?? ({} as T)),
      employeeId: o.employeeId,
      dayOfWeek,
      startTime: o.startTime,
      endTime: o.endTime,
      breakStartTime: null,
      breakEndTime: null,
      weekParity: 'all',
    } as T);
  }
  return result;
}
