import { useMemo, useState, type ReactNode } from 'react';
import {
  ArrowRightLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Cpu,
  Mic,
  MicOff,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import type {
  ActivePrediction,
  ApiConnectionState,
  LotteryDrawItem,
  MarketCompareSummary,
  PredictionRecord,
  ServerEngine,
  Timeframe,
} from '../types/signal';
import {
  ENGINE_META,
  NOTEBOOK_CIRCLED_ANCHORS,
  NOTEBOOK_MATRIX_BS,
  computeMarketSentiment,
  formatBdt,
  getNumberColorMeta,
} from '../lib/predictionEngine';
import { NumberBall } from './NumberBall';

interface SignalCardProps {
  prediction: ActivePrediction | null;
  remainingSeconds: number;
  timeframe: Timeframe;
  selectedEngine: ServerEngine;
  isAutoPilot: boolean;
  safeSkipEnabled: boolean;
  stepCapS4Enabled: boolean;
  voiceEnabled: boolean;
  otherMarket: MarketCompareSummary | null;
  apiState: ApiConnectionState;
  isNetworkOnline: boolean;
  recentDraws: LotteryDrawItem[];
  latestResult: PredictionRecord | null;
  isSessionLocked: boolean;
  lockReason: 'profit' | 'loss' | 'streak' | null;
  sessionPnL: number;
  onUnlockSession: () => void;
  onChangeTimeframe: (tf: Timeframe) => void;
  onSelectEngine: (engine: ServerEngine) => void;
  onToggleAutoPilot: () => void;
  onToggleSafeSkip: () => void;
  onToggleStepCapS4: () => void;
  onToggleVoice: () => void;
  onCopySignal: () => void;
  onRefresh: () => void;
  onRecalculate: () => void;
  kpiSlot?: ReactNode;
}

const MATRIX_DIGITS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0];

