import type { PredictionRecord } from '../types/signal';

export type MarketSlotStatus = 'GOLDEN' | 'GOOD' | 'NEUTRAL' | 'AVOID' | 'COLLECTING' | 'NO_DATA';

export interface BdTimeParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
  weekday: number; // 0=Sun .. 6=Sat
  dateKey: string; // YYYY-MM-DD (BDT)
  shortDate: string; // e.g., "27 Nov"
  weekdayShort: string; // Sun..Sat
  ms: number;
}

export interface HourMarketBucket {
  hour: number; // 0-23 (BDT)
  label12h: string; // e.g., "7 PM"
  range12h: string; // e.g., "7:00 PM – 8:00 PM"
  wins: number;
  losses: number;
  total: number;
  jackpots: number;
  s4Losses: number;
  winRate: number;
  wilsonLo: number;
  wilsonHi: number;
  pnl: number;
  status: MarketSlotStatus;
  isCurrentHour: boolean;
}

export interface WeekdayMarketBucket {
  weekday: number; // 0=Sun..6=Sat
  shortName: string;
  fullName: string;
  wins: number;
  losses: number;
  total: number;
  jackpots: number;
  s4Losses: number;
  winRate: number;
  pnl: number;
  status: MarketSlotStatus;
  isToday: boolean;
}

export interface MonthCycleBucket {
  id: 'EARLY' | 'MID' | 'LATE';
  label: string;
  rangeLabel: string;
  wins: number;
  losses: number;
  total: number;
  s4Losses: number;
  winRate: number;
  pnl: number;
  status: MarketSlotStatus;
  isCurrentCycle: boolean;
}

export interface CalendarDayBucket {
  dateKey: string; // YYYY-MM-DD (BDT)
  shortDate: string; // e.g., "27 Nov"
  dayOfMonth: number; // 1-31
  weekdayShort: string;
  wins: number;
  losses: number;
  total: number;
  jackpots: number;
  s4Losses: number;
  winRate: number;
  pnl: number;
  isBadDay: boolean;
  isGoodDay: boolean;
  status: MarketSlotStatus;
}

export interface BadMarketWave {
  startDateKey: string;
  startShortDate: string;
  endDateKey: string;
  endShortDate: string;
  daysCount: number;
  totalRounds: number;
  wins: number;
  losses: number;
  winRate: number;
  s4Losses: number;
  pnl: number;
  isOngoing: boolean;
}

export interface DayOfMonthHotspot {
  day: number; // 1-31
  total: number;
  wins: number;
  winRate: number;
  pnl: number;
  status: MarketSlotStatus;
}

export interface PlayWindowRecommendation {
  startHour: number; // 0-23 (BDT)
  endHour: number; // exclusive hour 0-23 (BDT)
  rangeLabel: string; // e.g., "8:00 PM – 10:00 PM BD"
  hoursCount: number;
  wins: number;
  losses: number;
  total: number;
  s4Losses: number;
  winRate: number;
  wilsonLo: number;
  pnl: number;
  grade: 'GOLDEN' | 'GOOD' | 'AVOID';
  isActiveNow: boolean;
  minutesUntilStart: number;
  countdownLabel: string;
}

export interface HalfHourMarketSlot {
  slotIndex: number; // 0..47
  hour: number;
  half: 0 | 1; // 0 = :00-:30, 1 = :30-:00
  rangeLabel: string; // e.g., "8:30 PM – 9:00 PM"
  wins: number;
  losses: number;
  total: number;
  s4Losses: number;
  winRate: number;
  wilsonLo: number;
  pnl: number;
  status: MarketSlotStatus;
  isCurrentSlot: boolean;
}

export interface DaySessionBucket {
  id: 'MORNING' | 'AFTERNOON' | 'EVENING' | 'NIGHT';
  titleBn: string;
  titleEn: string;
  rangeLabel: string;
  hours: number[];
  wins: number;
  losses: number;
  total: number;
  s4Losses: number;
  winRate: number;
  pnl: number;
  status: MarketSlotStatus;
  isCurrentSession: boolean;
}

export interface QuarterHourMarketSlot {
  slotIndex: number; // 0..95 (every 15 minutes in BD time)
  hour: number;
  quarter: 0 | 1 | 2 | 3; // 0=:00, 1=:15, 2=:30, 3=:45
  rangeLabel: string; // e.g., "8:15 PM – 8:30 PM"
  durationMinutes: number; // 15
  wins: number;
  losses: number;
  total: number;
  s4Losses: number;
  winRate: number;
  wilsonLo: number;
  pnl: number;
  status: MarketSlotStatus;
  isCurrentSlot: boolean;
}

export interface BadMarketMinuteEpisode {
  startMs: number;
  endMs: number;
  dateShort: string;
  startLabel: string; // e.g., "8:12 PM"
  endLabel: string; // e.g., "8:26 PM"
  durationMinutes: number; // >= 1
  rounds: number;
  wins: number;
  losses: number;
  winRate: number;
  s4Losses: number;
  pnl: number;
  isOngoing: boolean;
}

export interface BadMarketDurationSummary {
  episodeCount: number;
  avgDurationMinutes: number;
  minDurationMinutes: number;
  maxDurationMinutes: number;
  typicalRangeBn: string; // e.g., "৬ – ১৮ মিনিট (গড়ে ১১ মিনিট)"
  liveEpisode: BadMarketMinuteEpisode | null;
  liveElapsedMinutes: number;
  estimatedRemainingMinutes: number | null;
  recentEpisodes: BadMarketMinuteEpisode[]; // Newest first (up to 6)
}

export interface MarketTimeAnalysis {
  nowBd: BdTimeParts;
  totalEvaluated: number;
  activeDaysCount: number;
  currentVerdict: {
    action: 'PLAY' | 'CAREFUL' | 'AVOID';
    playScore: number; // 0-100 live enter-now quality score
    headline: string;
    headlineBn: string;
    detail: string;
    currentHourBucket: HourMarketBucket;
    todayHourRounds: number;
    todayHourWinRate: number;
    recent20WinRate: number;
    recent20Count: number;
    nextGoodHour: HourMarketBucket | null;
    nextGoodCountdown: string | null;
  };
  hourly: HourMarketBucket[];
  bestHours: HourMarketBucket[];
  avoidHours: HourMarketBucket[];
  bestPlayWindows: PlayWindowRecommendation[];
  avoidPlayWindows: PlayWindowRecommendation[];
  peakHalfHours: HalfHourMarketSlot[];
  avoidHalfHours: HalfHourMarketSlot[];
  peakQuarterHours: QuarterHourMarketSlot[];
  avoidQuarterHours: QuarterHourMarketSlot[];
  badMarketMinutes: BadMarketDurationSummary;
  daySessions: DaySessionBucket[];
  bestSession: DaySessionBucket | null;
  weekdays: WeekdayMarketBucket[]; // Ordered Sat -> Fri for BD users
  bestDay: WeekdayMarketBucket | null;
  worstDay: WeekdayMarketBucket | null;
  monthCycles: MonthCycleBucket[];
  worstCycle: MonthCycleBucket | null;
  badDateHotspots: DayOfMonthHotspot[]; // Specific tarikh (1-31) with worst performance
  dailyTimeline: CalendarDayBucket[]; // Newest first
  badWaves: BadMarketWave[]; // Newest first
  ongoingBadWave: BadMarketWave | null;
  latestBadStartDate: BadMarketWave | null;
  goodStreakDays: number;
  goodStreakSince: string | null;
}

