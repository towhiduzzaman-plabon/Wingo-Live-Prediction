import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Cloud,
  Download,
  Loader2,
  Lock,
  PauseCircle,
  RefreshCw,
  Search,
  Trophy,
  XCircle,
} from 'lucide-react';
import type { HistoryFilter, PredictionRecord } from '../types/signal';
import { formatBdt, getPredictedColorDisplay } from '../lib/predictionEngine';
import { formatBdDateKey, formatBdFullDateTime, formatBdRecordTime } from '../lib/bdTime';
import { NumberBall } from './NumberBall';

interface HistoryTableProps {
  records: PredictionRecord[];
  nowMs?: number;
  compact?: boolean;
  onRefresh: () => void;
  onClearHistory?: () => void;
  cloudStatus?: 'disconnected' | 'connecting' | 'connected';
  cloudEmail?: string | null;
  cloudTotalCount?: number | null;
  cloudAllTimeTotals?: { win: number; jack: number; loss: number } | null;
  cloudHasMore?: boolean;
  cloudLoadingMore?: boolean;
  cloudExportingAll?: boolean;
  onLoadMoreCloud?: () => void;
  onExportAllCloudCsv?: () => void;
  onConnectCloud?: () => void;
  onDisconnectCloud?: () => void;
}

const FILTERS: { id: HistoryFilter; label: string }[] = [
  { id: 'ALL', label: 'All' },
  { id: 'WIN', label: 'Wins' },
  { id: 'JACKPOT', label: 'Jackpots' },
  { id: 'LOSS', label: 'Losses' },
];

