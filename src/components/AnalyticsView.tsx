import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Clock,
  Cloud,
  Layers,
  Palette,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  LabelList,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { LotteryDrawItem, PredictionRecord, Timeframe } from '../types/signal';
import { formatBdt } from '../lib/predictionEngine';
import { fetchAllPermanentHistoryForExport } from '../lib/historyCloudStore';
import { PatternRoadmap } from './PatternRoadmap';

interface AnalyticsViewProps {
  activeTimeframe: Timeframe;
  localRecords: PredictionRecord[];
  recentDraws: LotteryDrawItem[];
  cloudUid: string | null;
  cloudConnected: boolean;
  onConnectCloud: () => void;
}

type ScopeFilter = 'ALL' | '30S' | '1M';

interface TimeframeSummary {
  evaluated: number;
  wins: number;
  losses: number;
  jackpots: number;
  skipped: number;
  winRate: number;
  jackpotRateOfWins: number;
  colorHits: number;
  colorTotal: number;
  colorRate: number;
  netPnL: number;
}

function summarizeDataset(rows: PredictionRecord[]): TimeframeSummary {
  let evaluated = 0;
  let wins = 0;
  let losses = 0;
  let jackpots = 0;
  let skipped = 0;
  let colorHits = 0;
  let colorTotal = 0;
  let netPnL = 0;

  for (const r of rows) {
    if (r.status === 'WAIT') continue;
    if (r.status === 'SKIP' || r.isSkipped) {
      skipped += 1;
      continue;
    }
    evaluated += 1;
    netPnL += r.pnlDelta;
    if (r.status === 'WIN' || r.status === 'WIN_JACK') wins += 1;
    else if (r.status === 'LOSS' || r.status === 'LOSS_JACK') losses += 1;
    if (r.isJackpot || r.status === 'WIN_JACK' || r.status === 'LOSS_JACK') jackpots += 1;

    if (r.drawNum !== null) {
      const actualIsGreen = r.drawNum % 2 === 1;
      const predIsGreen = r.color === 'GREEN' || r.color === 'VIOLET+GREEN';
      colorTotal += 1;
      if (actualIsGreen === predIsGreen) colorHits += 1;
    }
  }

  return {
    evaluated,
    wins,
    losses,
    jackpots,
    skipped,
    winRate: evaluated > 0 ? Math.round((wins / evaluated) * 100) : 0,
    jackpotRateOfWins: wins > 0 ? Math.round((jackpots / wins) * 100) : 0,
    colorHits,
    colorTotal,
    colorRate: colorTotal > 0 ? Math.round((colorHits / colorTotal) * 100) : 0,
    netPnL: Math.round(netPnL * 100) / 100,
  };
}

function formatHourRange(hour: number): string {
  const pad = (h: number) => String(h).padStart(2, '0');
  const next = (hour + 1) % 24;
  return `${pad(hour)}:00–${pad(next)}:00`;
}

interface PnlChartPoint {
  index: number;
  periodLabel: string;
  cumulativePnL: number;
  rollingWinRate: number;
  rollingWindowSize: number;
  delta: number;
  stepLabel: string;
  outcomeLabel: string;
  isWin: boolean;
  isJackpot: boolean;
}

interface PnlTooltipProps {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: PnlChartPoint }>;
}

function PnlChartTooltip({ active, payload }: PnlTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  const outcomeTone = point.isJackpot
    ? 'text-amber-600 dark:text-amber-400'
    : point.isWin
      ? 'text-emerald-600 dark:text-emerald-400'
      : 'text-rose-600 dark:text-rose-400';

  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-[#0B0F19]/95 px-3 py-2 shadow-md font-mono text-xs tabular-nums space-y-1">
      <div className="flex items-center justify-between gap-4">
        <span className="font-bold text-slate-900 dark:text-white">{point.periodLabel}</span>
        <span className={`font-semibold ${outcomeTone}`}>
          {point.outcomeLabel} · {point.stepLabel}
        </span>
      </div>
      <div className="flex items-center justify-between gap-4 text-[11px]">
        <span className="text-slate-500 dark:text-slate-400">Round</span>
        <span
          className={
            point.delta >= 0
              ? 'font-semibold text-emerald-700 dark:text-emerald-400'
              : 'font-semibold text-rose-700 dark:text-rose-400'
          }
        >
          {point.delta >= 0 ? '+' : ''}
          {formatBdt(point.delta)}৳
        </span>
      </div>
      <div className="flex items-center justify-between gap-4 text-[11px] pt-0.5 border-t border-slate-200/80 dark:border-slate-800">
        <span className="text-slate-500 dark:text-slate-400">Cumulative P&amp;L</span>
        <span
          className={
            point.cumulativePnL >= 0
              ? 'font-bold text-emerald-700 dark:text-emerald-400'
              : 'font-bold text-rose-700 dark:text-rose-400'
          }
        >
          {point.cumulativePnL >= 0 ? '+' : ''}
          {formatBdt(point.cumulativePnL)}৳
        </span>
      </div>
      <div className="flex items-center justify-between gap-4 text-[11px]">
        <span className="text-slate-500 dark:text-slate-400">
          Rolling WR ({point.rollingWindowSize}r)
        </span>
        <span className="font-bold text-amber-600 dark:text-amber-400">
          {point.rollingWinRate}%
        </span>
      </div>
    </div>
  );
}