const BD_OFFSET_MS = 6 * 60 * 60 * 1000;
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAY_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
// Saturday-first display order for Bangladesh
const BD_WEEKDAY_ORDER = [6, 0, 1, 2, 3, 4, 5];

export function formatHour12h(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h === 0) return '12 AM';
  if (h < 12) return `${h} AM`;
  if (h === 12) return '12 PM';
  return `${h - 12} PM`;
}

export function formatHourRange12h(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const next = (h + 1) % 24;
  return `${formatTime12h(h, 0)} – ${formatTime12h(next, 0)}`;
}

export function formatTime12h(hour: number, minute: number): string {
  const h = ((hour % 24) + 24) % 24;
  const mm = String(minute).padStart(2, '0');
  if (h === 0) return `12:${mm} AM`;
  if (h < 12) return `${h}:${mm} AM`;
  if (h === 12) return `12:${mm} PM`;
  return `${h - 12}:${mm} PM`;
}

function formatCountdownMinutes(mins: number): string {
  if (mins <= 0) return 'এখনই চলছে (LIVE NOW)';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m} মিনিট পর শুরু`;
  if (m === 0) return `${h} ঘণ্টা পর শুরু`;
  return `${h} ঘণ্টা ${m} মি. পর শুরু`;
}

function msToBdParts(utcMs: number): BdTimeParts {
  const shifted = new Date(utcMs + BD_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const hour = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  const weekday = shifted.getUTCDay();
  const dateKey = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const shortDate = `${String(day).padStart(2, '0')} ${MONTH_NAMES[month - 1] ?? ''}`;
  return {
    year,
    month,
    day,
    hour,
    minute,
    weekday,
    dateKey,
    shortDate,
    weekdayShort: WEEKDAY_SHORT[weekday] ?? 'Sun',
    ms: utcMs,
  };
}

/**
 * Decodes exact UTC timestamp (converted to BD UTC+6 parts) directly from a WinGo period string.
 * - 30S issue: YYYYMMDD + "10005" + RRRR (slot 0001..2880, 30s per slot from 00:00 UTC)
 * - 1M issue:  YYYYMMDD + "10001" + RRRR (slot 0001..1440, 60s per slot from 00:00 UTC)
 * Falls back cleanly to record.timestamp if period format differs.
 */
export function decodeRecordBdTime(record: PredictionRecord): BdTimeParts | null {
  const p = record.period?.trim() ?? '';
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
        const utcMs = Date.UTC(year, month - 1, day, 0, 0, 0) + slot * 30 * 1000;
        return msToBdParts(utcMs);
      }
      if (gameCode === '10001' && slot <= 1440) {
        const utcMs = Date.UTC(year, month - 1, day, 0, 0, 0) + slot * 60 * 1000;
        return msToBdParts(utcMs);
      }
    }
  }

  if (record.timestamp && Number.isFinite(record.timestamp) && record.timestamp > 0) {
    return msToBdParts(record.timestamp);
  }
  return null;
}

/**
 * Wilson 90% confidence interval (z = 1.645) prevents small-sample luck from
 * mislabeling noisy 5–10 round hours as Golden or Avoid.
 */
function wilsonBounds90(wins: number, total: number): { lo: number; hi: number } {
  if (total <= 0) return { lo: 0, hi: 1 };
  const p = wins / total;
  const z = 1.645;
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = (p + z2 / (2 * total)) / denom;
  const half = (z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total)) / denom;
  return {
    lo: Math.max(0, center - half),
    hi: Math.min(1, center + half),
  };
}

function classifyBucket(
  wins: number,
  total: number,
  pnl: number,
  s4Losses: number,
  minSample: number
): { status: MarketSlotStatus; lo: number; hi: number } {
  if (total === 0) return { status: 'NO_DATA', lo: 0, hi: 1 };
  const { lo, hi } = wilsonBounds90(wins, total);
  if (total < minSample) return { status: 'COLLECTING', lo, hi };

  const wr = (wins / total) * 100;
  const s4Rate = s4Losses / total;

  if (lo >= 0.53 || (wr >= 58 && pnl >= 0 && s4Rate <= 0.08)) {
    return { status: 'GOLDEN', lo, hi };
  }
  if (hi <= 0.49 || (wr <= 45 && pnl < 0) || s4Rate >= 0.16) {
    return { status: 'AVOID', lo, hi };
  }
  if (wr >= 52 && pnl >= 0) {
    return { status: 'GOOD', lo, hi };
  }
  return { status: 'NEUTRAL', lo, hi };
}

export function analyzeMarketTimeIntelligence(
  records: PredictionRecord[],
  nowMs: number = Date.now()
): MarketTimeAnalysis {
  const nowBd = msToBdParts(nowMs);

  const evaluated: { rec: PredictionRecord; bd: BdTimeParts; isWin: boolean; isJackpot: boolean; isS4Loss: boolean }[] = [];

  for (const rec of records) {
    if (rec.status === 'WAIT' || rec.status === 'SKIP' || rec.isSkipped) continue;
    const bd = decodeRecordBdTime(rec);
    if (!bd) continue;
    const isWin = rec.status === 'WIN' || rec.status === 'WIN_JACK';
    const isLoss = rec.status === 'LOSS' || rec.status === 'LOSS_JACK';
    if (!isWin && !isLoss) continue;
    const isJackpot = Boolean(rec.isJackpot || rec.status === 'WIN_JACK' || rec.status === 'LOSS_JACK');
    const isS4Loss = isLoss && (rec.stepNum ?? 1) >= 4;
    evaluated.push({ rec, bd, isWin, isJackpot, isS4Loss });
  }

  // Sort chronologically oldest -> newest for rolling & wave analysis
  evaluated.sort((a, b) => a.bd.ms - b.bd.ms || a.rec.period.localeCompare(b.rec.period));

  // 1. 24-Hour BD Buckets & 48 Half-Hour Precision Buckets
  const rawHours = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    wins: 0,
    losses: 0,
    jackpots: 0,
    s4Losses: 0,
    pnl: 0,
  }));

  const rawHalfHours = Array.from({ length: 48 }, (_, slotIndex) => ({
    slotIndex,
    hour: Math.floor(slotIndex / 2),
    half: (slotIndex % 2) as 0 | 1,
    wins: 0,
    losses: 0,
    s4Losses: 0,
    pnl: 0,
  }));

  const rawQuarterHours = Array.from({ length: 96 }, (_, slotIndex) => ({
    slotIndex,
    hour: Math.floor(slotIndex / 4),
    quarter: (slotIndex % 4) as 0 | 1 | 2 | 3,
    wins: 0,
    losses: 0,
    s4Losses: 0,
    pnl: 0,
  }));

  // 2. Weekday Buckets (0..6)
  const rawWeekdays = Array.from({ length: 7 }, (_, weekday) => ({
    weekday,
    wins: 0,
    losses: 0,
    jackpots: 0,
    s4Losses: 0,
    pnl: 0,
  }));

  // 3. Month Cycle Buckets (1-10, 11-20, 21-31)
  const rawCycles: Record<
    'EARLY' | 'MID' | 'LATE',
    { wins: number; losses: number; s4Losses: number; pnl: number }
  > = {
    EARLY: { wins: 0, losses: 0, s4Losses: 0, pnl: 0 },
    MID: { wins: 0, losses: 0, s4Losses: 0, pnl: 0 },
    LATE: { wins: 0, losses: 0, s4Losses: 0, pnl: 0 },
  };

  // 4. Day-of-Month (1-31) Hotspots
  const rawDom = Array.from({ length: 31 }, (_, idx) => ({
    day: idx + 1,
    wins: 0,
    losses: 0,
    s4Losses: 0,
    pnl: 0,
  }));

  // 5. Daily Calendar Map
  const byDayMap = new Map<
    string,
    {
      dateKey: string;
      shortDate: string;
      dayOfMonth: number;
      weekdayShort: string;
      wins: number;
      losses: number;
      jackpots: number;
      s4Losses: number;
      pnl: number;
    }
  >();

  let todayHourWins = 0;
  let todayHourTotal = 0;

  for (const item of evaluated) {
    const { rec, bd, isWin, isJackpot, isS4Loss } = item;
    const pnl = Number.isFinite(rec.pnlDelta) ? rec.pnlDelta : 0;

    // Hour
    const hb = rawHours[bd.hour];
    if (isWin) hb.wins += 1;
    else hb.losses += 1;
    if (isJackpot) hb.jackpots += 1;
    if (isS4Loss) hb.s4Losses += 1;
    hb.pnl += pnl;

    // 30-Minute Precision Sub-Slot
    const hhIdx = bd.hour * 2 + (bd.minute >= 30 ? 1 : 0);
    const hhb = rawHalfHours[hhIdx];
    if (hhb) {
      if (isWin) hhb.wins += 1;
      else hhb.losses += 1;
      if (isS4Loss) hhb.s4Losses += 1;
      hhb.pnl += pnl;
    }

    // 15-Minute Precision Sub-Slot
    const qhIdx = bd.hour * 4 + Math.floor(bd.minute / 15);
    const qhb = rawQuarterHours[qhIdx];
    if (qhb) {
      if (isWin) qhb.wins += 1;
      else qhb.losses += 1;
      if (isS4Loss) qhb.s4Losses += 1;
      qhb.pnl += pnl;
    }

    if (bd.dateKey === nowBd.dateKey && bd.hour === nowBd.hour) {
      todayHourTotal += 1;
      if (isWin) todayHourWins += 1;
    }

    // Weekday
    const wb = rawWeekdays[bd.weekday];
    if (isWin) wb.wins += 1;
    else wb.losses += 1;
    if (isJackpot) wb.jackpots += 1;
    if (isS4Loss) wb.s4Losses += 1;
    wb.pnl += pnl;

    // Month cycle
    const cycleKey: 'EARLY' | 'MID' | 'LATE' =
      bd.day <= 10 ? 'EARLY' : bd.day <= 20 ? 'MID' : 'LATE';
    const cb = rawCycles[cycleKey];
    if (isWin) cb.wins += 1;
    else cb.losses += 1;
    if (isS4Loss) cb.s4Losses += 1;
    cb.pnl += pnl;

    // Day of month (1..31)
    const dom = rawDom[bd.day - 1];
    if (dom) {
      if (isWin) dom.wins += 1;
      else dom.losses += 1;
      if (isS4Loss) dom.s4Losses += 1;
      dom.pnl += pnl;
    }

    // Calendar date
    const existing = byDayMap.get(bd.dateKey) ?? {
      dateKey: bd.dateKey,
      shortDate: bd.shortDate,
      dayOfMonth: bd.day,
      weekdayShort: bd.weekdayShort,
      wins: 0,
      losses: 0,
      jackpots: 0,
      s4Losses: 0,
      pnl: 0,
    };
    if (isWin) existing.wins += 1;
    else existing.losses += 1;
    if (isJackpot) existing.jackpots += 1;
    if (isS4Loss) existing.s4Losses += 1;
    existing.pnl += pnl;
    byDayMap.set(bd.dateKey, existing);
  }

  const hourly: HourMarketBucket[] = rawHours.map((b) => {
    const total = b.wins + b.losses;
    const pnl = Math.round(b.pnl * 100) / 100;
    const { status, lo, hi } = classifyBucket(b.wins, total, pnl, b.s4Losses, 15);
    return {
      hour: b.hour,
      label12h: formatHour12h(b.hour),
      range12h: formatHourRange12h(b.hour),
      wins: b.wins,
      losses: b.losses,
      total,
      jackpots: b.jackpots,
      s4Losses: b.s4Losses,
      winRate: total > 0 ? Math.round((b.wins / total) * 100) : 0,
      wilsonLo: Math.round(lo * 100),
      wilsonHi: Math.round(hi * 100),
      pnl,
      status,
      isCurrentHour: b.hour === nowBd.hour,
    };
  });

  const qualifiedHours = hourly.filter((h) => h.total >= 15);
  const hourRankPool = qualifiedHours.length >= 3 ? qualifiedHours : hourly.filter((h) => h.total >= 5);
  const fallbackPool = hourRankPool.length > 0 ? hourRankPool : hourly.filter((h) => h.total > 0);

  const bestHours = [...fallbackPool]
    .filter((h) => h.status === 'GOLDEN' || h.status === 'GOOD' || h.winRate >= 52)
    .sort((a, b) => b.wilsonLo - a.wilsonLo || b.winRate - a.winRate || b.pnl - a.pnl)
    .slice(0, 4);

  const avoidHours = [...fallbackPool]
    .filter((h) => h.status === 'AVOID' || h.winRate < 48 || h.pnl < 0)
    .sort((a, b) => a.wilsonHi - b.wilsonHi || a.winRate - b.winRate || a.pnl - b.pnl)
    .slice(0, 4);

  const weekdays: WeekdayMarketBucket[] = BD_WEEKDAY_ORDER.map((wd) => {
    const b = rawWeekdays[wd];
    const total = b.wins + b.losses;
    const pnl = Math.round(b.pnl * 100) / 100;
    const { status } = classifyBucket(b.wins, total, pnl, b.s4Losses, 15);
    return {
      weekday: wd,
      shortName: WEEKDAY_SHORT[wd],
      fullName: WEEKDAY_FULL[wd],
      wins: b.wins,
      losses: b.losses,
      total,
      jackpots: b.jackpots,
      s4Losses: b.s4Losses,
      winRate: total > 0 ? Math.round((b.wins / total) * 100) : 0,
      pnl,
      status,
      isToday: wd === nowBd.weekday,
    };
  });

  const activeDays = weekdays.filter((w) => w.total >= 10);
  const weekdayPool = activeDays.length >= 2 ? activeDays : weekdays.filter((w) => w.total > 0);
  const bestDay =
    weekdayPool.length > 0
      ? [...weekdayPool].sort((a, b) => b.winRate - a.winRate || b.pnl - a.pnl)[0]
      : null;
  const worstDay =
    weekdayPool.length > 1
      ? [...weekdayPool].sort((a, b) => a.winRate - b.winRate || a.pnl - b.pnl)[0]
      : null;

  const currentCycleId: 'EARLY' | 'MID' | 'LATE' =
    nowBd.day <= 10 ? 'EARLY' : nowBd.day <= 20 ? 'MID' : 'LATE';

  const monthCycles: MonthCycleBucket[] = (
    [
      { id: 'EARLY', label: 'Early Month', rangeLabel: '1–10 Tarikh' },
      { id: 'MID', label: 'Mid Month', rangeLabel: '11–20 Tarikh' },
      { id: 'LATE', label: 'Late Month', rangeLabel: '21–31 Tarikh' },
    ] as const
  ).map((meta) => {
    const c = rawCycles[meta.id];
    const total = c.wins + c.losses;
    const pnl = Math.round(c.pnl * 100) / 100;
    const { status } = classifyBucket(c.wins, total, pnl, c.s4Losses, 20);
    return {
      id: meta.id,
      label: meta.label,
      rangeLabel: meta.rangeLabel,
      wins: c.wins,
      losses: c.losses,
      total,
      s4Losses: c.s4Losses,
      winRate: total > 0 ? Math.round((c.wins / total) * 100) : 0,
      pnl,
      status,
      isCurrentCycle: meta.id === currentCycleId,
    };
  });

  const populatedCycles = monthCycles.filter((c) => c.total >= 10);
  const worstCycle =
    populatedCycles.length > 0
      ? [...populatedCycles].sort((a, b) => a.winRate - b.winRate || a.pnl - b.pnl)[0]
      : null;

  const badDateHotspots: DayOfMonthHotspot[] = rawDom
    .map((d) => {
      const total = d.wins + d.losses;
      const pnl = Math.round(d.pnl * 100) / 100;
      const { status } = classifyBucket(d.wins, total, pnl, d.s4Losses, 10);
      return {
        day: d.day,
        total,
        wins: d.wins,
        winRate: total > 0 ? Math.round((d.wins / total) * 100) : 0,
        pnl,
        status,
      };
    })
    .filter((d) => d.total >= 5 && (d.status === 'AVOID' || d.winRate < 48 || d.pnl < 0))
    .sort((a, b) => a.winRate - b.winRate || a.pnl - b.pnl)
    .slice(0, 5);

  // Chronological Daily Timeline (oldest -> newest first for wave detection)
  const dailyAsc: CalendarDayBucket[] = Array.from(byDayMap.values())
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey))
    .map((d) => {
      const total = d.wins + d.losses;
      const pnl = Math.round(d.pnl * 100) / 100;
      const winRate = total > 0 ? Math.round((d.wins / total) * 100) : 0;
      const { status } = classifyBucket(d.wins, total, pnl, d.s4Losses, 10);
      const isBadDay =
        total >= 5 && (status === 'AVOID' || winRate < 47 || (pnl < 0 && winRate < 50));
      const isGoodDay = total >= 5 && !isBadDay && (winRate >= 52 || pnl > 0);
      return {
        ...d,
        total,
        winRate,
        pnl,
        isBadDay,
        isGoodDay,
        status,
      };
    });

  // Detect Bad Market Start-Date Waves across chronological active days
  const badWavesAsc: BadMarketWave[] = [];
  let activeWave: BadMarketWave | null = null;
  for (let i = 0; i < dailyAsc.length; i++) {
    const day = dailyAsc[i];
    if (day.isBadDay) {
      if (!activeWave) {
        activeWave = {
          startDateKey: day.dateKey,
          startShortDate: day.shortDate,
          endDateKey: day.dateKey,
          endShortDate: day.shortDate,
          daysCount: 1,
          totalRounds: day.total,
          wins: day.wins,
          losses: day.losses,
          winRate: day.winRate,
          s4Losses: day.s4Losses,
          pnl: day.pnl,
          isOngoing: false,
        };
      } else {
        activeWave.endDateKey = day.dateKey;
        activeWave.endShortDate = day.shortDate;
        activeWave.daysCount += 1;
        activeWave.totalRounds += day.total;
        activeWave.wins += day.wins;
        activeWave.losses += day.losses;
        activeWave.winRate = Math.round((activeWave.wins / activeWave.totalRounds) * 100);
        activeWave.s4Losses += day.s4Losses;
        activeWave.pnl = Math.round((activeWave.pnl + day.pnl) * 100) / 100;
      }
    } else if (activeWave) {
      badWavesAsc.push(activeWave);
      activeWave = null;
    }
  }
  if (activeWave) {
    activeWave.isOngoing = true;
    badWavesAsc.push(activeWave);
  }

  const badWaves = [...badWavesAsc].reverse();
  const ongoingBadWave = badWaves.find((w) => w.isOngoing) ?? null;
  const latestBadStartDate = badWaves[0] ?? null;

  // Good streak count from most recent active day backwards
  let goodStreakDays = 0;
  let goodStreakSince: string | null = null;
  for (let i = dailyAsc.length - 1; i >= 0; i--) {
    if (dailyAsc[i].isGoodDay) {
      goodStreakDays += 1;
      goodStreakSince = dailyAsc[i].shortDate;
    } else if (dailyAsc[i].total >= 5) {
      break;
    }
  }

  // 30-Minute Precision Peak & Danger Sub-Slots
  const currentHalfSlotIdx = nowBd.hour * 2 + (nowBd.minute >= 30 ? 1 : 0);
  const allHalfHours: HalfHourMarketSlot[] = rawHalfHours.map((b) => {
    const total = b.wins + b.losses;
    const pnl = Math.round(b.pnl * 100) / 100;
    const { status, lo } = classifyBucket(b.wins, total, pnl, b.s4Losses, 10);
    const startMin = b.half === 0 ? 0 : 30;
    const endHour = b.half === 0 ? b.hour : (b.hour + 1) % 24;
    const endMin = b.half === 0 ? 30 : 0;
    return {
      slotIndex: b.slotIndex,
      hour: b.hour,
      half: b.half,
      rangeLabel: `${formatTime12h(b.hour, startMin)} – ${formatTime12h(endHour, endMin)}`,
      wins: b.wins,
      losses: b.losses,
      total,
      s4Losses: b.s4Losses,
      winRate: total > 0 ? Math.round((b.wins / total) * 100) : 0,
      wilsonLo: Math.round(lo * 100),
      pnl,
      status,
      isCurrentSlot: b.slotIndex === currentHalfSlotIdx,
    };
  });

  const hhPool = allHalfHours.filter((s) => s.total >= 8);
  const hhFallback = hhPool.length >= 2 ? hhPool : allHalfHours.filter((s) => s.total >= 4);
  const peakHalfHours = [...hhFallback]
    .filter((s) => s.status === 'GOLDEN' || s.status === 'GOOD' || (s.winRate >= 55 && s.pnl >= 0))
    .sort((a, b) => b.wilsonLo - a.wilsonLo || b.winRate - a.winRate || a.s4Losses - b.s4Losses || b.pnl - a.pnl)
    .slice(0, 4);
  const avoidHalfHours = [...hhFallback]
    .filter((s) => s.status === 'AVOID' || (s.winRate <= 45 && s.pnl < 0))
    .sort((a, b) => a.winRate - b.winRate || b.s4Losses - a.s4Losses || a.pnl - b.pnl)
    .slice(0, 4);

  // 15-Minute Precision Peak & Danger Sub-Slots (96 BD quarter-hour buckets)
  const currentQuarterSlotIdx = nowBd.hour * 4 + Math.floor(nowBd.minute / 15);
  const allQuarterHours: QuarterHourMarketSlot[] = rawQuarterHours.map((b) => {
    const total = b.wins + b.losses;
    const pnl = Math.round(b.pnl * 100) / 100;
    const { status, lo } = classifyBucket(b.wins, total, pnl, b.s4Losses, 8);
    const startMin = b.quarter * 15;
    const endTotalMin = b.hour * 60 + startMin + 15;
    const endHour = Math.floor(endTotalMin / 60) % 24;
    const endMin = endTotalMin % 60;
    return {
      slotIndex: b.slotIndex,
      hour: b.hour,
      quarter: b.quarter,
      rangeLabel: `${formatTime12h(b.hour, startMin)} – ${formatTime12h(endHour, endMin)}`,
      durationMinutes: 15,
      wins: b.wins,
      losses: b.losses,
      total,
      s4Losses: b.s4Losses,
      winRate: total > 0 ? Math.round((b.wins / total) * 100) : 0,
      wilsonLo: Math.round(lo * 100),
      pnl,
      status,
      isCurrentSlot: b.slotIndex === currentQuarterSlotIdx,
    };
  });

  const qhPool = allQuarterHours.filter((s) => s.total >= 6);
  const qhFallback = qhPool.length >= 2 ? qhPool : allQuarterHours.filter((s) => s.total >= 4);
  const peakQuarterHours = [...qhFallback]
    .filter((s) => s.status === 'GOLDEN' || s.status === 'GOOD' || (s.winRate >= 58 && s.pnl >= 0))
    .sort((a, b) => b.wilsonLo - a.wilsonLo || b.winRate - a.winRate || a.s4Losses - b.s4Losses || b.pnl - a.pnl)
    .slice(0, 4);
  const avoidQuarterHours = [...qhFallback]
    .filter((s) => s.status === 'AVOID' || (s.winRate <= 44 && s.pnl < 0) || s.s4Losses >= 2)
    .sort((a, b) => a.winRate - b.winRate || b.s4Losses - a.s4Losses || a.pnl - b.pnl)
    .slice(0, 4);

  // Minute-Level Intraday Bad Market Episode Detector (exact start -> recovery duration in minutes)
  // Detects real bad market spells from consecutive evaluated rounds:
  // - Opens an episode when 3+ consecutive losses occur, an S4 bust hits, or a rolling 6-round window drops <= 2/6 wins
  // - Closes once 2 consecutive wins land, rolling 5-round recovery reaches >= 3/5 wins, or session gap > 35 minutes
  const badEpisodesAsc: BadMarketMinuteEpisode[] = [];
  const MAX_SESSION_GAP_MS = 35 * 60 * 1000;
  let openEp: {
    startMs: number;
    endMs: number;
    dateShort: string;
    startHour: number;
    startMin: number;
    endHour: number;
    endMin: number;
    rounds: number;
    wins: number;
    losses: number;
    s4Losses: number;
    pnl: number;
  } | null = null;
  let consecLossRun = 0;
  let consecWinRun = 0;
  const rolling6: boolean[] = [];

  const closeOpenEpisode = (isOngoing: boolean) => {
    if (!openEp) return;
    const rawMins = Math.round((openEp.endMs - openEp.startMs) / 60000);
    // Floor at max(1, rounds * 0.5) when period timestamps are tight on 30S draws
    const durationMinutes = Math.max(1, rawMins, Math.round(openEp.rounds * 0.5));
    const winRate = openEp.rounds > 0 ? Math.round((openEp.wins / openEp.rounds) * 100) : 0;
    badEpisodesAsc.push({
      startMs: openEp.startMs,
      endMs: openEp.endMs,
      dateShort: openEp.dateShort,
      startLabel: formatTime12h(openEp.startHour, openEp.startMin),
      endLabel: formatTime12h(openEp.endHour, openEp.endMin),
      durationMinutes,
      rounds: openEp.rounds,
      wins: openEp.wins,
      losses: openEp.losses,
      winRate,
      s4Losses: openEp.s4Losses,
      pnl: Math.round(openEp.pnl * 100) / 100,
      isOngoing,
    });
    openEp = null;
  };

  for (let i = 0; i < evaluated.length; i++) {
    const item = evaluated[i];
    const prev = i > 0 ? evaluated[i - 1] : null;
    const gapMs = prev ? item.bd.ms - prev.bd.ms : 0;

    if (prev && gapMs > MAX_SESSION_GAP_MS) {
      closeOpenEpisode(false);
      consecLossRun = 0;
      consecWinRun = 0;
      rolling6.length = 0;
    }

    if (item.isWin) {
      consecWinRun += 1;
      consecLossRun = 0;
    } else {
      consecLossRun += 1;
      consecWinRun = 0;
    }
    rolling6.push(item.isWin);
    if (rolling6.length > 6) rolling6.shift();

    const roll6Wins = rolling6.filter(Boolean).length;
    const badTrigger =
      consecLossRun >= 3 ||
      item.isS4Loss ||
      (rolling6.length === 6 && roll6Wins <= 1);
    const pnlVal = Number.isFinite(item.rec.pnlDelta) ? item.rec.pnlDelta : 0;

    if (!openEp && badTrigger) {
      // Back-attribute episode start to the first loss of this cluster (up to 3 rounds earlier inside same session)
      let startIdx = i;
      const lookback = Math.min(3, i);
      for (let k = 1; k <= lookback; k++) {
        const cand = evaluated[i - k];
        if (item.bd.ms - cand.bd.ms > MAX_SESSION_GAP_MS) break;
        if (!cand.isWin) startIdx = i - k;
        else break;
      }
      const startItem = evaluated[startIdx];
      let initWins = 0;
      let initLosses = 0;
      let initS4 = 0;
      let initPnl = 0;
      for (let j = startIdx; j <= i; j++) {
        const x = evaluated[j];
        if (x.isWin) initWins += 1;
        else initLosses += 1;
        if (x.isS4Loss) initS4 += 1;
        initPnl += Number.isFinite(x.rec.pnlDelta) ? x.rec.pnlDelta : 0;
      }
      openEp = {
        startMs: startItem.bd.ms,
        endMs: item.bd.ms,
        dateShort: startItem.bd.shortDate,
        startHour: startItem.bd.hour,
        startMin: startItem.bd.minute,
        endHour: item.bd.hour,
        endMin: item.bd.minute,
        rounds: i - startIdx + 1,
        wins: initWins,
        losses: initLosses,
        s4Losses: initS4,
        pnl: initPnl,
      };
    } else if (openEp) {
      openEp.endMs = item.bd.ms;
      openEp.endHour = item.bd.hour;
      openEp.endMin = item.bd.minute;
      openEp.rounds += 1;
      if (item.isWin) openEp.wins += 1;
      else openEp.losses += 1;
      if (item.isS4Loss) openEp.s4Losses += 1;
      openEp.pnl += pnlVal;

      const recovered = consecWinRun >= 2 || (rolling6.length >= 5 && rolling6.slice(-5).filter(Boolean).length >= 4);
      if (recovered) {
        closeOpenEpisode(false);
      }
    }
  }

  if (openEp) {
    const isFreshLive = nowMs - openEp.endMs <= 20 * 60 * 1000;
    closeOpenEpisode(isFreshLive);
  }

  const recentEpisodes = [...badEpisodesAsc].reverse().slice(0, 6);
  const liveEpisode = recentEpisodes.find((e) => e.isOngoing) ?? null;
  const durations = badEpisodesAsc.map((e) => e.durationMinutes);
  const episodeCount = durations.length;
  const avgDurationMinutes =
    episodeCount > 0 ? Math.round(durations.reduce((a, b) => a + b, 0) / episodeCount) : 0;
  const minDurationMinutes = episodeCount > 0 ? Math.min(...durations) : 0;
  const maxDurationMinutes = episodeCount > 0 ? Math.max(...durations) : 0;
  const typicalRangeBn =
    episodeCount > 0
      ? minDurationMinutes === maxDurationMinutes
        ? `প্রায় ${avgDurationMinutes} মিনিট`
        : `${minDurationMinutes} – ${maxDurationMinutes} মিনিট (গড়ে ${avgDurationMinutes} মি.)`
      : 'ডেটা জমছে (কোনো বড় খারাপ ওয়েভ নেই)';

  const liveElapsedMinutes = liveEpisode
    ? Math.max(liveEpisode.durationMinutes, Math.round((nowMs - liveEpisode.startMs) / 60000))
    : 0;
  const estimatedRemainingMinutes =
    liveEpisode && avgDurationMinutes > 0
      ? Math.max(1, avgDurationMinutes - liveElapsedMinutes)
      : null;

  const badMarketMinutes: BadMarketDurationSummary = {
    episodeCount,
    avgDurationMinutes,
    minDurationMinutes,
    maxDurationMinutes,
    typicalRangeBn,
    liveEpisode,
    liveElapsedMinutes,
    estimatedRemainingMinutes,
    recentEpisodes,
  };

  // 4-Block All-Day Session Summary (BD Time: Morning / Afternoon / Evening / Late Night)
  const sessionDefs: {
    id: DaySessionBucket['id'];
    titleBn: string;
    titleEn: string;
    rangeLabel: string;
    hours: number[];
  }[] = [
    {
      id: 'MORNING',
      titleBn: 'সকাল (Morning)',
      titleEn: 'Morning',
      rangeLabel: '6:00 AM – 12:00 PM',
      hours: [6, 7, 8, 9, 10, 11],
    },
    {
      id: 'AFTERNOON',
      titleBn: 'দুপুর / বিকেল (Afternoon)',
      titleEn: 'Afternoon',
      rangeLabel: '12:00 PM – 6:00 PM',
      hours: [12, 13, 14, 15, 16, 17],
    },
    {
      id: 'EVENING',
      titleBn: 'সন্ধ্যা / রাত (Evening)',
      titleEn: 'Evening',
      rangeLabel: '6:00 PM – 12:00 AM',
      hours: [18, 19, 20, 21, 22, 23],
    },
    {
      id: 'NIGHT',
      titleBn: 'গভীর রাত (Late Night)',
      titleEn: 'Late Night',
      rangeLabel: '12:00 AM – 6:00 AM',
      hours: [0, 1, 2, 3, 4, 5],
    },
  ];

  const daySessions: DaySessionBucket[] = sessionDefs.map((def) => {
    let wins = 0;
    let losses = 0;
    let s4Losses = 0;
    let pnl = 0;
    for (const hr of def.hours) {
      const b = rawHours[hr];
      wins += b.wins;
      losses += b.losses;
      s4Losses += b.s4Losses;
      pnl += b.pnl;
    }
    const total = wins + losses;
    const roundedPnl = Math.round(pnl * 100) / 100;
    const { status } = classifyBucket(wins, total, roundedPnl, s4Losses, 15);
    return {
      id: def.id,
      titleBn: def.titleBn,
      titleEn: def.titleEn,
      rangeLabel: def.rangeLabel,
      hours: def.hours,
      wins,
      losses,
      total,
      s4Losses,
      winRate: total > 0 ? Math.round((wins / total) * 100) : 0,
      pnl: roundedPnl,
      status,
      isCurrentSession: def.hours.includes(nowBd.hour),
    };
  });

  const populatedSessions = daySessions.filter((s) => s.total >= 5);
  const bestSession =
    populatedSessions.length > 0
      ? [...populatedSessions].sort(
          (a, b) => b.winRate - a.winRate || a.s4Losses - b.s4Losses || b.pnl - a.pnl
        )[0]
      : null;

  // Build Merged Consecutive Best Play Windows ("এই সময় গেম প্লে করো") & Avoid Windows ("এই সময় খেলবে না")
  const buildMergedWindows = (
    predicate: (h: HourMarketBucket) => boolean,
    mode: 'PLAY' | 'AVOID'
  ): PlayWindowRecommendation[] => {
    const groups: HourMarketBucket[][] = [];
    for (let hr = 0; hr < 24; hr++) {
      const b = hourly[hr];
      if (predicate(b)) {
        const last = groups[groups.length - 1];
        if (last && last[last.length - 1].hour === hr - 1) {
          last.push(b);
        } else {
          groups.push([b]);
        }
      }
    }
    // Wrap-around merge if 11 PM (23) and 12 AM (0) are both in the same window
    if (
      groups.length >= 2 &&
      groups[0][0].hour === 0 &&
      groups[groups.length - 1][groups[groups.length - 1].length - 1].hour === 23
    ) {
      const tail = groups.pop()!;
      groups[0] = [...tail, ...groups[0]];
    }

    const nowTotalMin = nowBd.hour * 60 + nowBd.minute;
    return groups
      .map((grp) => {
        const startHour = grp[0].hour;
        const endHour = (grp[grp.length - 1].hour + 1) % 24;
        let wins = 0;
        let losses = 0;
        let s4Losses = 0;
        let pnl = 0;
        let isActiveNow = false;
        for (const item of grp) {
          wins += item.wins;
          losses += item.losses;
          s4Losses += item.s4Losses;
          pnl += item.pnl;
          if (item.isCurrentHour) isActiveNow = true;
        }
        const total = wins + losses;
        const winRate = total > 0 ? Math.round((wins / total) * 100) : 0;
        const { lo } = wilsonBounds90(wins, total);
        const startMin = startHour * 60;
        const minutesUntilStart = isActiveNow
          ? 0
          : (startMin - nowTotalMin + 1440) % 1440;
        const grade: PlayWindowRecommendation['grade'] =
          mode === 'AVOID'
            ? 'AVOID'
            : grp.some((g) => g.status === 'GOLDEN') || (winRate >= 58 && pnl >= 0)
              ? 'GOLDEN'
              : 'GOOD';
        return {
          startHour,
          endHour,
          rangeLabel: `${formatTime12h(startHour, 0)} – ${formatTime12h(endHour, 0)} BD`,
          hoursCount: grp.length,
          wins,
          losses,
          total,
          s4Losses,
          winRate,
          wilsonLo: Math.round(lo * 100),
          pnl: Math.round(pnl * 100) / 100,
          grade,
          isActiveNow,
          minutesUntilStart,
          countdownLabel: formatCountdownMinutes(minutesUntilStart),
        };
      })
      .sort((a, b) =>
        mode === 'PLAY'
          ? b.wilsonLo - a.wilsonLo || b.winRate - a.winRate || a.s4Losses - b.s4Losses || b.pnl - a.pnl
          : a.winRate - b.winRate || b.s4Losses - a.s4Losses || a.pnl - b.pnl
      )
      .slice(0, 4);
  };

  const hasStrictGoodHours = hourly.some((h) => h.status === 'GOLDEN' || h.status === 'GOOD');
  const bestPlayWindows = buildMergedWindows(
    (h) =>
      hasStrictGoodHours
        ? h.status === 'GOLDEN' || h.status === 'GOOD'
        : h.total >= 6 && h.winRate >= 54 && h.pnl >= 0,
    'PLAY'
  );

  const hasStrictAvoidHours = hourly.some((h) => h.status === 'AVOID');
  const avoidPlayWindows = buildMergedWindows(
    (h) =>
      hasStrictAvoidHours
        ? h.status === 'AVOID'
        : h.total >= 6 && (h.winRate <= 46 || h.s4Losses >= 2) && h.pnl < 0,
    'AVOID'
  );

  // Current Moment Live Verdict (Current BD Hour + Recent 20 rounds + Today's Hour)
  const currentHourBucket = hourly[nowBd.hour];
  const recent20 = evaluated.slice(-20);
  const recent20Wins = recent20.filter((x) => x.isWin).length;
  const recent20WinRate = recent20.length > 0 ? Math.round((recent20Wins / recent20.length) * 100) : 0;
  const todayHourWinRate =
    todayHourTotal > 0 ? Math.round((todayHourWins / todayHourTotal) * 100) : 0;

  // Find next upcoming GOOD/GOLDEN hour (1..23 hours ahead), with graceful >=6-round strong fallback
  let nextGoodHour: HourMarketBucket | null = null;
  let nextGoodOffsetHours = 0;
  for (let offset = 1; offset <= 23; offset++) {
    const candidate = hourly[(nowBd.hour + offset) % 24];
    const isStrong =
      candidate.status === 'GOLDEN' ||
      candidate.status === 'GOOD' ||
      (!hasStrictGoodHours && candidate.total >= 6 && candidate.winRate >= 55 && candidate.pnl >= 0);
    if (isStrong) {
      nextGoodHour = candidate;
      nextGoodOffsetHours = offset;
      break;
    }
  }
  if (!nextGoodHour && bestHours.length > 0) {
    nextGoodHour = bestHours[0];
    nextGoodOffsetHours = (nextGoodHour.hour - nowBd.hour + 24) % 24 || 24;
  }

  let nextGoodCountdown: string | null = null;
  if (nextGoodHour) {
    const minsLeft = Math.max(1, nextGoodOffsetHours * 60 - nowBd.minute);
    nextGoodCountdown = formatCountdownMinutes(minsLeft);
  }

  let action: 'PLAY' | 'CAREFUL' | 'AVOID' = 'CAREFUL';
  let headline = 'MIXED / COLLECTING — PLAY LIGHT';
  let headlineBn = 'মিশ্র মার্কেট — হালকা বেটে খেলো';
  let detail = '';

  const liveDropBad = recent20.length >= 10 && recent20WinRate <= 42;
  const todayHourBad = todayHourTotal >= 8 && todayHourWinRate <= 42;
  const histHourAvoid = currentHourBucket.status === 'AVOID';
  const histHourGood =
    currentHourBucket.status === 'GOLDEN' || currentHourBucket.status === 'GOOD';

  if (histHourAvoid || liveDropBad || todayHourBad) {
    action = 'AVOID';
    headline = 'BAD TIME RIGHT NOW — AVOID PLAYING';
    headlineBn = 'এখন খারাপ মার্কেট — একদম খেলবে না';
    const parts: string[] = [];
    if (histHourAvoid) {
      parts.push(`${currentHourBucket.label12h} BD historically weak (${currentHourBucket.winRate}% across ${currentHourBucket.total}r)`);
    }
    if (todayHourBad) {
      parts.push(`This hour today ${todayHourWinRate}% (${todayHourTotal}r)`);
    }
    if (liveDropBad) {
      parts.push(`Last ${recent20.length}r dropped to ${recent20WinRate}%`);
    }
    detail = parts.join(' · ');
  } else if (histHourGood && (recent20.length < 10 || recent20WinRate >= 48)) {
    action = 'PLAY';
    headline =
      currentHourBucket.status === 'GOLDEN'
        ? 'GOLDEN HOUR — BEST TIME TO PLAY'
        : 'GOOD TIME — SAFE TO PLAY';
    headlineBn =
      currentHourBucket.status === 'GOLDEN'
        ? 'গোল্ডেন আওয়ার — এখনই গেম প্লে করো!'
        : 'ভালো মার্কেট — এখন গেম প্লে করো';
    detail = `${currentHourBucket.label12h} BD averages ${currentHourBucket.winRate}% (${currentHourBucket.total}r) · Recent ${recent20.length}r at ${recent20WinRate}%`;
  } else if (recent20.length >= 10 && recent20WinRate >= 58) {
    action = 'PLAY';
    headline = 'HOT LIVE MOMENTUM — GOOD TO PLAY';
    headlineBn = 'লাইভ মার্কেট ভালো — এখন গেম প্লে করো';
    detail = `Last ${recent20.length}r running at ${recent20WinRate}% WR (${currentHourBucket.label12h} BD has ${currentHourBucket.total}r saved)`;
  } else {
    action = 'CAREFUL';
    headline =
      currentHourBucket.status === 'COLLECTING' || currentHourBucket.status === 'NO_DATA'
        ? `COLLECTING ${currentHourBucket.label12h} DATA (${currentHourBucket.total}/15r)`
        : 'NEUTRAL HOUR — PLAY CAREFULLY';
    headlineBn =
      currentHourBucket.status === 'COLLECTING' || currentHourBucket.status === 'NO_DATA'
        ? `${currentHourBucket.label12h} ডেটা জমছে — সাবধানে খেলো`
        : 'নিউট্রাল সময় — হালকা খেলো বা সেরা সময়ের অপেক্ষা করো';
    detail =
      evaluated.length > 0
        ? `Recent ${recent20.length}r at ${recent20WinRate}% · Keep bets light until Golden Hour`
        : 'Sync Cloud or complete a few rounds to unlock hour & day ratings';
  }

  // Compute transparent 0-100 Enter-Now Play Score from historical hour + live recent 20 + current 6h session
  const curSession = daySessions.find((s) => s.isCurrentSession);
  const hourComponent =
    currentHourBucket.total >= 8
      ? Math.max(15, Math.min(95, (currentHourBucket.winRate - 30) * 2.2))
      : 50;
  const recentComponent =
    recent20.length >= 6 ? Math.max(10, Math.min(95, (recent20WinRate - 30) * 2.2)) : 50;
  const sessionComponent =
    curSession && curSession.total >= 12
      ? Math.max(15, Math.min(95, (curSession.winRate - 30) * 2.2))
      : 50;
  const s4Penalty =
    currentHourBucket.total >= 10 && currentHourBucket.s4Losses / currentHourBucket.total >= 0.12
      ? 14
      : 0;
  const rawPlayScore = Math.round(
    0.45 * hourComponent + 0.35 * recentComponent + 0.2 * sessionComponent - s4Penalty
  );
  const playScore =
    action === 'AVOID'
      ? Math.max(8, Math.min(44, rawPlayScore))
      : action === 'PLAY'
        ? Math.max(66, Math.min(96, rawPlayScore))
        : Math.max(42, Math.min(68, rawPlayScore));

  return {
    nowBd,
    totalEvaluated: evaluated.length,
    activeDaysCount: dailyAsc.length,
    currentVerdict: {
      action,
      playScore,
      headline,
      headlineBn,
      detail,
      currentHourBucket,
      todayHourRounds: todayHourTotal,
      todayHourWinRate,
      recent20WinRate,
      recent20Count: recent20.length,
      nextGoodHour,
      nextGoodCountdown,
    },
    hourly,
    bestHours,
    avoidHours,
    bestPlayWindows,
    avoidPlayWindows,
    peakHalfHours,
    avoidHalfHours,
    peakQuarterHours,
    avoidQuarterHours,
    badMarketMinutes,
    daySessions,
    bestSession,
    weekdays,
    bestDay,
    worstDay,
    monthCycles,
    worstCycle,
    badDateHotspots,
    dailyTimeline: [...dailyAsc].reverse(),
    badWaves,
    ongoingBadWave,
    latestBadStartDate,
    goodStreakDays,
    goodStreakSince,
  };
}