export function HistoryTable({
  records,
  nowMs,
  compact = false,
  onRefresh,
  cloudStatus = 'disconnected',
  cloudEmail = null,
  cloudTotalCount = null,
  cloudAllTimeTotals = null,
  cloudHasMore = false,
  cloudLoadingMore = false,
  cloudExportingAll = false,
  onLoadMoreCloud,
  onExportAllCloudCsv,
  onConnectCloud,
  onDisconnectCloud,
}: HistoryTableProps) {
  const [filter, setFilter] = useState<HistoryFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [renderLimit, setRenderLimit] = useState<number>(100);

  const completedRecords = useMemo(
    () => records.filter((r) => r.status !== 'WAIT'),
    [records]
  );

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return completedRecords.filter((r) => {
      if (filter === 'WIN' && r.status !== 'WIN' && r.status !== 'WIN_JACK') return false;
      if (filter === 'JACKPOT' && r.status !== 'WIN_JACK' && r.status !== 'LOSS_JACK') return false;
      if (filter === 'LOSS' && r.status !== 'LOSS' && r.status !== 'LOSS_JACK') return false;
      if (q) {
        const matchesPeriod = r.period.toLowerCase().includes(q) || r.shortP.toLowerCase().includes(q);
        const matchesSide = r.bs.toLowerCase().includes(q);
        const matchesTime = formatBdRecordTime(r.period, r.timestamp, nowMs).full.toLowerCase().includes(q);
        return matchesPeriod || matchesSide || matchesTime;
      }
      return true;
    });
  }, [completedRecords, filter, nowMs, searchQuery]);

  const visibleRows = compact
    ? filteredRecords.slice(0, 8)
    : filteredRecords.slice(0, renderLimit);
  const hasMoreRendered = !compact && filteredRecords.length > visibleRows.length;
  const effectiveTotalCount =
    cloudStatus === 'connected' && cloudTotalCount !== null
      ? Math.max(cloudTotalCount, completedRecords.length)
      : completedRecords.length;
  const canExportAllCloud =
    cloudStatus === 'connected' &&
    Boolean(onExportAllCloudCsv) &&
    (cloudHasMore || effectiveTotalCount > completedRecords.length);

  // All-time permanent history totals (never affected by Home screen Reset)
  const permanentTotals = useMemo(() => {
    let win = 0;
    let jack = 0;
    let loss = 0;
    for (const r of completedRecords) {
      if (r.status === 'WIN') {
        win += 1;
      } else if (r.status === 'WIN_JACK') {
        win += 1;
        jack += 1;
      } else if (r.status === 'LOSS') {
        loss += 1;
      } else if (r.status === 'LOSS_JACK') {
        loss += 1;
        jack += 1;
      }
    }
    if (cloudStatus === 'connected' && cloudAllTimeTotals) {
      return {
        win: Math.max(cloudAllTimeTotals.win, win),
        jack: Math.max(cloudAllTimeTotals.jack, jack),
        loss: Math.max(cloudAllTimeTotals.loss, loss),
      };
    }
    return { win, jack, loss };
  }, [cloudAllTimeTotals, cloudStatus, completedRecords]);

  const handleExportCsv = () => {
    if (filteredRecords.length === 0) return;
    const headers = ['Period', 'BD Time', 'Engine', 'Predicted Side', 'Color', 'Numbers', 'Actual Draw', 'Bet (BDT)', 'PnL (BDT)', 'Status'];
    const rows = filteredRecords.map((r) => [
      r.period,
      `"${formatBdFullDateTime(r.period, r.timestamp)}"`,
      r.engineUsed,
      r.bs,
      r.color,
      `${r.mainNum}/${r.oppNum}`,
      r.drawNum !== null ? `${r.drawNum} (${r.drawBS})` : 'Pending',
      r.status === 'SKIP' || r.isSkipped ? '0' : String(r.betAmt),
      r.status === 'SKIP' || r.isSkipped ? '0' : formatBdt(r.pnlDelta),
      r.status === 'SKIP' || r.isSkipped
        ? r.skipMarket === 'CAUTION'
          ? 'CAUTION_NO_BET'
          : 'BAD_MARKET_NO_BET'
        : r.status,
    ]);
    const csv = [headers, ...rows].map((row) => row.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `tz-plabon-history-${formatBdDateKey(Date.now())}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section
      aria-labelledby="history-table-heading"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] overflow-hidden"
    >
      {/* Compact Responsive Header & Controls (Single-row on laptop, clean 2-row on mobile) */}
      <div
        className={`${
          compact ? 'px-3.5 sm:px-4 py-2.5 gap-2' : 'px-3.5 sm:px-5 py-3 gap-2.5'
        } border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between`}
      >
        <div className="min-w-0">
          <h2
            id="history-table-heading"
            className="font-display text-sm sm:text-[15px] font-bold text-slate-950 dark:text-white leading-tight"
          >
            {compact ? 'Recent Evaluated Rounds' : 'Prediction History'}
          </h2>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5 flex items-center gap-1.5 flex-wrap">
            <span>
              {cloudStatus === 'connected' && effectiveTotalCount > completedRecords.length
                ? `${completedRecords.length} loaded · ${effectiveTotalCount.toLocaleString()} total in Cloud`
                : `${effectiveTotalCount.toLocaleString()} ${
                    cloudStatus === 'connected' ? 'permanent' : 'completed'
                  } ${effectiveTotalCount === 1 ? 'round' : 'rounds'}`}
            </span>
            {cloudStatus === 'connected' ? (
              <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold">
                <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                <span>Cloud Permanent · Unlimited</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-slate-400 dark:text-slate-500">
                <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                <span>Permanent Lock</span>
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap lg:flex-nowrap items-center gap-1.5 sm:gap-2">
          {!compact && (
            <div className="relative flex-1 sm:flex-initial min-w-[130px]">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400"
                aria-hidden="true"
              />
              <label htmlFor="history-search" className="sr-only">
                Search by period or prediction
              </label>
              <input
                id="history-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search period..."
                className="h-8 w-full sm:w-40 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] pl-8 pr-2.5 text-xs text-slate-900 dark:text-white placeholder:text-slate-400"
              />
            </div>
          )}

          <div
            role="group"
            aria-label="Filter history by outcome"
            className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800 shrink-0"
          >
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                aria-pressed={filter === f.id}
                className={`h-7 px-2 sm:px-2.5 rounded-md text-[11px] sm:text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  filter === f.id
                    ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-1.5 shrink-0">
            {cloudStatus === 'connected' ? (
              <button
                type="button"
                onClick={onDisconnectCloud}
                title={cloudEmail ? `Firebase Permanent Sync active (${cloudEmail}) — click to sign out` : 'Firebase Permanent Sync active'}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 text-[11px] sm:text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Cloud className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Cloud Synced</span>
              </button>
            ) : (
              onConnectCloud && (
                <button
                  type="button"
                  onClick={onConnectCloud}
                  disabled={cloudStatus === 'connecting'}
                  title="Sign in with Google to save & sync permanent history across all devices"
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-amber-500/45 bg-amber-500/10 text-[11px] sm:text-xs font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Cloud className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{cloudStatus === 'connecting' ? 'Connecting...' : 'Cloud Sync'}</span>
                </button>
              )
            )}

            <button
              type="button"
              onClick={onRefresh}
              aria-label="Refresh history"
              title="Refresh"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-amber-500/60 transition-colors cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>

            {!compact && (
              <>
                <button
                  type="button"
                  onClick={canExportAllCloud && onExportAllCloudCsv ? onExportAllCloudCsv : handleExportCsv}
                  disabled={
                    cloudExportingAll ||
                    (!canExportAllCloud && filteredRecords.length === 0) ||
                    effectiveTotalCount === 0
                  }
                  title={
                    canExportAllCloud
                      ? `Export all ${effectiveTotalCount.toLocaleString()} permanent Cloud rounds to CSV`
                      : 'Export visible history to CSV'
                  }
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 sm:px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-[11px] sm:text-xs font-semibold text-slate-800 dark:text-slate-200 hover:border-amber-500/60 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {cloudExportingAll ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                  ) : (
                    <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span>
                    {cloudExportingAll
                      ? 'Exporting...'
                      : canExportAllCloud
                        ? 'Export All CSV'
                        : 'Export CSV'}
                  </span>
                </button>

                <div
                  aria-label="All-time permanent history totals"
                  className="pl-2 ml-0.5 border-l border-slate-200 dark:border-slate-800 flex flex-col justify-center gap-[1px] font-mono text-[10px] sm:text-[10.5px] leading-[12.5px] tabular-nums shrink-0"
                >
                  <div className="flex items-center justify-between gap-2 text-emerald-700 dark:text-emerald-400">
                    <span className="font-sans font-semibold">Total Win</span>
                    <strong className="font-bold">{permanentTotals.win.toLocaleString()}</strong>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-amber-700 dark:text-amber-400">
                    <span className="font-sans font-semibold">Total Jackpot</span>
                    <strong className="font-bold">{permanentTotals.jack.toLocaleString()}</strong>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-rose-700 dark:text-rose-400">
                    <span className="font-sans font-semibold">Total Lose</span>
                    <strong className="font-bold">{permanentTotals.loss.toLocaleString()}</strong>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Empty State */}
      {visibleRows.length === 0 ? (
        <div className="px-6 py-10 text-center space-y-1.5">
          <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            No {filter === 'ALL' ? '' : `${filter.toLowerCase()} `}records yet
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
            Completed rounds are automatically evaluated and logged here as each countdown closes.
          </p>
        </div>
      ) : (
        <>
          {/* Mobile-Native Compact 1-Screen Row List (< md): Zero Horizontal Scroll, 100% Info Visible */}
          <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800/80">
            {visibleRows.map((row) => {
              const colorMeta = getPredictedColorDisplay(row.color);
              const isNoBet = row.status === 'SKIP' || Boolean(row.isSkipped);
              const isCautionNoBet = isNoBet && row.skipMarket === 'CAUTION';
              const isWin = row.status === 'WIN' || row.status === 'WIN_JACK';
              const isJackpot = row.status === 'WIN_JACK' || row.status === 'LOSS_JACK';
              const bdTime = formatBdRecordTime(row.period, row.timestamp, nowMs);

              return (
                <div
                  key={row.period}
                  className={`px-3 py-2 grid grid-cols-[minmax(0,1fr)_48px_minmax(0,1.18fr)] items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800/35 transition-colors ${
                    isNoBet ? 'opacity-85' : ''
                  }`}
                >
                  {/* Left: Period + Engine + Prediction + BD Bet Time */}
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 font-mono text-xs tabular-nums">
                      <span className="font-bold text-slate-900 dark:text-slate-100">
                        {row.shortP}
                      </span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">
                        {row.engineUsed}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 text-[11px] whitespace-nowrap">
                      <span
                        className={`font-display font-bold ${
                          row.bs === 'BIG'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-sky-700 dark:text-sky-400'
                        }`}
                      >
                        {row.bs}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">
                        {colorMeta.shortTag}
                      </span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                        {`${row.mainNum}/${row.oppNum}`}
                      </span>
                    </div>
                    {bdTime.ms !== null && (
                      <div
                        title={bdTime.full}
                        className="font-mono text-[9.5px] leading-tight text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap truncate"
                      >
                        {!bdTime.isToday ? `${bdTime.date} · ` : ''}
                        {bdTime.time}
                        {bdTime.ago ? ` · ${bdTime.ago}` : ''}
                      </div>
                    )}
                  </div>

                  {/* Center: Actual Draw Ball + Side */}
                  <div className="flex items-center justify-center gap-1">
                    {row.drawNum !== null ? (
                      <>
                        <NumberBall num={row.drawNum} size="sm" />
                        <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 w-3">
                          {row.drawBS === 'BIG' ? 'B' : 'S'}
                        </span>
                      </>
                    ) : (
                      <span className="text-[10px] text-slate-500">--</span>
                    )}
                  </div>

                  {/* Right: Outcome + Stake / P&L */}
                  <div className="min-w-0 text-right space-y-0.5">
                    <div
                      className={`inline-flex items-center justify-end gap-1 text-[11px] font-semibold whitespace-nowrap ${
                        isNoBet
                          ? isCautionNoBet
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-rose-600 dark:text-rose-400'
                          : row.status === 'WIN_JACK'
                            ? 'text-amber-700 dark:text-amber-400'
                            : isWin
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : row.status === 'LOSS_JACK'
                                ? 'text-orange-700 dark:text-orange-400'
                                : 'text-rose-700 dark:text-rose-400'
                      }`}
                    >
                      {isNoBet ? (
                        <PauseCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
                      ) : isJackpot ? (
                        <Trophy className="h-3 w-3 shrink-0" aria-hidden="true" />
                      ) : isWin ? (
                        <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                      ) : (
                        <XCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
                      )}
                      <span>
                        {isNoBet
                          ? isCautionNoBet
                            ? 'Caution · No Bet'
                            : 'Bad Market · No Bet'
                          : row.status === 'WIN_JACK'
                            ? 'Jackpot Win'
                            : row.status === 'WIN'
                              ? 'Win'
                              : row.status === 'LOSS_JACK'
                                ? 'Jackpot Loss'
                                : 'Loss'}
                      </span>
                    </div>
                    <div className="font-mono text-[10.5px] tabular-nums flex items-center justify-end gap-1 whitespace-nowrap">
                      {isNoBet ? (
                        <span className="text-[10px] text-slate-400 dark:text-slate-500">
                          No Bet · 0৳
                        </span>
                      ) : (
                        <>
                          <span className="text-[10px] text-slate-400 dark:text-slate-500">
                            {row.stepNum ? `S${row.stepNum}` : ''} {formatBdt(row.betAmt)}৳
                          </span>
                          <span
                            className={`font-semibold ${
                              row.pnlDelta >= 0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-rose-700 dark:text-rose-400'
                            }`}
                          >
                            {row.pnlDelta >= 0 ? '+' : ''}
                            {formatBdt(row.pnlDelta)}৳
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Crisp Compact Laptop / Desktop Data Table (md+) */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D111A] text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <th scope="col" className="py-2 pl-4 sm:pl-5 pr-3 whitespace-nowrap">
                    Period
                  </th>
                  <th scope="col" className="py-2 px-3 whitespace-nowrap">
                    BD Time
                  </th>
                  <th scope="col" className="py-2 px-3 whitespace-nowrap">
                    Prediction
                  </th>
                  <th scope="col" className="py-2 px-3 whitespace-nowrap">
                    Draw Result
                  </th>
                  <th scope="col" className="py-2 px-3 text-right whitespace-nowrap">
                    Stake / P&amp;L
                  </th>
                  <th scope="col" className="py-2 pl-3 pr-4 sm:pr-5 text-right whitespace-nowrap">
                    Outcome
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/80 text-xs">
                {visibleRows.map((row) => {
                  const colorMeta = getPredictedColorDisplay(row.color);
                  const isNoBet = row.status === 'SKIP' || Boolean(row.isSkipped);
                  const isCautionNoBet = isNoBet && row.skipMarket === 'CAUTION';
                  const isWin = row.status === 'WIN' || row.status === 'WIN_JACK';
                  const isJackpot = row.status === 'WIN_JACK' || row.status === 'LOSS_JACK';
                  const bdTime = formatBdRecordTime(row.period, row.timestamp, nowMs);

                  return (
                    <tr
                      key={row.period}
                      className={`hover:bg-slate-50 dark:hover:bg-slate-800/35 transition-colors ${
                        isNoBet ? 'opacity-85' : ''
                      }`}
                    >
                      <td className={`${compact ? 'py-1.5' : 'py-2'} pl-4 sm:pl-5 pr-3 align-middle whitespace-nowrap`}>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                            {row.shortP}
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            {row.engineUsed}
                          </span>
                        </div>
                      </td>

                      <td
                        title={bdTime.full}
                        className={`${compact ? 'py-1.5' : 'py-2'} px-3 align-middle whitespace-nowrap`}
                      >
                        <div className="inline-flex items-center gap-1.5 font-mono text-xs tabular-nums">
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            {!bdTime.isToday && bdTime.ms !== null ? `${bdTime.date} · ` : ''}
                            {bdTime.time}
                          </span>
                          {bdTime.ago && (
                            <span className="text-[10.5px] text-slate-500 dark:text-slate-400">
                              · {bdTime.ago}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className={`${compact ? 'py-1.5' : 'py-2'} px-3 align-middle whitespace-nowrap`}>
                        <div className="inline-flex items-center gap-2 text-xs">
                          <span
                            className={`font-display font-bold w-12 ${
                              row.bs === 'BIG'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-sky-700 dark:text-sky-400'
                            }`}
                          >
                            {row.bs}
                          </span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="text-slate-700 dark:text-slate-300 min-w-[78px]">
                            {colorMeta.label}
                          </span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                            {`${row.mainNum}/${row.oppNum}`}
                          </span>
                        </div>
                      </td>

                      <td className={`${compact ? 'py-1.5' : 'py-2'} px-3 align-middle whitespace-nowrap`}>
                        {row.drawNum !== null ? (
                          <div className="inline-flex items-center gap-2">
                            <NumberBall num={row.drawNum} size="sm" />
                            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                              {row.drawBS}
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-500">Pending</span>
                        )}
                      </td>

                      <td className={`${compact ? 'py-1.5' : 'py-2'} px-3 align-middle text-right whitespace-nowrap font-mono text-xs tabular-nums`}>
                        {isNoBet ? (
                          <span className="text-slate-500 dark:text-slate-400">No Bet · 0৳</span>
                        ) : (
                          <div className="inline-flex items-center justify-end gap-2">
                            <span className="text-slate-500 dark:text-slate-400">
                              {row.stepNum ? `S${row.stepNum} · ` : ''}
                              {formatBdt(row.betAmt)}৳
                            </span>
                            <span
                              className={`font-semibold min-w-[68px] text-right ${
                                row.pnlDelta >= 0
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-rose-700 dark:text-rose-400'
                              }`}
                            >
                              {row.pnlDelta >= 0 ? '+' : ''}
                              {formatBdt(row.pnlDelta)}৳
                            </span>
                          </div>
                        )}
                      </td>

                      <td className={`${compact ? 'py-1.5' : 'py-2'} pl-3 pr-4 sm:pr-5 align-middle text-right whitespace-nowrap`}>
                        <span
                          className={`inline-flex items-center justify-end gap-1.5 text-xs font-semibold ${
                            isNoBet
                              ? isCautionNoBet
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-rose-600 dark:text-rose-400'
                              : row.status === 'WIN_JACK'
                                ? 'text-amber-700 dark:text-amber-400'
                                : isWin
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : row.status === 'LOSS_JACK'
                                    ? 'text-orange-700 dark:text-orange-400'
                                    : 'text-rose-700 dark:text-rose-400'
                          }`}
                        >
                          {isNoBet ? (
                            <PauseCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          ) : isJackpot ? (
                            <Trophy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          ) : isWin ? (
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          )}
                          <span>
                            {isNoBet
                              ? isCautionNoBet
                                ? 'Caution · No Bet'
                                : 'Bad Market · No Bet'
                              : row.status === 'WIN_JACK'
                                ? 'Jackpot Win'
                                : row.status === 'WIN'
                                  ? 'Win'
                                  : row.status === 'LOSS_JACK'
                                    ? 'Jackpot Loss'
                                    : 'Loss'}
                          </span>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {/* Progressive Display & Unlimited Cloud Pagination Footer */}
          {!compact && (hasMoreRendered || (cloudStatus === 'connected' && cloudHasMore)) && (
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D111A] flex flex-wrap items-center justify-between gap-2.5">
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                Showing {visibleRows.length.toLocaleString()} of{' '}
                {filteredRecords.length.toLocaleString()} loaded
                {cloudStatus === 'connected' && effectiveTotalCount > completedRecords.length
                  ? ` (${effectiveTotalCount.toLocaleString()} total in Cloud)`
                  : ''}
              </span>

              <div className="flex flex-wrap items-center gap-2">
                {hasMoreRendered && (
                  <button
                    type="button"
                    onClick={() => setRenderLimit((prev) => prev + 150)}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:border-amber-500/60 transition-colors cursor-pointer"
                  >
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Show More (+150)</span>
                  </button>
                )}

                {cloudStatus === 'connected' && cloudHasMore && onLoadMoreCloud && (
                  <button
                    type="button"
                    onClick={() => {
                      setRenderLimit((prev) => Math.max(prev + 300, completedRecords.length + 300));
                      onLoadMoreCloud();
                    }}
                    disabled={cloudLoadingMore}
                    className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-display text-xs font-bold disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {cloudLoadingMore ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        <span>Loading Older...</span>
                      </>
                    ) : (
                      <>
                        <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Load Older History (+300)</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
