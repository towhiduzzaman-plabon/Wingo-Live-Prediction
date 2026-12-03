/**
 * Bangladesh Standard Time (Asia/Dhaka, fixed UTC+6, no DST) utilities.
 * Decodes exact real-world bet/round start timestamps directly from 17-digit
 * WinGo period numbers (30S: 10005, 1M: 10001) so every live, synced, or
 * historical round displays the exact BD time regardless of device timezone.
 */

export const BD_OFFSET_MS = 6 * 60 * 60 * 1000;

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export interface BdDateParts {
  year: number;
  month: number;
  day: number;
  hour24: number;
  hour12: number;
  minute: number;
  second: number;
  ampm: 'AM' | 'PM';
  dateKey: string; // YYYY-MM-DD in BD time
  shortDate: string; // e.g. "03 Dec"
}

export interface BdRecordTimeInfo {
  ms: number | null;
  time: string; // e.g. "10:25:30 AM" (30S) or "10:25 AM" (1M)
  timeWithSeconds: string; // always "10:25:30 AM"
  date: string; // e.g. "03 Dec"
  isToday: boolean;
  ago: string; // e.g. "Now", "2m ago", "1h 15m ago"
  full: string; // e.g. "03 Dec 2026, 10:25:30 AM BD"
}

export function utcMsToBdParts(utcMs: number): BdDateParts {
  const shifted = new Date(utcMs + BD_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const hour24 = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  const second = shifted.getUTCSeconds();
  const ampm: 'AM' | 'PM' = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  const dateKey = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const shortDate = `${String(day).padStart(2, '0')} ${MONTH_SHORT[month - 1] ?? ''}`;

  return {
    year,
    month,
    day,
    hour24,
    hour12,
    minute,
    second,
    ampm,
    dateKey,
    shortDate,
  };
}

/**
 * Decodes the exact UTC millisecond when a WinGo round opens for betting.
 * Verified against live WinGo feed:
 * - 30S (10005): slot 0001..2880 -> open = 00:00 UTC + (slot - 1) * 30s
 * - 1M  (10001): slot 0001..1440 -> open = 00:00 UTC + (slot - 1) * 60s
 */
export function getPeriodStartUtcMs(
  period?: string | null,
  fallbackTimestamp?: number
): number | null {
  const p = period?.trim() ?? '';
  if (/^\d{17}$/.test(p)) {
    const year = Number(p.slice(0, 4));
    const month = Number(p.slice(4, 6));
    const day = Number(p.slice(6, 8));
    const gameCode = p.slice(8, 13);
    const slot = Number(p.slice(13, 17));
    if (
      year >= 2020 &&
      year <= 2035 &&
      month >= 1 &&
      month <= 12 &&
      day >= 1 &&
      day <= 31 &&
      slot >= 1
    ) {
      if (gameCode === '10005' && slot <= 2880) {
        return Date.UTC(year, month - 1, day, 0, 0, 0) + (slot - 1) * 30_000;
      }
      if (gameCode === '10001' && slot <= 1440) {
        return Date.UTC(year, month - 1, day, 0, 0, 0) + (slot - 1) * 60_000;
      }
    }
  }

  if (
    typeof fallbackTimestamp === 'number' &&
    Number.isFinite(fallbackTimestamp) &&
    fallbackTimestamp > 0
  ) {
    return fallbackTimestamp;
  }

  return null;
}

export function is30sPeriod(period?: string | null): boolean {
  const p = period?.trim() ?? '';
  return /^\d{17}$/.test(p) && p.slice(8, 13) === '10005';
}

/** Fixed-width live BD clock string, e.g. "10:26:07 AM" */
export function formatBdClock(utcMs: number): string {
  const p = utcMsToBdParts(utcMs);
  const hh = String(p.hour12).padStart(2, '0');
  const mm = String(p.minute).padStart(2, '0');
  const ss = String(p.second).padStart(2, '0');
  return `${hh}:${mm}:${ss} ${p.ampm}`;
}

/** BD time string, e.g. "10:25:30 AM" or "10:25 AM" */
export function formatBdTime(utcMs: number, includeSeconds = true): string {
  const p = utcMsToBdParts(utcMs);
  const hh = String(p.hour12).padStart(2, '0');
  const mm = String(p.minute).padStart(2, '0');
  if (!includeSeconds) {
    return `${hh}:${mm} ${p.ampm}`;
  }
  const ss = String(p.second).padStart(2, '0');
  return `${hh}:${mm}:${ss} ${p.ampm}`;
}

/** Short BD date, e.g. "03 Dec" */
export function formatBdDateShort(utcMs: number): string {
  return utcMsToBdParts(utcMs).shortDate;
}

/** BD date key YYYY-MM-DD (useful for CSV filenames) */
export function formatBdDateKey(utcMs: number = Date.now()): string {
  return utcMsToBdParts(utcMs).dateKey;
}

/** Relative elapsed time in minutes/hours/days */
export function formatBdRelativeAge(utcMs: number, nowMs: number = Date.now()): string {
  const diffSec = Math.floor((nowMs - utcMs) / 1000);
  if (diffSec < 30) return 'Now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  const remMin = diffMin % 60;
  if (diffHours < 24) {
    return remMin > 0 ? `${diffHours}h ${remMin}m ago` : `${diffHours}h ago`;
  }
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d ago`;
}

/** Full BD date & time string, e.g. "03 Dec 2026, 10:25:30 AM BD" */
export function formatBdFullDateTime(
  period?: string | null,
  fallbackTimestamp?: number
): string {
  const ms = getPeriodStartUtcMs(period, fallbackTimestamp);
  if (ms === null) return '--';
  const p = utcMsToBdParts(ms);
  const hh = String(p.hour12).padStart(2, '0');
  const mm = String(p.minute).padStart(2, '0');
  const ss = String(p.second).padStart(2, '0');
  return `${p.shortDate} ${p.year}, ${hh}:${mm}:${ss} ${p.ampm} BD`;
}

/** Complete BD timestamp breakdown for any signal/history record */
export function formatBdRecordTime(
  period?: string | null,
  fallbackTimestamp?: number,
  nowMs: number = Date.now()
): BdRecordTimeInfo {
  const ms = getPeriodStartUtcMs(period, fallbackTimestamp);
  if (ms === null) {
    return {
      ms: null,
      time: '--',
      timeWithSeconds: '--',
      date: '--',
      isToday: true,
      ago: '',
      full: '--',
    };
  }

  const p = utcMsToBdParts(ms);
  const todayKey = utcMsToBdParts(nowMs).dateKey;
  const includeSec = is30sPeriod(period) || p.second !== 0;
  const hh = String(p.hour12).padStart(2, '0');
  const mm = String(p.minute).padStart(2, '0');
  const ss = String(p.second).padStart(2, '0');
  const timeWithSeconds = `${hh}:${mm}:${ss} ${p.ampm}`;
  const time = includeSec ? timeWithSeconds : `${hh}:${mm} ${p.ampm}`;

  return {
    ms,
    time,
    timeWithSeconds,
    date: p.shortDate,
    isToday: p.dateKey === todayKey,
    ago: formatBdRelativeAge(ms, nowMs),
    full: `${p.shortDate} ${p.year}, ${timeWithSeconds} BD`,
  };
}
