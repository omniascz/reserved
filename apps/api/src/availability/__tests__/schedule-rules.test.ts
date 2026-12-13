import { describe, expect, it } from 'vitest';
import { applyScheduleRules, isoWeek } from '../schedule-rules.js';

const row = (employeeId: string, weekParity = 'all') => ({
  employeeId,
  dayOfWeek: 1,
  startTime: '09:00:00',
  endTime: '17:00:00',
  breakStartTime: '12:00:00',
  breakEndTime: '13:00:00',
  branchId: null,
  weekParity,
});

describe('isoWeek', () => {
  it('počítá ISO týdny včetně přelomu roku', () => {
    expect(isoWeek('2026-12-21')).toBe(52);
    expect(isoWeek('2026-12-28')).toBe(53);
    expect(isoWeek('2027-01-04')).toBe(1);
    expect(isoWeek('2021-01-03')).toBe(53);
  });
});

describe('applyScheduleRules', () => {
  it('lichý/sudý týden', () => {
    const rows = [row('a', 'odd'), row('b', 'even'), row('c')];
    // 2026-12-21 = týden 52 (sudý)
    expect(applyScheduleRules(rows, '2026-12-21', []).map((r) => r.employeeId)).toEqual(['b', 'c']);
    // 2026-12-28 = týden 53 (lichý)
    expect(applyScheduleRules(rows, '2026-12-28', []).map((r) => r.employeeId)).toEqual(['a', 'c']);
  });

  it('výjimka volno smaže směnu, jiná směna ji nahradí (i v den bez rozpisu)', () => {
    const rows = [row('a'), row('b')];
    const out = applyScheduleRules(rows, '2026-12-21', [
      { employeeId: 'a', startTime: null, endTime: null },
      { employeeId: 'b', startTime: '12:00', endTime: '20:00' },
      { employeeId: 'z', startTime: '10:00', endTime: '14:00' },
    ]);
    expect(out.map((r) => [r.employeeId, r.startTime, r.endTime, r.breakStartTime])).toEqual([
      ['b', '12:00', '20:00', null],
      ['z', '10:00', '14:00', null],
    ]);
  });
});