export function SignalCard({
  prediction,
  remainingSeconds,
  timeframe,
  selectedEngine,
  isAutoPilot,
  safeSkipEnabled,
  stepCapS4Enabled,
  voiceEnabled,
  otherMarket,
  apiState,
  isNetworkOnline,
  recentDraws,
  latestResult,
  isSessionLocked,
  lockReason,
  sessionPnL,
  onUnlockSession,
  onChangeTimeframe,
  onSelectEngine,
  onToggleAutoPilot,
  onToggleSafeSkip,
  onToggleStepCapS4,
  onToggleVoice,
  onCopySignal,
  onRefresh,
  onRecalculate,
  kpiSlot,
}: SignalCardProps) {
  const [showMatrix, setShowMatrix] = useState(false);
  const [copiedJustNow, setCopiedJustNow] = useState(false);
  const sentiment = useMemo(() => computeMarketSentiment(recentDraws, 10), [recentDraws]);

  const handleCopyClick = () => {
    onCopySignal();
    setCopiedJustNow(true);
    window.setTimeout(() => setCopiedJustNow(false), 1800);
  };

  const totalSeconds = timeframe === '1M' ? 60 : 30;
  const progressRatio = Math.max(0, Math.min(1, remainingSeconds / totalSeconds));
  const formattedTimer = `00:${String(remainingSeconds).padStart(2, '0')}s`;

  const colorTextClass =
    prediction?.color === 'GREEN'
      ? 'text-emerald-700 dark:text-emerald-400'
      : prediction?.color === 'RED'
        ? 'text-rose-700 dark:text-rose-400'
        : 'text-violet-700 dark:text-violet-300';

  const colorIndicatorClass =
    prediction?.color === 'GREEN'
      ? 'bg-emerald-600'
      : prediction?.color === 'RED'
        ? 'bg-rose-600'
        : 'bg-violet-600';

  const isLiveConnected = isNetworkOnline && apiState === 'online';
  const isSyncing = isNetworkOnline && apiState === 'loading';
  const connectionLabel = !isNetworkOnline
    ? 'Net Issue'
    : apiState === 'online'
      ? 'Live Feed'
      : apiState === 'loading'
        ? 'Syncing Feed'
        : 'Net Issue';

  return (
    <div className="space-y-3">
      {/* TOP BOX: Clean Active Signal Only (Zero Clutter) */}
      <section
        aria-labelledby="live-signal-heading"
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] overflow-hidden"
      >
      {/* Top Toolbar: Period, Countdown & Actions */}
      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <h2 id="live-signal-heading" className="font-display text-sm font-bold text-slate-950 dark:text-white">
            Active Signal
          </h2>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
          <span className="font-mono text-xs font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
            {prediction ? prediction.shortP : '#-----'}
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
          <span
            className={`inline-flex items-center gap-1.5 text-xs font-medium ${
              isLiveConnected
                ? 'text-emerald-700 dark:text-emerald-400'
                : isSyncing
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-rose-700 dark:text-rose-400'
            }`}
          >
            <span
              aria-hidden="true"
              className={`h-2 w-2 rounded-full shrink-0 ${
                isLiveConnected
                  ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.8)]'
                  : isSyncing
                    ? 'bg-amber-400 animate-pulse'
                    : 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.85)] animate-pulse'
              }`}
            />
            <span>{connectionLabel}</span>
          </span>
          {prediction && (
            <>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span
                title={prediction.marketHealth.reason}
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-semibold tabular-nums ${
                  prediction.marketHealth.status === 'GOOD'
                    ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400'
                    : prediction.marketHealth.status === 'CAUTION'
                      ? 'bg-amber-500/12 text-amber-700 dark:text-amber-400'
                      : 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 rounded-full ${
                    prediction.marketHealth.status === 'GOOD'
                      ? 'bg-emerald-500'
                      : prediction.marketHealth.status === 'CAUTION'
                        ? 'bg-amber-500'
                        : 'bg-rose-500 animate-pulse'
                  }`}
                />
                <span>{prediction.marketHealth.label}</span>
                <span className="font-mono text-[10.5px] opacity-80">
                  {prediction.marketHealth.score}%
                </span>
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <div
            className="inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
            aria-label={`Time remaining: ${remainingSeconds} seconds`}
          >
            <Clock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            <span
              className={`font-mono text-xs font-bold tabular-nums ${
                remainingSeconds <= 5
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-slate-900 dark:text-white'
              }`}
            >
              {formattedTimer}
            </span>
          </div>

          <button
            type="button"
            onClick={onToggleVoice}
            aria-pressed={voiceEnabled}
            aria-label={voiceEnabled ? 'Disable voice signal callout' : 'Enable voice signal callout'}
            title={voiceEnabled ? 'Voice Callout: ON (Click to turn off)' : 'Voice Callout: OFF (Click to speak live signals)'}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors cursor-pointer ${
              voiceEnabled
                ? 'border-emerald-500/60 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-amber-500/60 hover:text-amber-600 dark:hover:text-amber-400'
            }`}
          >
            {voiceEnabled ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={handleCopyClick}
            disabled={!prediction}
            aria-label="Copy formatted signal for Telegram or WhatsApp"
            title="Copy Telegram / WhatsApp signal"
            className="inline-flex h-8 px-2.5 items-center justify-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-amber-500/60 hover:text-amber-600 dark:hover:text-amber-400 transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
          >
            {copiedJustNow ? (
              <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            <span className="hidden sm:inline text-[11px] font-semibold">
              {copiedJustNow ? 'Copied' : 'Copy'}
            </span>
          </button>

          <button
            type="button"
            onClick={onRecalculate}
            aria-label="Recalculate current signal"
            title="Recalculate signal"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-amber-500/60 hover:text-amber-600 dark:hover:text-amber-400 transition-colors cursor-pointer"
          >
            <Sparkles className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onRefresh}
            aria-label="Refresh lottery feed"
            title="Refresh feed"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-amber-500/60 hover:text-amber-600 dark:hover:text-amber-400 transition-colors cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${apiState === 'loading' ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Compositor-only Countdown Progress Bar */}
      <div className="h-1 w-full bg-slate-100 dark:bg-slate-800/80 overflow-hidden" aria-hidden="true">
        <div
          className={`h-full w-full origin-left transition-transform duration-700 ease-linear ${
            remainingSeconds <= 5 ? 'bg-rose-500' : 'bg-amber-500'
          }`}
          style={{ transform: `scaleX(${progressRatio})` }}
        />
      </div>

      {/* Non-blocking Bad Market Advisory Banner with 1-Click Switch if Other Timeframe is GOOD */}
      {!isSessionLocked && prediction?.marketHealth.status === 'BAD' && (
        <div
          role="status"
          className="px-4 py-1.5 bg-rose-500/10 border-b border-rose-500/20 flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <div className="flex items-center gap-1.5 text-rose-700 dark:text-rose-300 font-semibold">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              Bad Market Detected — Pause betting now &amp; wait for Green &ldquo;Good Market&rdquo; status.
            </span>
          </div>
          <div className="flex items-center gap-2">
            {otherMarket && otherMarket.status === 'GOOD' && (
              <button
                type="button"
                onClick={() => onChangeTimeframe(otherMarket.tf)}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-mono text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap"
              >
                <ArrowRightLeft className="h-3 w-3" />
                <span>
                  Switch to {otherMarket.tf === '30S' ? '30s' : '1m'} (Good {otherMarket.score}%)
                </span>
              </button>
            )}
            <span className="font-mono text-[11px] text-rose-600/90 dark:text-rose-400">
              {prediction.marketHealth.reason}
            </span>
          </div>
        </div>
      )}

      {/* Session Lock Override Banner OR Active Signal Display */}
      {isSessionLocked ? (
        <div
          role="alert"
          className="p-6 sm:p-8 text-center space-y-4 bg-slate-50/70 dark:bg-[#0D111A]"
        >
          <div className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-full bg-slate-200 dark:bg-slate-800 text-slate-900 dark:text-white">
            <ShieldAlert
              className={`h-6 w-6 ${
                lockReason === 'profit'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
              aria-hidden="true"
            />
          </div>
          <div className="space-y-1.5 max-w-md mx-auto">
            <h3 className="font-display text-lg font-bold text-slate-950 dark:text-white">
              {lockReason === 'profit'
                ? `Take-Profit Target Reached (+${formatBdt(sessionPnL)}৳)`
                : lockReason === 'streak'
                  ? 'Maximum Loss Streak Guard Triggered'
                  : `Stop-Loss Limit Reached (${formatBdt(sessionPnL)}৳)`}
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Signals are paused automatically to protect your capital. Review your history or start a fresh session when ready.
            </p>
          </div>
          <button
            type="button"
            onClick={onUnlockSession}
            className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-display text-sm font-bold transition-colors cursor-pointer"
          >
            Start New Session
          </button>
        </div>
      ) : (
        <div className="px-4 py-4" aria-live="polite">
          {/* Clean 2-Column Primary Signal Callout */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
            {/* Left: BIG/SMALL + Pop-up 3D Violet Ball (only when Violet time) + Color */}
            <div className="md:col-span-5 space-y-2 md:pr-4 md:border-r border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-baseline gap-2.5 flex-wrap">
                  <span
                    className={`font-display text-5xl sm:text-6xl font-extrabold tracking-tight leading-none ${
                      prediction?.shouldSkip
                        ? 'text-slate-400 dark:text-slate-500 line-through decoration-2'
                        : prediction?.bs === 'SMALL'
                          ? 'text-sky-600 dark:text-sky-400'
                          : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {prediction ? prediction.bs : '---'}
                  </span>
                  {prediction?.shouldSkip ? (
                    <span className="px-2 py-0.5 rounded-md border border-rose-500/40 bg-rose-500/10 font-mono text-xs font-bold text-rose-700 dark:text-rose-300 uppercase">
                      NO BET · 0৳
                    </span>
                  ) : (
                    <span className="font-mono text-sm font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
                      {prediction ? `${prediction.confidence}%` : '--%'}
                    </span>
                  )}
                </div>

                {prediction?.violetSniper.active && (
                  <div
                    title={`Violet ${prediction.violetSniper.tier} (${prediction.violetSniper.score}%) · Play Violet / #${prediction.violetSniper.targetDigit} · ${prediction.violetSniper.reasons.join(', ')}`}
                    className={`inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl border shrink-0 ${
                      prediction.violetSniper.tier === 'LOCK'
                        ? 'border-violet-500/70 bg-violet-600/20 shadow-[0_0_18px_rgba(139,92,246,0.32)]'
                        : 'border-violet-500/45 bg-violet-500/12 shadow-[0_0_12px_rgba(139,92,246,0.2)]'
                    }`}
                  >
                    <span className="rounded-full ring-2 ring-violet-400/90 shadow-[0_0_12px_rgba(168,85,247,0.55)]">
                      <NumberBall num={prediction.violetSniper.targetDigit} size="lg" />
                    </span>
                    <div className="leading-tight font-mono">
                      <p className="text-[11px] font-extrabold uppercase tracking-wide text-violet-700 dark:text-violet-200">
                        {prediction.violetSniper.tier === 'LOCK' ? 'VIOLET LOCK' : 'PLAY VIOLET'}
                      </p>
                      <p className="text-xs font-extrabold text-slate-900 dark:text-white tabular-nums mt-0.5">
                        #{prediction.violetSniper.targetDigit} · {prediction.violetSniper.score}%
                      </p>
                      <p className="text-[9.5px] font-semibold text-violet-700/90 dark:text-violet-300/90">
                        {prediction.violetSniper.targetDigit === 0 ? 'Red+Violet' : 'Green+Violet'}
                      </p>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <span
                  className={`h-4 w-4 rounded-full shrink-0 ${
                    prediction?.color === 'GREEN'
                      ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.55)]'
                      : prediction?.color === 'RED'
                        ? 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.55)]'
                        : prediction?.color === 'VIOLET+GREEN'
                          ? 'bg-emerald-500 ring-2 ring-violet-500 shadow-[0_0_8px_rgba(139,92,246,0.55)]'
                          : prediction?.color === 'VIOLET+RED'
                            ? 'bg-rose-500 ring-2 ring-violet-500 shadow-[0_0_8px_rgba(139,92,246,0.55)]'
                            : colorIndicatorClass
                  }`}
                  aria-hidden="true"
                />
                <div className="flex items-baseline gap-2 flex-wrap">
                  <span
                    className={`font-display text-xl sm:text-2xl font-extrabold tracking-tight uppercase leading-none ${
                      prediction?.shouldSkip
                        ? 'text-slate-400 dark:text-slate-500'
                        : colorTextClass
                    }`}
                  >
                    {prediction ? prediction.colorLabel : 'WAITING'}
                  </span>
                  <span
                    className={`font-mono text-sm font-semibold tabular-nums ${
                      prediction?.shouldSkip
                        ? 'text-slate-400 dark:text-slate-500'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {prediction ? `${prediction.colorEngine.confidence}%` : '--%'}
                  </span>
                </div>
              </div>

              {prediction?.jackpotFocus.active && !prediction.shouldSkip && (
                <div className="pt-0.5">
                  <span
                    title={prediction.jackpotFocus.reason}
                    className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold px-2 py-0.5 rounded-md border border-amber-500/35 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                  >
                    ★ {prediction.jackpotFocus.label}
                  </span>
                </div>
              )}
            </div>

            {/* Right: 3 Same-Side 3D WinGo Number Balls */}
            <div className="md:col-span-7 space-y-2.5">
              {prediction && (
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md font-mono text-[11px] font-bold tracking-tight ${
                      prediction.numberPlayAdvice.action === 'PLAY'
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35'
                        : 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/25'
                    }`}
                  >
                    <span>{prediction.numberPlayAdvice.label}</span>
                  </span>
                </div>
              )}

              <div
                className={`grid grid-cols-3 gap-2 sm:gap-3 transition-opacity ${
                  prediction?.numberPlayAdvice.action === 'SKIP' ? 'opacity-60' : ''
                }`}
              >
                <div className="flex flex-col sm:flex-row items-center text-center sm:text-left gap-2 sm:gap-2.5">
                  {prediction ? (
                    <NumberBall num={prediction.mainNum} size="lg" />
                  ) : (
                    <div className="h-14 w-14 rounded-full bg-slate-200 dark:bg-slate-800 animate-pulse shrink-0" />
                  )}
                  <div className="min-w-0">
                    <p className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                      Primary
                    </p>
                    <p className="font-display text-sm font-extrabold text-slate-950 dark:text-white truncate">
                      {prediction ? `#${prediction.mainNum}` : '--'}
                    </p>
                    <p className="text-[10.5px] text-slate-600 dark:text-slate-400 truncate">
                      {prediction ? getNumberColorMeta(prediction.mainNum).label : '--'}
                    </p>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-center text-center sm:text-left gap-2 sm:gap-2.5 pl-2 sm:pl-3 border-l border-slate-200 dark:border-slate-800">
                  {prediction ? (
                    <NumberBall num={prediction.oppNum} size="lg" />
                  ) : (
                    <div className="h-14 w-14 rounded-full bg-slate-200 dark:bg-slate-800 animate-pulse shrink-0" />
                  )}
                  <div className="min-w-0">
                    <p className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                      2nd Number
                    </p>
                    <p className="font-display text-sm font-extrabold text-slate-950 dark:text-white truncate">
                      {prediction ? `#${prediction.oppNum}` : '--'}
                    </p>
                    <p className="text-[10.5px] text-slate-600 dark:text-slate-400 truncate">
                      {prediction ? getNumberColorMeta(prediction.oppNum).label : '--'}
                    </p>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-center text-center sm:text-left gap-2 sm:gap-2.5 pl-2 sm:pl-3 border-l border-slate-200 dark:border-slate-800">
                  {prediction ? (
                    <NumberBall num={prediction.thirdNum} size="lg" />
                  ) : (
                    <div className="h-14 w-14 rounded-full bg-slate-200 dark:bg-slate-800 animate-pulse shrink-0" />
                  )}
                  <div className="min-w-0">
                    <p className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                      3rd Number
                    </p>
                    <p className="font-display text-sm font-extrabold text-slate-950 dark:text-white truncate">
                      {prediction ? `#${prediction.thirdNum}` : '--'}
                    </p>
                    <p className="text-[10.5px] text-slate-600 dark:text-slate-400 truncate">
                      {prediction ? getNumberColorMeta(prediction.thirdNum).label : '--'}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Recent Live Draws + Latest Evaluated Signal Strip (Directly Above Session KPI Box) */}
      <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0C1019] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2 overflow-x-auto">
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
            Last 10 Draws
          </span>
          <div className="flex items-center gap-1.5">
            {recentDraws.slice(0, 10).map((item) => {
              const n = parseInt(item.number, 10);
              return <NumberBall key={item.issueNumber} num={Number.isNaN(n) ? 0 : n} size="sm" />;
            })}
          </div>
        </div>

        {latestResult && latestResult.drawNum !== null && (
          <div className="flex items-center gap-2.5 text-xs whitespace-nowrap shrink-0">
            <span className="text-slate-500 dark:text-slate-400">Previous:</span>
            <span className="font-mono font-medium text-slate-700 dark:text-slate-300 tabular-nums">
              {latestResult.shortP}
            </span>
            <NumberBall num={latestResult.drawNum} size="sm" />
            <span
              className={`font-semibold ${
                latestResult.status === 'WIN_JACK'
                  ? 'text-amber-600 dark:text-amber-400'
                  : latestResult.status === 'WIN'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {latestResult.status === 'WIN_JACK'
                ? 'Jackpot Win'
                : latestResult.status === 'WIN'
                  ? 'Win'
                  : latestResult.status === 'LOSS_JACK'
                    ? 'Jackpot Loss'
                    : 'Loss'}
            </span>
          </div>
        )}
      </div>
      </section>

      {/* SEPARATE BOX: Signal Breakdown, Details, Engine Controls & Sentiment (Directly Above Session KPI Box) */}
      <section
        aria-label="Signal details and controls"
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] overflow-hidden"
      >
        {!isSessionLocked && (
          <div className="px-4 py-3 space-y-2.5">
            {/* Moved Signal Insights: Status, Color AI Pattern, Violet Info, Jackpot Focus & Number Reason */}
            {prediction && (
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[11.5px]">
                <span className="font-medium text-slate-500 dark:text-slate-400">
                  {prediction.shouldSkip
                    ? prediction.skipReason || 'Market Paused · NO BET (0৳)'
                    : prediction.isRecoveryShot
                      ? 'Recovery Shot · Filtered Signal'
                      : safeSkipEnabled
                        ? 'Good Market · PLAY'
                        : 'Primary Prediction'}
                </span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                <span className="font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                  Color AI: {prediction.colorEngine.confidence}% · {prediction.colorEngine.patternLabel} (12D{' '}
                  {prediction.colorEngine.recentAccuracy}%)
                </span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {prediction.numberPlayAdvice.reason}
                </span>

                {prediction.violetSniper.active ? (
                  <span className="font-mono text-[10.5px] font-bold px-2 py-0.5 rounded border border-violet-500/35 bg-violet-500/10 text-violet-700 dark:text-violet-300">
                    ◆ {prediction.violetSniper.tier === 'LOCK' ? 'VIOLET LOCK' : 'VIOLET SNIPER'} #{prediction.violetSniper.targetDigit} ({prediction.violetSniper.targetDigit === 0 ? 'Red+V' : 'Grn+V'} · {prediction.violetSniper.score}%) · {prediction.violetSniper.summary}
                  </span>
                ) : prediction.violetSniper.tier === 'WATCH' ? (
                  <span className="font-mono text-[10.5px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800/90 text-violet-700 dark:text-violet-300">
                    Violet Watch · #{prediction.violetSniper.targetDigit} · {prediction.violetSniper.summary}
                  </span>
                ) : prediction.violetRadar.active ? (
                  <span className="font-mono text-[10.5px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800/90 text-violet-700 dark:text-violet-300">
                    {prediction.violetRadar.label}
                  </span>
                ) : null}
              </div>
            )}

            {/* Transparent Logic Summary Line */}
            {prediction && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-slate-600 dark:text-slate-400">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                    Khata {prediction.notebook.pairKey} = {prediction.notebook.exactSide}
                  </span>
                {prediction.notebook.isCircledAnchor && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-violet-700 dark:text-violet-300">
                      Circled Anchor
                    </span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span>Pattern: {prediction.pattern.patCat}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">
                  {prediction.fusion.analyzedDraws}D{' '}
                  {prediction.fusion.mode === 'FUSION' ? 'Fusion' : 'Manual'} ({prediction.agreementCount}/3)
                </span>
                <span aria-hidden="true">·</span>
                <span>Lead: {ENGINE_META[prediction.engineUsed].name}</span>
              </div>

              <button
                type="button"
                onClick={() => setShowMatrix((prev) => !prev)}
                aria-expanded={showMatrix}
                className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400 hover:underline underline-offset-4 cursor-pointer whitespace-nowrap"
              >
                <span>{showMatrix ? 'Hide Matrix' : 'Inspect Matrix'}</span>
                {showMatrix ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          )}

          {/* Optional Interactive 10x10 Notebook Matrix Inspector */}
          {showMatrix && prediction && (
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
                <span>
                  100-Cell Notebook Reference (Columns = Top Draw, Rows = Bottom Draw)
                </span>
                <span className="font-mono font-semibold text-amber-700 dark:text-amber-400">
                  Highlighted: {prediction.notebook.pairKey} → {prediction.notebook.exactSide}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-center font-mono text-xs tabular-nums">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <th scope="col" className="py-1.5 px-1.5 text-left font-medium">
                        B\T
                      </th>
                      {MATRIX_DIGITS.map((top) => (
                        <th key={top} scope="col" className="py-1.5 px-1.5 font-semibold">
                          {top}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                    {MATRIX_DIGITS.map((bottom) => (
                      <tr key={bottom}>
                        <th
                          scope="row"
                          className="py-1.5 px-1.5 text-left font-semibold text-slate-500 dark:text-slate-400"
                        >
                          {bottom}
                        </th>
                        {MATRIX_DIGITS.map((top) => {
                          const key = `${top}/${bottom}`;
                          const val = NOTEBOOK_MATRIX_BS[key];
                          const isCurrent = key === prediction.notebook.pairKey;
                          const isAnchor = NOTEBOOK_CIRCLED_ANCHORS.has(key);
                          return (
                            <td
                              key={key}
                              title={`${key} = ${val === 'B' ? 'BIG' : 'SMALL'}${isAnchor ? ' (Circled Anchor)' : ''}`}
                              className={`py-1.5 px-1.5 rounded-sm ${
                                isCurrent
                                  ? 'bg-amber-500 text-slate-950 font-bold'
                                  : isAnchor
                                    ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300 font-semibold'
                                    : val === 'B'
                                      ? 'text-amber-700 dark:text-amber-400/90'
                                      : 'text-sky-700 dark:text-sky-400/90'
                              }`}
                            >
                              {val}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Engine, Timeframe & Auto-Pilot Controls */}
          <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            {/* Timeframe Switcher */}
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Game timeframe with live market comparator"
                className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800"
              >
                {(['30S', '1M'] as Timeframe[]).map((tfOption) => {
                  const isCurrent = timeframe === tfOption;
                  const marketInfo = isCurrent
                    ? prediction?.marketHealth ?? null
                    : otherMarket?.tf === tfOption
                      ? otherMarket
                      : null;
                  const statusTone =
                    marketInfo?.status === 'GOOD'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : marketInfo?.status === 'CAUTION'
                        ? 'text-amber-700 dark:text-amber-400'
                        : marketInfo?.status === 'BAD'
                          ? 'text-rose-700 dark:text-rose-400'
                          : 'text-slate-400';

                  return (
                    <button
                      key={tfOption}
                      type="button"
                      onClick={() => onChangeTimeframe(tfOption)}
                      aria-pressed={isCurrent}
                      className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        isCurrent
                          ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {tfOption === '30S' ? (
                        <Zap className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                      ) : (
                        <Clock className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                      )}
                      <span>{tfOption === '30S' ? '30s' : '1m'}</span>
                      {marketInfo && (
                        <span className={`font-mono text-[10.5px] font-bold tabular-nums ${statusTone}`}>
                          {marketInfo.status === 'GOOD'
                            ? 'Good'
                            : marketInfo.status === 'CAUTION'
                              ? 'Caut'
                              : 'Bad'}{' '}
                          {marketInfo.score}%
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={onToggleAutoPilot}
                aria-pressed={isAutoPilot}
                className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  isAutoPilot
                    ? 'border-amber-500/60 bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{isAutoPilot ? 'Auto-Pilot: On' : 'Auto-Pilot: Off'}</span>
              </button>

              <button
                type="button"
                onClick={onToggleSafeSkip}
                aria-pressed={safeSkipEnabled}
                title={
                  safeSkipEnabled
                    ? 'Bad Market Guard ON: BAD MARKET pauses with NO BET (0৳) · GOOD & CAUTION play live'
                    : 'Bad Market Guard OFF: Direct Live Play — all rounds play live'
                }
                className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  safeSkipEnabled
                    ? 'border-emerald-500/60 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{safeSkipEnabled ? 'Bad Guard: On' : 'Bad Guard: Off'}</span>
              </button>

              <button
                type="button"
                onClick={onToggleStepCapS4}
                aria-pressed={stepCapS4Enabled}
                title={
                  stepCapS4Enabled
                    ? 'S4 Safe Cap ON: Max 4 steps (auto-resets to S1 after S4 — blocks S5/S6 wipeouts)'
                    : 'S4 Safe Cap OFF: Full step ladder active (including S5/S6)'
                }
                className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  stepCapS4Enabled
                    ? 'border-sky-500/60 bg-sky-50 dark:bg-sky-500/10 text-sky-800 dark:text-sky-300'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{stepCapS4Enabled ? 'S4 Cap: On' : 'S4 Cap: Off'}</span>
              </button>
            </div>

            {/* Sub-Engine Tabs with Live Recency-Weighted Hit Rates & Cold Cutoff */}
            <div
              role="group"
              aria-label="Prediction engine selection"
              className="inline-flex flex-wrap p-0.5 rounded-lg bg-slate-100 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800 gap-0.5"
            >
              {(['S1', 'S2', 'S3'] as ServerEngine[]).map((eng) => {
                const isActive = (isAutoPilot ? prediction?.engineUsed : selectedEngine) === eng;
                const score = prediction?.engineScores.find((s) => s.engine === eng);
                const isInverted = Boolean(score?.inverted);
                const engSide =
                  eng === 'S1'
                    ? prediction?.fusion.s1Side
                    : eng === 'S2'
                      ? prediction?.fusion.s2Side
                      : prediction?.fusion.s3Side;
                const displayPct = score
                  ? isAutoPilot
                    ? score.alignedAccuracy
                    : score.recentAccuracy
                  : undefined;
                return (
                  <button
                    key={eng}
                    type="button"
                    onClick={() => onSelectEngine(eng)}
                    aria-pressed={isActive}
                    title={`${ENGINE_META[eng].name} · ${ENGINE_META[eng].subtitle}${score ? ` · ${isInverted ? `Auto-Mirror ↻ ${score.alignedAccuracy}% (raw ${score.recentAccuracy}%)` : `Recent ${score.recentAccuracy}% (20D: ${score.accuracy}%)`}` : ''}`}
                    className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      isActive
                        ? 'bg-amber-500 text-slate-950 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <span>
                      {ENGINE_META[eng].name}
                      {isInverted ? '↻' : ''}
                    </span>
                    {engSide && (
                      <span
                        className={`font-mono text-[10px] font-bold ${
                          isActive
                            ? 'text-slate-950'
                            : engSide === 'BIG'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-sky-600 dark:text-sky-400'
                        }`}
                      >
                        {engSide === 'BIG' ? 'B' : 'S'}
                      </span>
                    )}
                    {score && score.total > 0 && displayPct !== undefined && (
                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          isActive
                            ? 'text-slate-900/80'
                            : isInverted
                              ? 'text-violet-600 dark:text-violet-400'
                              : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {displayPct}%
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Compact Market Sentiment Trend Strip */}
      {sentiment && (
        <div
          aria-label="Market sentiment trend"
          className="px-4 py-1.5 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px]"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
              Sentiment ({sentiment.sampleCount}D)
            </span>
            <span className="font-mono font-semibold text-amber-600 dark:text-amber-400 tabular-nums whitespace-nowrap">
              BIG {sentiment.bigPct}%
            </span>
            <div
              className="h-1.5 w-24 sm:w-32 rounded-full overflow-hidden flex bg-slate-200 dark:bg-slate-800 shrink-0"
              role="img"
              aria-label={`BIG ${sentiment.bigPct} percent versus SMALL ${sentiment.smallPct} percent`}
            >
              <div
                className="h-full bg-amber-500 transition-all duration-300"
                style={{ width: `${sentiment.bigPct}%` }}
              />
              <div
                className="h-full bg-sky-500 transition-all duration-300"
                style={{ width: `${sentiment.smallPct}%` }}
              />
            </div>
            <span className="font-mono font-semibold text-sky-600 dark:text-sky-400 tabular-nums whitespace-nowrap">
              {sentiment.smallPct}% SMALL
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
            <span className="text-emerald-700 dark:text-emerald-400 font-medium">
              Green {sentiment.greenPct}%
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span className="text-rose-600 dark:text-rose-400 font-medium">
              Red {sentiment.redPct}%
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span className="text-violet-700 dark:text-violet-300 font-medium">
              Violet {sentiment.violetPct}%
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              {sentiment.regime}
            </span>
          </div>
        </div>
      )}
      </section>

      {/* SESSION KPI BOX (Win / Jackpot / Lose / P&L) */}
      {kpiSlot}
    </div>
  );
}
