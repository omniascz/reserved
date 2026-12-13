import { describe, expect, it } from 'vitest';
import { clampToServiceWindow } from '../service-window.js';

const wh = (dayOfWeek: number, startTime: string, endTime: string) => ({
  dayOfWeek,
  startTime,
  endTime,
});

describe('clampToServiceWindow', () => {
  it('bez okna vrátí pracovní dobu beze změny', () => {
    const h = [wh(1, '09:00:00', '19:00:00')];
    expect(clampToServiceWindow(h, undefined)).toEqual(h);
  });

  it('jiné dny vypadnou, směna se zúží na okno', () => {
    const h = [wh(1, '09:00:00', '19:00:00'), wh(2, '09:00:00', '19:00:00')];
    expect(clampToServiceWindow(h, { days: [2], from: '10:30', to: '14:00' })).toEqual([
      wh(2, '10:30:00', '14:00:00'),
    ]);
  });

  it('směna mimo okno zmizí; prázdné dny = všechny dny', () => {
    const h = [wh(3, '15:00:00', '19:00:00'), wh(4, '08:00:00', '12:00:00')];
    expect(clampToServiceWindow(h, { days: [], from: '07:00', to: '14:00' })).toEqual([
      wh(4, '08:00:00', '12:00:00'),
    ]);
  });
});