interface ColorDistributionItem {
  key: 'RED' | 'GREEN' | 'VIOLET';
  label: string;
  fill: string;
  dotClass: string;
  textClass: string;
  wins: number;
  losses: number;
  total: number;
  sharePct: number;
  winRate: number;
  winRateLabel: string;
  colorHits: number;
  colorTotal: number;
  colorMatchRate: number;
  jackpots: number;
  pnl: number;
}

interface ColorBarTooltipProps {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: ColorDistributionItem }>;
}

function ColorBarTooltip({ active, payload }: ColorBarTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0]?.payload;
  if (!item) return null;

  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-[#0B0F19]/95 px-3 py-2 shadow-md font-mono text-xs tabular-nums space-y-1">
      <div className="flex items-center justify-between gap-4">
        <span className="inline-flex items-center gap-1.5 font-bold text-slate-900 dark:text-white">
          <span className={`inline-block h-2 w-2 rounded-full ${item.dotClass}`} aria-hidden="true" />
          <span>{item.label} Signals</span>
        </span>
        <span className={`font-bold ${item.textClass}`}>
          {item.total > 0 ? `${item.winRate}%` : '--'}
        </span>
      </div>
      <div className="flex items-center justify-between gap-4 text-[11px]">
        <span className="text-slate-500 dark:text-slate-400">Record</span>
        <span className="text-slate-800 dark:text-slate-200">
          {item.wins}W / {item.losses}L ({item.total}r)
        </span>
      </div>
      <div className="flex items-center justify-between gap-4 text-[11px]">
        <span className="text-slate-500 dark:text-slate-400">Color Match</span>
        <span className="text-slate-800 dark:text-slate-200">
          {item.colorTotal > 0 ? `${item.colorMatchRate}% (${item.colorHits}/${item.colorTotal})` : '--'}
        </span>
      </div>
      <div className="flex items-center justify-between gap-4 text-[11px]">
        <span className="text-slate-500 dark:text-slate-400">Jackpots</span>
        <span className="text-amber-600 dark:text-amber-400 font-semibold">{item.jackpots} JP</span>
      </div>
      <div className="flex items-center justify-between gap-4 text-[11px] pt-0.5 border-t border-slate-200/80 dark:border-slate-800">
        <span className="text-slate-500 dark:text-slate-400">Net P&amp;L</span>
        <span
          className={
            item.pnl >= 0
              ? 'font-bold text-emerald-700 dark:text-emerald-400'
              : 'font-bold text-rose-700 dark:text-rose-400'
          }
        >
          {item.pnl >= 0 ? '+' : ''}
          {formatBdt(item.pnl)}৳
        </span>
      </div>
    </div>
  );
}

