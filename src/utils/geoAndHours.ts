import type { StoreBranch, StoreCoordinates, WeekdayKey } from '../types/vectra.ts';

export const WEEKDAYS_ORDER: WeekdayKey[] = [
  'Mon',
  'Tue',
  'Wed',
  'Thu',
  'Fri',
  'Sat',
  'Sun',
];

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Computes straight-line great-circle distance in kilometers using the Haversine formula.
 * Returns null if either coordinate pair is unavailable.
 */
export function calculateStraightLineKm(
  from?: StoreCoordinates,
  to?: StoreCoordinates
): number | null {
  if (
    !from ||
    !to ||
    !Number.isFinite(from.lat) ||
    !Number.isFinite(from.lng) ||
    !Number.isFinite(to.lat) ||
    !Number.isFinite(to.lng)
  ) {
    return null;
  }

  const R = 6371;
  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(from.lat)) *
      Math.cos(toRadians(to.lat)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((R * c).toFixed(1));
}

function parseMinutes(hhmm: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

/**
 * Evaluates live Open/Closed status in the store's configured timezone.
 */
export function getStoreOpenStatus(
  store: StoreBranch,
  now: Date = new Date()
): {
  status: 'Open' | 'Closed' | 'Unavailable';
  todayHours: string;
  timezoneLabel: string;
  currentDay: WeekdayKey | null;
} {
  if (!store.openingHours || !store.timezone) {
    return {
      status: 'Unavailable',
      todayHours: 'Opening hours not configured',
      timezoneLabel: store.timezone || 'Timezone unavailable',
      currentDay: null,
    };
  }

  try {
    const dayFormatter = new Intl.DateTimeFormat('en-US', {
      timeZone: store.timezone,
      weekday: 'short',
    });
    const timeFormatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: store.timezone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });

    const rawDay = dayFormatter.format(now);
    const dayKey = (WEEKDAYS_ORDER.find((d) =>
      rawDay.toLowerCase().startsWith(d.toLowerCase())
    ) ?? 'Mon') as WeekdayKey;

    const timeStr = timeFormatter.format(now);
    const currentMinutes = parseMinutes(timeStr);
    const schedule = store.openingHours[dayKey];

    if (!schedule) {
      return {
        status: 'Unavailable',
        todayHours: 'Schedule unavailable',
        timezoneLabel: store.timezone,
        currentDay: dayKey,
      };
    }

    if (schedule.closed) {
      return {
        status: 'Closed',
        todayHours: 'Closed today',
        timezoneLabel: store.timezone,
        currentDay: dayKey,
      };
    }

    const openMin = parseMinutes(schedule.open);
    const closeMin = parseMinutes(schedule.close);
    if (openMin === null || closeMin === null || currentMinutes === null) {
      return {
        status: 'Unavailable',
        todayHours: `${schedule.open} – ${schedule.close}`,
        timezoneLabel: store.timezone,
        currentDay: dayKey,
      };
    }

    const isOpen = currentMinutes >= openMin && currentMinutes < closeMin;
    return {
      status: isOpen ? 'Open' : 'Closed',
      todayHours: `${schedule.open} – ${schedule.close}`,
      timezoneLabel: store.timezone,
      currentDay: dayKey,
    };
  } catch {
    return {
      status: 'Unavailable',
      todayHours: 'Hours unavailable',
      timezoneLabel: store.timezone || 'Unavailable',
      currentDay: null,
    };
  }
}

export function formatStoreHoursList(store: StoreBranch): Array<{
  day: WeekdayKey;
  label: string;
}> | null {
  if (!store.openingHours) return null;
  return WEEKDAYS_ORDER.map((day) => {
    const entry = store.openingHours![day];
    if (!entry) return { day, label: 'Not set' };
    if (entry.closed) return { day, label: 'Closed' };
    return { day, label: `${entry.open} – ${entry.close}` };
  });
}
