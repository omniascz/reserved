// Omezení služby na dny a hodiny (čistá funkce, bez DB).

/** Omezení služby na dny/hodiny (services.metadata.bookingWindow). */
export interface ServiceWindow {
  days: number[];
  from: string;
  to: string;
}

/**
 * Ořízne pracovní dobu na okno služby: jiné dny vypadnou, směna se zúží na
 * from–to. Kalkulátor tak nenabídne ani nepřijme termín mimo okno.
 */
export function clampToServiceWindow<
  T extends { dayOfWeek: number; startTime: string; endTime: string },
>(hours: T[], window: ServiceWindow | undefined): T[] {
  if (!window) return hours;
  const hhmm = (t: string) => t.slice(0, 5);
  return hours
    .filter((h) => window.days.length === 0 || window.days.includes(h.dayOfWeek))
    .map((h) => {
      const start = hhmm(h.startTime) < window.from ? `${window.from}:00` : h.startTime;
      const end = hhmm(h.endTime) > window.to ? `${window.to}:00` : h.endTime;
      return { ...h, startTime: start, endTime: end };
    })
    .filter((h) => hhmm(h.startTime) < hhmm(h.endTime));
}