export function AnalyticsView({
  activeTimeframe,
  localRecords,
  recentDraws,
  cloudUid,
  cloudConnected,
  onConnectCloud,
}: AnalyticsViewProps) {
  const chartGradId = useId().replace(/:/g, '');
  const [scope, setScope] = useState<ScopeFilter>('ALL');
  const [loading, setLoading] = useState(false);
  const [loadedFromCloud, setLoadedFromCloud] = useState(false);
  const [records30s, setRecords30s] = useState<PredictionRecord[]>([]);
  const [records1m, setRecords1m] = useState<PredictionRecord[]>([]);

  const loadCloudDatasets = useCallback(async () => {
    if (!cloudConnected || !cloudUid) {
      setLoadedFromCloud(false);
      return;
    }
    setLoading(true);
    try {
      const [all30s, all1m] = await Promise.all([
        fetchAllPermanentHistoryForExport(cloudUid, '30S'),
        fetchAllPermanentHistoryForExport(cloudUid, '1M'),
      ]);
      setRecords30s(all30s);
      setRecords1m(all1m);
      setLoadedFromCloud(true);
    } catch {
      setLoadedFromCloud(false);
    } finally {
      setLoading(false);
    }
  }, [cloudConnected, cloudUid]);

  useEffect(() => {
    void loadCloudDatasets();
  }, [loadCloudDatasets]);

  const effective30s = useMemo(() => {
    if (loadedFromCloud) return records30s;
    return activeTimeframe === '30S' ? localRecords : [];
  }, [activeTimeframe, loadedFromCloud, localRecords, records30s]);

  const effective1m = useMemo(() => {
    if (loadedFromCloud) return records1m;
    return activeTimeframe === '1M' ? localRecords : [];
  }, [activeTimeframe, loadedFromCloud, localRecords, records1m]);

  const scopedRows = useMemo(() => {
    if (scope === '30S') return effective30s;
    if (scope === '1M') return effective1m;
    return [...effective30s, ...effective1m];
  }, [effective1m, effective30s, scope]);

  const overall = useMemo(() => summarizeDataset(scopedRows), [scopedRows]);
  const summary30s = useMemo(() => summarizeDataset(effective30s), [effective30s]);
  const summary1m = useMemo(() => summarizeDataset(effective1m), [effective1m]);

  // Last 50 Evaluated Periods: Cumulative P&L + 10-Period Rolling Win Rate
  const pnlChart = useMemo(() => {
    const evaluated = scopedRows.filter(
      (r) => r.status !== 'WAIT' && r.status !== 'SKIP' && !r.isSkipped
    );

    const sortedAsc = [...evaluated].sort((a, b) => {
      const timeDiff = (a.timestamp || 0) - (b.timestamp || 0);
      if (timeDiff !== 0) return timeDiff;
      return a.period.localeCompare(b.period);
    });

    const startIdx = Math.max(0, sortedAsc.length - 50);
    const recent50 = sortedAsc.slice(startIdx);
    const ROLLING_WINDOW = 10;

    let running = 0;
    let wins = 0;
    let losses = 0;
    let peak = Number.NEGATIVE_INFINITY;
    let low = Number.POSITIVE_INFINITY;

    const points: PnlChartPoint[] = recent50.map((r, idx) => {
      const delta = Number.isFinite(r.pnlDelta) ? Math.round(r.pnlDelta * 100) / 100 : 0;
      running = Math.round((running + delta) * 100) / 100;
      if (running > peak) peak = running;
      if (running < low) low = running;

      const isWin = r.status === 'WIN' || r.status === 'WIN_JACK';
      const isJackpot = Boolean(r.isJackpot || r.status === 'WIN_JACK' || r.status === 'LOSS_JACK');
      if (isWin) wins += 1;
      else losses += 1;

      const globalIdx = startIdx + idx;
      const winStart = Math.max(0, globalIdx - (ROLLING_WINDOW - 1));
      let windowWins = 0;
      const windowSize = globalIdx - winStart + 1;
      for (let j = winStart; j <= globalIdx; j++) {
        const st = sortedAsc[j].status;
        if (st === 'WIN' || st === 'WIN_JACK') windowWins += 1;
      }
      const rollingWinRate = Math.round((windowWins / windowSize) * 100);

      const outcomeLabel =
        r.status === 'WIN_JACK'
          ? 'Jackpot Win'
          : r.status === 'WIN'
            ? 'Win'
            : r.status === 'LOSS_JACK'
              ? 'Jackpot Hit'
              : 'Loss';

      return {
        index: idx + 1,
        periodLabel: r.shortP ? `#${r.shortP}` : `#${r.period.slice(-5)}`,
        cumulativePnL: running,
        rollingWinRate,
        rollingWindowSize: windowSize,
        delta,
        stepLabel: `S${Math.max(1, r.stepNum ?? 1)}`,
        outcomeLabel,
        isWin,
        isJackpot,
      };
    });

    const maxPnl = points.length > 0 ? peak : 0;
    const minPnl = points.length > 0 ? low : 0;
    let zeroOffset = 0.5;
    if (maxPnl <= 0) {
      zeroOffset = 0;
    } else if (minPnl >= 0) {
      zeroOffset = 1;
    } else {
      zeroOffset = maxPnl / (maxPnl - minPnl);
    }

    const latestRollingWR =
      points.length > 0 ? points[points.length - 1].rollingWinRate : 0;

    return {
      points,
      count: points.length,
      netPnL: running,
      peak: maxPnl,
      low: minPnl,
      zeroOffset,
      latestRollingWR,
      wins,
      losses,
    };
  }, [scopedRows]);

  // WinGo Color Distribution (Red, Green, Violet) Win Rate Breakdown
  const colorDistribution = useMemo(() => {
    const buckets: Record<
      'RED' | 'GREEN' | 'VIOLET',
      {
        key: 'RED' | 'GREEN' | 'VIOLET';
        label: string;
        fill: string;
        dotClass: string;
        textClass: string;
        wins: number;
        losses: number;
        colorHits: number;
        colorTotal: number;
        jackpots: number;
        pnl: number;
      }
    > = {
      RED: {
        key: 'RED',
        label: 'Red',
        fill: '#f43f5e',
        dotClass: 'bg-rose-500',
        textClass: 'text-rose-600 dark:text-rose-400',
        wins: 0,
        losses: 0,
        colorHits: 0,
        colorTotal: 0,
        jackpots: 0,
        pnl: 0,
      },
      GREEN: {
        key: 'GREEN',
        label: 'Green',
        fill: '#10b981',
        dotClass: 'bg-emerald-500',
        textClass: 'text-emerald-600 dark:text-emerald-400',
        wins: 0,
        losses: 0,
        colorHits: 0,
        colorTotal: 0,
        jackpots: 0,
        pnl: 0,
      },
      VIOLET: {
        key: 'VIOLET',
        label: 'Violet',
        fill: '#8b5cf6',
        dotClass: 'bg-violet-500',
        textClass: 'text-violet-600 dark:text-violet-400',
        wins: 0,
        losses: 0,
        colorHits: 0,
        colorTotal: 0,
        jackpots: 0,
        pnl: 0,
      },
    };

    let totalEvaluated = 0;

    for (const r of scopedRows) {
      if (r.status === 'WAIT' || r.status === 'SKIP' || r.isSkipped) continue;
      totalEvaluated += 1;

      const isVioletSignal =
        Boolean(r.violet) || r.color === 'VIOLET+GREEN' || r.color === 'VIOLET+RED';
      const bucketKey: 'RED' | 'GREEN' | 'VIOLET' = isVioletSignal
        ? 'VIOLET'
        : r.color === 'GREEN'
          ? 'GREEN'
          : 'RED';

      const b = buckets[bucketKey];
      if (r.status === 'WIN' || r.status === 'WIN_JACK') b.wins += 1;
      else if (r.status === 'LOSS' || r.status === 'LOSS_JACK') b.losses += 1;

      if (r.isJackpot || r.status === 'WIN_JACK' || r.status === 'LOSS_JACK') {
        b.jackpots += 1;
      }

      if (r.drawNum !== null) {
        b.colorTotal += 1;
        if (bucketKey === 'VIOLET') {
          if (r.drawNum === 0 || r.drawNum === 5) b.colorHits += 1;
        } else if (bucketKey === 'GREEN') {
          if (r.drawNum % 2 === 1) b.colorHits += 1;
        } else {
          if (r.drawNum % 2 === 0) b.colorHits += 1;
        }
      }

      b.pnl += Number.isFinite(r.pnlDelta) ? r.pnlDelta : 0;
    }

    const items: ColorDistributionItem[] = (['RED', 'GREEN', 'VIOLET'] as const).map((k) => {
      const b = buckets[k];
      const total = b.wins + b.losses;
      const winRate = total > 0 ? Math.round((b.wins / total) * 100) : 0;
      const colorMatchRate =
        b.colorTotal > 0 ? Math.round((b.colorHits / b.colorTotal) * 100) : 0;
      const sharePct = totalEvaluated > 0 ? Math.round((total / totalEvaluated) * 100) : 0;

      return {
        ...b,
        total,
        sharePct,
        winRate,
        winRateLabel: total > 0 ? `${winRate}%` : '--',
        colorMatchRate,
        pnl: Math.round(b.pnl * 100) / 100,
      };
    });

    const populated = items.filter((item) => item.total > 0);
    const qualified = populated.filter((item) => item.total >= 3);
    const pool = qualified.length > 0 ? qualified : populated;
    const bestColor =
      pool.length > 0
        ? [...pool].sort(
            (a, b) => b.winRate - a.winRate || b.total - a.total || b.pnl - a.pnl
          )[0]
        : null;

    return { items, bestColor, totalEvaluated };
  }, [scopedRows]);

  // 24-Hour Best Trading Time Breakdown
  const hourlyStats = useMemo(() => {
    const buckets = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      wins: 0,
      losses: 0,
      jackpots: 0,
      pnl: 0,
    }));

    for (const r of scopedRows) {
      if (r.status === 'WAIT' || r.status === 'SKIP' || r.isSkipped) continue;
      if (!r.timestamp) continue;
      const hr = new Date(r.timestamp).getHours();
      if (hr < 0 || hr > 23) continue;
      const b = buckets[hr];
      if (r.status === 'WIN' || r.status === 'WIN_JACK') b.wins += 1;
      else if (r.status === 'LOSS' || r.status === 'LOSS_JACK') b.losses += 1;
      if (r.isJackpot || r.status === 'WIN_JACK' || r.status === 'LOSS_JACK') b.jackpots += 1;
      b.pnl += r.pnlDelta;
    }

    return buckets.map((b) => {
      const total = b.wins + b.losses;
      return {
        ...b,
        total,
        winRate: total > 0 ? Math.round((b.wins / total) * 100) : 0,
        pnl: Math.round(b.pnl * 100) / 100,
      };
    });
  }, [scopedRows]);

  const topHours = useMemo(() => {
    const qualified = hourlyStats.filter((h) => h.total >= 5);
    const pool = qualified.length >= 3 ? qualified : hourlyStats.filter((h) => h.total > 0);
    return [...pool]
      .sort((a, b) => b.winRate - a.winRate || b.total - a.total)
      .slice(0, 3);
  }, [hourlyStats]);

  const avoidHours = useMemo(() => {
    const qualified = hourlyStats.filter((h) => h.total >= 5);
    const pool = qualified.length >= 3 ? qualified : hourlyStats.filter((h) => h.total > 0);
    return [...pool]
      .sort((a, b) => a.winRate - b.winRate || b.total - a.total)
      .slice(0, 3);
  }, [hourlyStats]);

  // Step S1-S6+ Recovery Breakdown
  const stepStats = useMemo(() => {
    const map = new Map<number, { step: number; wins: number; losses: number; pnl: number }>();
    for (let s = 1; s <= 7; s++) {
      map.set(s, { step: s, wins: 0, losses: 0, pnl: 0 });
    }

    for (const r of scopedRows) {
      if (r.status === 'WAIT' || r.status === 'SKIP' || r.isSkipped) continue;
      const rawStep = Math.max(1, r.stepNum ?? 1);
      const bucketKey = rawStep >= 7 ? 7 : rawStep;
      const entry = map.get(bucketKey)!;
      if (r.status === 'WIN' || r.status === 'WIN_JACK') entry.wins += 1;
      else if (r.status === 'LOSS' || r.status === 'LOSS_JACK') entry.losses += 1;
      entry.pnl += r.pnlDelta;
    }

    return Array.from(map.values())
      .map((s) => {
        const total = s.wins + s.losses;
        return {
          ...s,
          label: s.step >= 7 ? 'S7+' : `S${s.step}`,
          total,
          winRate: total > 0 ? Math.round((s.wins / total) * 100) : 0,
          pnl: Math.round(s.pnl * 100) / 100,
        };
      })
      .filter((s) => s.total > 0 || s.step <= 6);
  }, [scopedRows]);

  // Daily Performance (last 10 active days)
  const dailyStats = useMemo(() => {
    const byDay = new Map<
      string,
      { dateKey: string; wins: number; losses: number; jackpots: number; pnl: number }
    >();

    for (const r of scopedRows) {
      if (r.status === 'WAIT' || r.status === 'SKIP' || r.isSkipped || !r.timestamp) continue;
      const d = new Date(r.timestamp);
      const dateKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const existing = byDay.get(dateKey) ?? {
        dateKey,
        wins: 0,
        losses: 0,
        jackpots: 0,
        pnl: 0,
      };
      if (r.status === 'WIN' || r.status === 'WIN_JACK') existing.wins += 1;
      else if (r.status === 'LOSS' || r.status === 'LOSS_JACK') existing.losses += 1;
      if (r.isJackpot || r.status === 'WIN_JACK' || r.status === 'LOSS_JACK') existing.jackpots += 1;
      existing.pnl += r.pnlDelta;
      byDay.set(dateKey, existing);
    }

    return Array.from(byDay.values())
      .sort((a, b) => b.dateKey.localeCompare(a.dateKey))
      .slice(0, 10)
      .map((d) => {
        const total = d.wins + d.losses;
        return {
          ...d,
          total,
          winRate: total > 0 ? Math.round((d.wins / total) * 100) : 0,
          pnl: Math.round(d.pnl * 100) / 100,
        };
      });
  }, [scopedRows]);

  const maxAbsDailyPnL = useMemo(
    () => Math.max(100, ...dailyStats.map((d) => Math.abs(d.pnl))),
    [dailyStats]
  );

  return (
    <div className="space-y-4">
      {/* Header Toolbar */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-950 dark:text-white flex items-center gap-2">
              <BarChart3 className="h-5 w-5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <span>Cloud Analytics &amp; Best-Time Report</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {loadedFromCloud
                ? `Analyzing ${effective30s.length + effective1m.length} permanent Cloud rounds across 30s & 1m`
                : 'Showing active local session data — connect Cloud for full all-time analytics'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Analytics timeframe scope"
              className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800"
            >
              {(
                [
                  { id: 'ALL', label: 'All (30s + 1m)' },
                  { id: '30S', label: 'WinGo 30s' },
                  { id: '1M', label: 'WinGo 1m' },
                ] as { id: ScopeFilter; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setScope(tab.id)}
                  aria-pressed={scope === tab.id}
                  className={`h-8 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    scope === tab.id
                      ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {cloudConnected ? (
              <button
                type="button"
                onClick={() => void loadCloudDatasets()}
                disabled={loading}
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-amber-500/60 transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>{loading ? 'Refreshing...' : 'Refresh Report'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onConnectCloud}
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition-colors cursor-pointer"
              >
                <Cloud className="h-3.5 w-3.5" />
                <span>Sync Cloud Data</span>
              </button>
            )}
          </div>
        </div>

        {/* Summary KPI Grid */}
        {loading ? (
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div
                key={i}
                className="h-20 rounded-xl bg-slate-100 dark:bg-slate-800/60 animate-pulse"
              />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="p-3.5">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Evaluated Rounds
              </p>
              <p className="mt-1 font-mono text-xl font-bold text-slate-950 dark:text-white tabular-nums">
                {overall.evaluated}
              </p>
              <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {overall.skipped} No-Bet protected
              </p>
            </div>

            <div className="p-3.5">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Big/Small Win Rate
              </p>
              <p className="mt-1 font-mono text-xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                {overall.winRate}%
              </p>
              <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {overall.wins}W / {overall.losses}L
              </p>
            </div>

            <div className="p-3.5">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Jackpot Hits
              </p>
              <p className="mt-1 font-mono text-xl font-bold text-amber-700 dark:text-amber-400 tabular-nums">
                {overall.jackpots}
              </p>
              <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {overall.jackpotRateOfWins}% of Wins
              </p>
            </div>

            <div className="p-3.5">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Color Accuracy
              </p>
              <p className="mt-1 font-mono text-xl font-bold text-violet-700 dark:text-violet-300 tabular-nums">
                {overall.colorRate}%
              </p>
              <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {overall.colorHits}/{overall.colorTotal} matched
              </p>
            </div>

            <div className="p-3.5 col-span-2 lg:col-span-1">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Recorded Net P&amp;L
              </p>
              <p
                className={`mt-1 font-mono text-xl font-bold tabular-nums ${
                  overall.netPnL >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-700 dark:text-rose-400'
                }`}
              >
                {overall.netPnL >= 0 ? '+' : ''}
                {formatBdt(overall.netPnL)}৳
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Across {scope === 'ALL' ? '30s & 1m' : `WinGo ${scope}`}
              </p>
            </div>
          </div>
        )}
      </section>

      <PatternRoadmap recentDraws={recentDraws} />

      {overall.evaluated === 0 && !loading ? (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-8 text-center space-y-2">
          <p className="font-display text-base font-bold text-slate-900 dark:text-white">
            No Evaluated Rounds Yet
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Once Good Market rounds finish evaluating or Cloud History syncs, your 24-hour best
            trading times, 30s vs 1m comparison, and step recovery metrics will populate here.
          </p>
        </section>
      ) : (
        <>
          {/* Dual-Line Cumulative P&L + Rolling Win Rate Chart (Last 50 Periods) */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2.5">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-950 dark:text-white flex items-center gap-2">
                  <Activity className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                  <span>Session P&amp;L &amp; Rolling Win Rate (Last 50 Periods)</span>
                </h3>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
                    <span className="inline-block h-2 w-2 -ml-1 rounded-full bg-rose-500" aria-hidden="true" />
                    <span>Cumulative P&amp;L Zones (+/-)</span>
                  </span>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-0.5 w-3 bg-amber-500" aria-hidden="true" />
                    <span>10-Round Rolling Win Rate</span>
                  </span>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <span className="font-mono tabular-nums">
                    {pnlChart.count} {pnlChart.count === 1 ? 'period' : 'periods'}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums">
                <span
                  className={`font-bold ${
                    pnlChart.netPnL >= 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-rose-700 dark:text-rose-400'
                  }`}
                >
                  Net {pnlChart.netPnL >= 0 ? '+' : ''}
                  {formatBdt(pnlChart.netPnL)}৳
                </span>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <span className="text-slate-600 dark:text-slate-300">
                  Roll WR{' '}
                  <strong className="text-amber-600 dark:text-amber-400">
                    {pnlChart.latestRollingWR}%
                  </strong>
                </span>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <span className="text-slate-600 dark:text-slate-300">
                  Peak{' '}
                  <strong className="text-emerald-700 dark:text-emerald-400">
                    {pnlChart.peak >= 0 ? '+' : ''}
                    {formatBdt(pnlChart.peak)}৳
                  </strong>
                </span>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <span className="text-slate-600 dark:text-slate-300">
                  Low{' '}
                  <strong className="text-rose-700 dark:text-rose-400">
                    {pnlChart.low >= 0 ? '+' : ''}
                    {formatBdt(pnlChart.low)}৳
                  </strong>
                </span>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <span className="text-slate-500 dark:text-slate-400">
                  {pnlChart.wins}W / {pnlChart.losses}L
                </span>
              </div>
            </div>

            {pnlChart.points.length < 2 ? (
              <div className="h-52 sm:h-56 flex items-center justify-center rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                At least 2 evaluated periods are required to plot the P&amp;L and rolling Win Rate trend.
              </div>
            ) : (
              <div className="h-52 sm:h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={pnlChart.points}
                    margin={{ top: 8, right: 4, left: -8, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient id={`pnlFill-${chartGradId}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset={0} stopColor="#10b981" stopOpacity={0.32} />
                        <stop offset={pnlChart.zeroOffset} stopColor="#10b981" stopOpacity={0.04} />
                        <stop offset={pnlChart.zeroOffset} stopColor="#f43f5e" stopOpacity={0.05} />
                        <stop offset={1} stopColor="#f43f5e" stopOpacity={0.32} />
                      </linearGradient>
                      <linearGradient id={`pnlStroke-${chartGradId}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset={0} stopColor="#10b981" stopOpacity={1} />
                        <stop offset={pnlChart.zeroOffset} stopColor="#10b981" stopOpacity={1} />
                        <stop offset={pnlChart.zeroOffset} stopColor="#f43f5e" stopOpacity={1} />
                        <stop offset={1} stopColor="#f43f5e" stopOpacity={1} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      vertical={false}
                      stroke="#94a3b8"
                      strokeOpacity={0.18}
                    />
                    <XAxis
                      dataKey="periodLabel"
                      tick={{ fontSize: 10, fill: '#64748b' }}
                      tickLine={false}
                      axisLine={false}
                      minTickGap={28}
                    />
                    <YAxis
                      yAxisId="pnl"
                      tick={{ fontSize: 10, fill: '#64748b' }}
                      tickLine={false}
                      axisLine={false}
                      width={56}
                      tickFormatter={(val: number) => `${val > 0 ? '+' : ''}${val}৳`}
                    />
                    <YAxis
                      yAxisId="winRate"
                      orientation="right"
                      domain={[0, 100]}
                      ticks={[0, 50, 100]}
                      tick={{ fontSize: 10, fill: '#d97706' }}
                      tickLine={false}
                      axisLine={false}
                      width={38}
                      tickFormatter={(val: number) => `${val}%`}
                    />
                    <ReferenceLine
                      yAxisId="pnl"
                      y={0}
                      stroke="#64748b"
                      strokeDasharray="4 4"
                      strokeOpacity={0.7}
                    />
                    <Tooltip
                      cursor={{ stroke: '#94a3b8', strokeWidth: 1, strokeDasharray: '3 3' }}
                      content={(props) => (
                        <PnlChartTooltip
                          active={props.active}
                          payload={
                            props.payload as
                              | ReadonlyArray<{ payload?: PnlChartPoint }>
                              | undefined
                          }
                        />
                      )}
                    />
                    <Area
                      yAxisId="pnl"
                      type="monotone"
                      dataKey="cumulativePnL"
                      baseValue={0}
                      stroke={`url(#pnlStroke-${chartGradId})`}
                      strokeWidth={2}
                      fill={`url(#pnlFill-${chartGradId})`}
                      fillOpacity={1}
                      dot={false}
                      activeDot={{
                        r: 4.5,
                        strokeWidth: 2,
                        stroke: '#ffffff',
                        fill: pnlChart.netPnL >= 0 ? '#10b981' : '#f43f5e',
                      }}
                      isAnimationActive={false}
                    />
                    <Line
                      yAxisId="winRate"
                      type="monotone"
                      dataKey="rollingWinRate"
                      stroke="#f59e0b"
                      strokeWidth={1.75}
                      strokeDasharray="4 2"
                      dot={false}
                      activeDot={{
                        r: 4,
                        strokeWidth: 2,
                        stroke: '#ffffff',
                        fill: '#f59e0b',
                      }}
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            )}
          </section>

          {/* Wingo Color Signal Accuracy Distribution Bar Chart */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-4 sm:p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-950 dark:text-white flex items-center gap-2">
                  <Palette className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                  <span>Signal Accuracy by Wingo Color</span>
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Win rate distribution across Red, Green, and Violet signals with a 50% accuracy benchmark
                </p>
              </div>

              {colorDistribution.bestColor && (
                <div className="font-mono text-xs tabular-nums flex items-center gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Best Signal Color:</span>
                  <span className={`font-bold ${colorDistribution.bestColor.textClass}`}>
                    {colorDistribution.bestColor.label} ({colorDistribution.bestColor.winRate}%)
                  </span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
              <div className="lg:col-span-7 h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={colorDistribution.items}
                    margin={{ top: 22, right: 12, left: -12, bottom: 0 }}
                    barCategoryGap="28%"
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      vertical={false}
                      stroke="#94a3b8"
                      strokeOpacity={0.18}
                    />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: '#64748b', fontWeight: 600 }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis
                      domain={[0, 100]}
                      ticks={[0, 25, 50, 75, 100]}
                      tick={{ fontSize: 10, fill: '#64748b' }}
                      tickLine={false}
                      axisLine={false}
                      width={44}
                      tickFormatter={(val: number) => `${val}%`}
                    />
                    <ReferenceLine
                      y={50}
                      stroke="#64748b"
                      strokeDasharray="4 4"
                      strokeOpacity={0.6}
                    />
                    <Tooltip
                      cursor={{ fill: '#94a3b8', fillOpacity: 0.08 }}
                      content={(props) => (
                        <ColorBarTooltip
                          active={props.active}
                          payload={
                            props.payload as
                              | ReadonlyArray<{ payload?: ColorDistributionItem }>
                              | undefined
                          }
                        />
                      )}
                    />
                    <Bar
                      dataKey="winRate"
                      radius={[6, 6, 0, 0]}
                      maxBarSize={56}
                      isAnimationActive={false}
                    >
                      {colorDistribution.items.map((entry) => (
                        <Cell
                          key={entry.key}
                          fill={entry.fill}
                          fillOpacity={entry.total > 0 ? 0.9 : 0.22}
                        />
                      ))}
                      <LabelList
                        dataKey="winRateLabel"
                        position="top"
                        fill="#64748b"
                        fontSize={11}
                        fontWeight={700}
                      />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>

              <div className="lg:col-span-5 divide-y divide-slate-200 dark:divide-slate-800 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 pt-3 lg:pt-0 lg:pl-4">
                {colorDistribution.items.map((item) => (
                  <div
                    key={item.key}
                    className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-block h-2.5 w-2.5 rounded-full shrink-0 ${item.dotClass}`}
                          aria-hidden="true"
                        />
                        <span className="font-display text-xs font-bold text-slate-900 dark:text-white">
                          {item.label}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {item.sharePct}% vol
                        </span>
                      </div>
                      <p className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {item.wins}W / {item.losses}L · Color {item.colorTotal > 0 ? `${item.colorMatchRate}%` : '--'} ·{' '}
                        <span className="text-amber-600 dark:text-amber-400 font-semibold">
                          {item.jackpots} JP
                        </span>
                      </p>
                    </div>

                    <div className="text-right font-mono tabular-nums shrink-0">
                      <p className={`text-sm font-bold ${item.textClass}`}>
                        {item.total > 0 ? `${item.winRate}%` : '--'}
                      </p>
                      <p
                        className={`text-[11px] font-semibold ${
                          item.pnl >= 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-700 dark:text-rose-400'
                        }`}
                      >
                        {item.pnl >= 0 ? '+' : ''}
                        {formatBdt(item.pnl)}৳
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* 30s vs 1m Head-to-Head + Step Recovery Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* 30s vs 1m Head-to-Head */}
            <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-4 sm:p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-bold text-slate-950 dark:text-white flex items-center gap-2">
                  <TrendingUp className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                  <span>WinGo 30s vs WinGo 1m Comparison</span>
                </h3>
                {summary30s.evaluated > 0 && summary1m.evaluated > 0 && (
                  <span className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    Leader: {summary30s.winRate >= summary1m.winRate ? '30s' : '1m'}
                  </span>
                )}
              </div>

              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {(
                  [
                    { label: 'WinGo 30s', data: summary30s, accent: 'bg-amber-500' },
                    { label: 'WinGo 1m', data: summary1m, accent: 'bg-sky-500' },
                  ] as const
                ).map((row) => (
                  <div key={row.label} className="py-3 first:pt-0 last:pb-0 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-display font-bold text-slate-900 dark:text-white">
                        {row.label}
                      </span>
                      <span className="font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                        {row.data.evaluated} rounds · {row.data.wins}W / {row.data.losses}L ·{' '}
                        <strong className="text-amber-600 dark:text-amber-400">
                          {row.data.jackpots} JP
                        </strong>
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full ${row.accent} transition-all duration-300`}
                        style={{ width: `${row.data.winRate}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      <span>Win Rate: {row.data.winRate}%</span>
                      <span>Color: {row.data.colorRate}%</span>
                      <span
                        className={
                          row.data.netPnL >= 0
                            ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                            : 'text-rose-700 dark:text-rose-400 font-semibold'
                        }
                      >
                        {row.data.netPnL >= 0 ? '+' : ''}
                        {formatBdt(row.data.netPnL)}৳
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Step S1-S6+ Breakdown */}
            <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-4 sm:p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-bold text-slate-950 dark:text-white flex items-center gap-2">
                  <Layers className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                  <span>Step-by-Step Recovery Breakdown</span>
                </h3>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Win % per Martingale step
                </span>
              </div>

              <div className="space-y-2.5">
                {stepStats.map((s) => (
                  <div key={s.label} className="space-y-1">
                    <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                      <span className="font-bold text-slate-800 dark:text-slate-200 w-10">
                        {s.label}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400 flex-1">
                        {s.wins}W / {s.losses}L ({s.total})
                      </span>
                      <span className="font-semibold text-slate-900 dark:text-white w-12 text-right">
                        {s.winRate}%
                      </span>
                      <span
                        className={`w-20 text-right font-semibold ${
                          s.pnl >= 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-700 dark:text-rose-400'
                        }`}
                      >
                        {s.pnl >= 0 ? '+' : ''}
                        {formatBdt(s.pnl)}৳
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full ${
                          s.winRate >= 55
                            ? 'bg-emerald-500'
                            : s.winRate >= 45
                              ? 'bg-amber-500'
                              : 'bg-rose-500'
                        }`}
                        style={{ width: `${s.total > 0 ? s.winRate : 0}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* 24-Hour Best Trading Time Heatmap */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-950 dark:text-white flex items-center gap-2">
                  <Clock className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                  <span>Best Trading Hours (Local Time Breakdown)</span>
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Win rate &amp; round density across all 24 hours so you can focus on cleaner sessions
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums">
                {topHours.length > 0 && (
                  <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                    Best: {topHours.map((h) => `${String(h.hour).padStart(2, '0')}h (${h.winRate}%)`).join(' · ')}
                  </span>
                )}
                {avoidHours.length > 0 && (
                  <span className="text-rose-700 dark:text-rose-400 font-semibold">
                    Tough: {avoidHours.map((h) => `${String(h.hour).padStart(2, '0')}h (${h.winRate}%)`).join(' · ')}
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-12 gap-2">
              {hourlyStats.map((h) => {
                const hasData = h.total > 0;
                const toneClass = !hasData
                  ? 'border-slate-200/70 dark:border-slate-800/70 bg-slate-50/50 dark:bg-[#0B0F19]/50 text-slate-400 dark:text-slate-600'
                  : h.winRate >= 60
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                    : h.winRate >= 48
                      ? 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                      : 'border-rose-500/35 bg-rose-500/10 text-rose-800 dark:text-rose-300';
                return (
                  <div
                    key={h.hour}
                    title={`${formatHourRange(h.hour)} · ${h.wins}W/${h.losses}L (${h.winRate}%) · ${h.jackpots} JP`}
                    className={`rounded-lg border px-2 py-2 text-center font-mono tabular-nums ${toneClass}`}
                  >
                    <p className="text-[10px] opacity-80">{String(h.hour).padStart(2, '0')}:00</p>
                    <p className="text-sm font-bold mt-0.5">{hasData ? `${h.winRate}%` : '--'}</p>
                    <p className="text-[10px] opacity-75">{h.total}r</p>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Daily Profit / Loss Table */}
          {dailyStats.length > 0 && (
            <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-4 sm:p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-950 dark:text-white">
                Daily Performance &amp; Net P&amp;L (Recent Active Days)
              </h3>
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {dailyStats.map((d) => {
                  const barPct = Math.min(100, Math.round((Math.abs(d.pnl) / maxAbsDailyPnL) * 100));
                  return (
                    <div
                      key={d.dateKey}
                      className="py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 text-xs font-mono tabular-nums"
                    >
                      <span className="font-semibold text-slate-800 dark:text-slate-200 w-24 shrink-0">
                        {d.dateKey}
                      </span>
                      <span className="text-slate-600 dark:text-slate-400 w-32 shrink-0">
                        {d.wins}W / {d.losses}L ({d.winRate}%)
                      </span>
                      <span className="text-amber-600 dark:text-amber-400 font-semibold w-14 shrink-0">
                        {d.jackpots} JP
                      </span>
                      <div className="hidden sm:block flex-1 h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full ${d.pnl >= 0 ? 'bg-emerald-500' : 'bg-rose-500'}`}
                          style={{ width: `${Math.max(4, barPct)}%` }}
                        />
                      </div>
                      <span
                        className={`font-bold w-24 text-right shrink-0 ${
                          d.pnl >= 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-700 dark:text-rose-400'
                        }`}
                      >
                        {d.pnl >= 0 ? '+' : ''}
                        {formatBdt(d.pnl)}৳
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
