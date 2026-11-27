import { useCallback, useEffect, useMemo, useState } from 'react';
import { BarChart3, Clock, Cloud, Layers, RefreshCw, TrendingUp } from 'lucide-react';
import type { PredictionRecord, Timeframe } from '../types/signal';
import { formatBdt } from '../lib/predictionEngine';
import { fetchAllPermanentHistoryForExport } from '../lib/historyCloudStore';

interface AnalyticsViewProps {
  activeTimeframe: Timeframe;
  localRecords: PredictionRecord[];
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

export function AnalyticsView({
  activeTimeframe,
  localRecords,
  cloudUid,
  cloudConnected,
  onConnectCloud,
}: AnalyticsViewProps) {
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
