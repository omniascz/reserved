'use client';

// Den po holičích: jeden sloupec na pracovníka (jako „resource“ pohled).
// Vlastní mřížka — sloupcové pohledy FullCalendar jsou placený Premium doplněk.

import type { AdminBlock, AdminBooking, AdminEmployee, AdminService } from '@/lib/api';

const START_HOUR = 7;
const END_HOUR = 22;
const SLOT_MIN = 30;
const SLOT_PX = 40;
const PX_PER_MIN = SLOT_PX / SLOT_MIN;

/** Minuty od START_HOUR v místním čase (oříznuto na rozsah mřížky). */
function minutesFromStart(d: Date, day: Date): number {
  const dayStart = new Date(day);
  dayStart.setHours(START_HOUR, 0, 0, 0);
  const m = (d.getTime() - dayStart.getTime()) / 60000;
  return Math.max(0, Math.min((END_HOUR - START_HOUR) * 60, m));
}

export function EmployeeColumns({
  day,
  employees,
  bookings,
  blocks,
  services,
  statusColors,
  blockColor,
  onPrev,
  onNext,
  onToday,
  onBookingClick,
  onSlotClick,
}: {
  day: Date;
  employees: AdminEmployee[];
  bookings: AdminBooking[];
  blocks: AdminBlock[];
  services: AdminService[];
  statusColors: Record<string, string>;
  blockColor: string;
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
  onBookingClick: (b: AdminBooking) => void;
  onSlotClick: (start: Date, employeeId: string) => void;
}) {
  const slots = Array.from({ length: ((END_HOUR - START_HOUR) * 60) / SLOT_MIN }, (_, i) => i);
  const height = slots.length * SLOT_PX;
  const sameDay = (iso: string) => new Date(iso).toDateString() === day.toDateString();
  const serviceName = new Map(services.map((s) => [s.id, s.name]));

  return (
    <div data-testid="employee-columns">
      <div className="flex items-center gap-2 mb-3">
        <button
          type="button"
          onClick={onPrev}
          aria-label="Předchozí den"
          className="px-3 py-1.5 rounded bg-slate-800 text-white"
        >
          ‹
        </button>
        <button
          type="button"
          onClick={onNext}
          aria-label="Další den"
          className="px-3 py-1.5 rounded bg-slate-800 text-white"
        >
          ›
        </button>
        <button
          type="button"
          onClick={onToday}
          className="px-3 py-1.5 rounded bg-slate-800 text-white"
        >
          Dnes
        </button>
        <h3 className="text-xl font-bold ml-4">
          {day.toLocaleDateString('cs-CZ', {
            weekday: 'long',
            day: 'numeric',
            month: 'numeric',
            year: 'numeric',
          })}
        </h3>
      </div>
      <div className="overflow-x-auto">
        <div
          className="grid min-w-max"
          style={{ gridTemplateColumns: `3rem repeat(${employees.length}, minmax(11rem, 1fr))` }}
        >
          <div />
          {employees.map((e) => (
            <div key={e.id} className="text-center font-semibold border-b border-slate-200 py-2">
              {e.displayName ?? `${e.firstName} ${e.lastName}`}
            </div>
          ))}
          <div className="relative" style={{ height }}>
            {slots
              .filter((i) => i % 2 === 0)
              .map((i) => (
                <div
                  key={i}
                  className="absolute right-1 text-xs text-slate-500"
                  style={{ top: i * SLOT_PX - 6 }}
                >
                  {START_HOUR + i / 2}
                </div>
              ))}
          </div>
          {employees.map((e) => (
            <div
              key={e.id}
              className="relative border-l border-slate-200"
              style={{ height }}
              data-employee-column={e.id}
            >
              {slots.map((i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={`Nová rezervace ${e.firstName} ${String(START_HOUR + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`}
                  onClick={() => {
                    const d = new Date(day);
                    d.setHours(START_HOUR, i * SLOT_MIN, 0, 0);
                    onSlotClick(d, e.id);
                  }}
                  className={`absolute left-0 right-0 hover:bg-brand-50 ${i % 2 ? 'border-t border-dotted border-slate-100' : 'border-t border-slate-200'}`}
                  style={{ top: i * SLOT_PX, height: SLOT_PX }}
                />
              ))}
              {blocks
                .filter(
                  (bl) =>
                    (bl.employeeId === null || bl.employeeId === e.id) && sameDay(bl.startsAt),
                )
                .map((bl) => {
                  const top = minutesFromStart(new Date(bl.startsAt), day) * PX_PER_MIN;
                  const h = minutesFromStart(new Date(bl.endsAt), day) * PX_PER_MIN - top;
                  return (
                    <div
                      key={bl.id}
                      className="absolute left-1 right-1 rounded text-xs text-white px-1 overflow-hidden pointer-events-none opacity-80"
                      style={{ top, height: Math.max(h, 12), background: blockColor }}
                    >
                      🚫 {bl.title ?? 'Blokace'}
                    </div>
                  );
                })}
              {bookings
                .filter((b) => b.employeeId === e.id && sameDay(b.startsAt))
                .map((b) => {
                  const s = new Date(b.startsAt);
                  const top = minutesFromStart(s, day) * PX_PER_MIN;
                  const h = minutesFromStart(new Date(b.endsAt), day) * PX_PER_MIN - top;
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => onBookingClick(b)}
                      className="absolute left-1 right-1 rounded text-left text-xs text-white px-1.5 py-0.5 overflow-hidden shadow-sm"
                      style={{
                        top,
                        height: Math.max(h, 16),
                        background: statusColors[b.status] ?? '#64748b',
                      }}
                    >
                      <span className="font-semibold">
                        {s.toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' })}
                      </span>{' '}
                      {b.customerName}
                      <span className="block opacity-90">{serviceName.get(b.serviceId) ?? ''}</span>
                    </button>
                  );
                })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
