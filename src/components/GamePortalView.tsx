import { type CSSProperties, memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  Calculator,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Cpu,
  ExternalLink,
  Flame,
  Globe,
  History,
  Mic,
  MicOff,
  Minus,
  PauseCircle,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Trophy,
  XCircle,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  ActivePrediction,
  ApiConnectionState,
  HistoryFilter,
  LotteryDrawItem,
  MarketCompareSummary,
  NavTab,
  PredictionRecord,
  RecordStatus,
  ServerEngine,
  SessionStats,
  SiteKey,
  Timeframe,
} from '../types/signal';
import {
  ENGINE_META,
  computeMarketSentiment,
  formatBdt,
  getPredictedColorDisplay,
} from '../lib/predictionEngine';
import { formatBdRecordTime } from '../lib/bdTime';
import { NumberBall } from './NumberBall';

interface GamePortalViewProps {
  site: SiteKey;
  onChangeSite: (site: SiteKey) => void;
  prediction: ActivePrediction | null;
  remainingSeconds: number;
  nowMs?: number;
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
  records: PredictionRecord[];
  stats: SessionStats;
  consecutiveLosses: number;
  maxStreak: number;
  nextBet: number;
  currentStepNumber: number;
  totalSteps: number;
  sessionPnL: number;
  lockReason: 'profit' | 'loss' | 'streak' | null;
  onUnlockSession: () => void;
  effectsEnabled: boolean;
  onToggleEffects: () => void;
  onPreviewEffect: (type: Exclude<RecordStatus, 'WAIT' | 'SKIP'>) => void;
  onChangeTimeframe: (tf: Timeframe) => void;
  onSelectEngine: (eng: ServerEngine) => void;
  onToggleAutoPilot: () => void;
  onToggleSafeSkip: () => void;
  onToggleStepCapS4: () => void;
  onToggleVoice: () => void;
  onCopySignal: () => void;
  onRecalculate: () => void;
  onRefresh: () => void;
  onClearHistory: () => void;
  onAdjustStep: (delta: number) => void;
  onNavigateTab: (tab: NavTab) => void;
}

const SITE_URLS: Record<SiteKey, { label: string; url: string }> = {
  hgnice: {
    label: 'HGNICE',
    url: 'https://hgnice.bet/#/register?invitationCode=31465449922',
  },
  dkwin: {
    label: 'DKWIN',
    url: 'https://dkwin0.com/#/register?invitationCode=25862575287',
  },
};

type FrameHeightPreset = 'sm' | 'md' | 'lg' | 'full';

const HEIGHT_PRESETS: Record<FrameHeightPreset, { label: string; cls: string }> = {
  sm: { label: 'S', cls: 'h-[400px] sm:h-[500px] lg:h-[580px]' },
  md: { label: 'M', cls: 'h-[460px] sm:h-[600px] lg:h-[700px]' },
  lg: { label: 'L', cls: 'h-[520px] sm:h-[700px] lg:h-[820px]' },
  full: {
    label: 'Full',
    cls: 'h-[calc(100dvh-var(--portal-mobile-offset,198px))] min-h-[420px] lg:h-full lg:min-h-0',
  },
};

const HISTORY_FILTERS: { id: HistoryFilter; label: string }[] = [
  { id: 'ALL', label: 'All' },
  { id: 'WIN', label: 'Win' },
  { id: 'JACKPOT', label: 'Jackpot' },
  { id: 'LOSS', label: 'Loss' },
];

interface PersistentGameIframeProps {
  title: string;
  src: string;
  zoomPct: number;
}

/**
 * Memoized iframe wrapper: only updates if the user explicitly changes
 * the game site (HGNICE <-> DKWIN) or zoom percentage.
 * Completely immune to 1-second timer ticks, prediction updates, and sidebar minimize/expand.
 */
const PersistentGameIframe = memo(function PersistentGameIframe({
  title,
  src,
  zoomPct,
}: PersistentGameIframeProps) {
  const scaleFactor = zoomPct / 100;
  const inverseDimensionPct = `${100 / scaleFactor}%`;

  return (
    <iframe
      title={title}
      src={src}
      style={{
        width: inverseDimensionPct,
        height: inverseDimensionPct,
        transform: `scale(${scaleFactor})`,
        transformOrigin: 'top left',
      }}
      className="border-0 block"
    />
  );
});

export function GamePortalView({
  site,
  onChangeSite,
  prediction,
  remainingSeconds,
  nowMs,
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
  records,
  stats,
  consecutiveLosses,
  maxStreak,
  nextBet,
  currentStepNumber,
  totalSteps,
  sessionPnL,
  lockReason,
  onUnlockSession,
  effectsEnabled,
  onToggleEffects,
  onPreviewEffect,
  onChangeTimeframe,
  onSelectEngine,
  onToggleAutoPilot,
  onToggleSafeSkip,
  onToggleStepCapS4,
  onToggleVoice,
  onCopySignal,
  onRecalculate,
  onRefresh,
  onClearHistory,
  onAdjustStep,
  onNavigateTab,
}: GamePortalViewProps) {
  // Balanced default width (410px) so Center game portal + Left & Right panels fit cleanly in one single window
  const [frameWidthPx, setFrameWidthPx] = useState<number>(410);
  const [heightPreset, setHeightPreset] = useState<FrameHeightPreset>('full');
  const [zoomPct, setZoomPct] = useState<number>(100);
  const [histFilter, setHistFilter] = useState<HistoryFilter>('ALL');
  const [histQuery, setHistQuery] = useState<string>('');
  const [copiedJustNow, setCopiedJustNow] = useState(false);
  const mobileStickyBarRef = useRef<HTMLDivElement | null>(null);
  const [mobileTopOffsetPx, setMobileTopOffsetPx] = useState<number>(198);

  useEffect(() => {
    const el = mobileStickyBarRef.current;
    if (!el) return;

    const measure = () => {
      const h = el.getBoundingClientRect().height;
      if (h > 0) {
        // 44px sticky header (h-11) + sticky bar height + 2px mb-0.5 + 2px frame border + 6px clean bottom margin
        setMobileTopOffsetPx(Math.ceil(h) + 54);
      }
    };

    measure();
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(el);
    window.addEventListener('resize', measure);

    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  const handleCopyClick = () => {
    onCopySignal();
    setCopiedJustNow(true);
    window.setTimeout(() => setCopiedJustNow(false), 1800);
  };

  const isLiveConnected = isNetworkOnline && apiState === 'online';
  const isSyncing = isNetworkOnline && apiState === 'loading';
  const feedStatusLabel = !isNetworkOnline
    ? 'Net Issue'
    : apiState === 'online'
      ? 'Live Feed'
      : apiState === 'loading'
        ? 'Syncing'
        : 'Net Issue';

  const current = SITE_URLS[site];
  const totalSeconds = timeframe === '1M' ? 60 : 30;
  const progressRatio = Math.max(0, Math.min(1, remainingSeconds / totalSeconds));
  const formattedTimer = `00:${String(remainingSeconds).padStart(2, '0')}s`;
  const activeBdTime = prediction ? formatBdRecordTime(prediction.period, undefined, nowMs) : null;

  const colorTextClass =
    prediction?.color === 'GREEN'
      ? 'text-emerald-700 dark:text-emerald-400'
      : prediction?.color === 'RED'
        ? 'text-rose-700 dark:text-rose-400'
        : 'text-violet-700 dark:text-violet-300';

  const totalEvaluated = stats.win + stats.loss;
  const winRate = totalEvaluated > 0 ? Math.round((stats.win / totalEvaluated) * 100) : 0;

  const completedRecords = useMemo(
    () => records.filter((r) => r.status !== 'WAIT'),
    [records]
  );

  const sentiment = useMemo(() => computeMarketSentiment(recentDraws, 10), [recentDraws]);

  const filteredHistory = useMemo(() => {
    const q = histQuery.trim().toLowerCase();
    return completedRecords.filter((r) => {
      if (histFilter === 'WIN' && r.status !== 'WIN' && r.status !== 'WIN_JACK') return false;
      if (histFilter === 'JACKPOT' && r.status !== 'WIN_JACK' && r.status !== 'LOSS_JACK') return false;
      if (histFilter === 'LOSS' && r.status !== 'LOSS' && r.status !== 'LOSS_JACK') return false;
      if (q) {
        return (
          r.period.toLowerCase().includes(q) ||
          r.shortP.toLowerCase().includes(q) ||
          r.bs.toLowerCase().includes(q) ||
          formatBdRecordTime(r.period, r.timestamp, nowMs).full.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [completedRecords, histFilter, histQuery, nowMs]);

  const adjustWidth = (delta: number) => {
    setFrameWidthPx((prev) => Math.max(360, Math.min(760, prev + delta)));
  };

  const adjustZoom = (delta: number) => {
    setZoomPct((prev) => Math.max(50, Math.min(100, prev + delta)));
  };

  return (
    <section
      aria-label="Game portal workspace with controls on the left and prediction history on the right"
      style={
        {
          '--portal-mobile-offset': `${mobileTopOffsetPx}px`,
          '--portal-frame-w': `${frameWidthPx}px`,
        } as CSSProperties
      }
      className="w-full lg:h-full lg:flex lg:flex-col"
    >
      {/* Desktop Slim Seconds Countdown Bar (directly under navbar across Game Portal) */}
      <div
        className="hidden lg:block mb-1.5 h-[3px] w-full rounded-full bg-slate-200/80 dark:bg-slate-800/90 overflow-hidden shrink-0"
        aria-hidden="true"
      >
        <div
          className={`h-full w-full origin-left transition-transform duration-700 ease-linear ${
            remainingSeconds <= 5 ? 'bg-rose-500' : 'bg-amber-500'
          }`}
          style={{ transform: `scaleX(${progressRatio})` }}
        />
      </div>

      {/* Mobile & Tablet Sticky Ultra-Slim Live Signal Bar (< lg screens, pinned below h-11 navbar) */}
      <div
        ref={mobileStickyBarRef}
        className="lg:hidden sticky top-11 z-20 -mx-2 sm:-mx-2.5 px-2 sm:px-2.5 -mt-1.5 pt-0.5 pb-1 mb-0.5 bg-slate-50/95 dark:bg-[#090C12]/95 backdrop-blur-sm"
      >
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] overflow-hidden shadow-sm">
          {/* TOP SECTION: Micro Metrics & Engine Votes (Ultra-compact 2 aligned lines) */}
          <div className="px-2 py-[2px] space-y-[2px]">
            {/* Row 1: Khata | Trend | P&L | Next Bet | Loss */}
            <div className="flex items-center justify-between gap-1 text-[8px] sm:text-[8.5px] leading-none font-mono tabular-nums whitespace-nowrap overflow-hidden">
              {prediction && (
                <span className="inline-flex items-center gap-0.5 min-w-0 shrink">
                  <span className="font-sans text-slate-500 dark:text-slate-400 shrink-0">Khata</span>
                  <strong className="text-slate-800 dark:text-slate-200 truncate">
                    {prediction.notebook.pairKey}=
                    <span
                      className={
                        prediction.notebook.exactSide === 'SMALL'
                          ? 'text-sky-600 dark:text-sky-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }
                    >
                      {prediction.notebook.exactSide}
                    </span>
                  </strong>
                </span>
              )}

              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700 shrink-0">
                |
              </span>

              {prediction && (
                <span className="inline-flex items-center gap-0.5 min-w-0 shrink">
                  <span className="font-sans text-slate-500 dark:text-slate-400 shrink-0">Trend</span>
                  <strong className="font-sans font-semibold text-violet-700 dark:text-violet-400 truncate max-w-[68px] sm:max-w-[96px]">
                    {prediction.pattern.patCat}
                  </strong>
                </span>
              )}

              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700 shrink-0">
                |
              </span>

              <span className="inline-flex items-center gap-0.5 shrink-0">
                <span className="font-sans text-slate-500 dark:text-slate-400">P&amp;L</span>
                <strong
                  className={
                    sessionPnL >= 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-rose-700 dark:text-rose-400'
                  }
                >
                  {sessionPnL >= 0 ? '+' : ''}
                  {formatBdt(sessionPnL)}৳
                </strong>
              </span>

              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700 shrink-0">
                |
              </span>

              <span className="inline-flex items-center gap-0.5 shrink-0">
                <Flame className="h-2 w-2 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                <span className="font-sans text-slate-500 dark:text-slate-400">
                  S{currentStepNumber}
                </span>
                <strong className="text-amber-700 dark:text-amber-400">{nextBet}৳</strong>
              </span>

              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700 shrink-0">
                |
              </span>

              <span className="inline-flex items-center gap-0.5 shrink-0">
                <span className="font-sans text-slate-500 dark:text-slate-400">Loss</span>
                <strong className="text-slate-800 dark:text-slate-200">
                  {consecutiveLosses}/{maxStreak}
                </strong>
              </span>
            </div>

            {/* Row 2: Engine Votes (Left) & Status / Radar / Market Health (Right) */}
            {prediction && (
              <div className="flex items-center justify-between gap-1.5 text-[7.5px] sm:text-[8px] leading-none font-mono tabular-nums whitespace-nowrap overflow-hidden">
                <div className="flex items-center gap-1 shrink-0">
                  {(['S1', 'S2', 'S3'] as ServerEngine[]).map((eng, idx) => {
                    const scoreObj = prediction.engineScores.find((e) => e.engine === eng);
                    const vote =
                      eng === 'S1'
                        ? prediction.fusion.s1Side
                        : eng === 'S2'
                          ? prediction.fusion.s2Side
                          : prediction.fusion.s3Side;
                    const pct = scoreObj
                      ? isAutoPilot
                        ? scoreObj.alignedAccuracy
                        : scoreObj.recentAccuracy
                      : 50;
                    const isLead = (isAutoPilot ? prediction.engineUsed : selectedEngine) === eng;
                    return (
                      <span key={eng} className="inline-flex items-center gap-1">
                        {idx > 0 && (
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                            ·
                          </span>
                        )}
                        <span
                          className={`inline-flex items-center gap-0.5 ${
                            isLead
                              ? 'font-bold text-slate-950 dark:text-white'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          <span>
                            {eng}
                            {scoreObj?.inverted ? '↻' : ''}
                          </span>
                          <span
                            className={
                              vote === 'BIG'
                                ? 'font-bold text-amber-600 dark:text-amber-400'
                                : 'font-bold text-sky-600 dark:text-sky-400'
                            }
                          >
                            {vote === 'BIG' ? 'B' : 'S'}
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">{pct}%</span>
                        </span>
                      </span>
                    );
                  })}
                </div>

                <div className="flex items-center justify-end gap-1.5 font-sans min-w-0 truncate">
                  {prediction.isStrongSignal && !prediction.shouldSkip && (
                    <span className="font-bold text-emerald-600 dark:text-emerald-400 shrink-0">
                      ★Strong
                    </span>
                  )}
                  {prediction.isRecoveryShot && (
                    <span className="font-bold text-amber-600 dark:text-amber-400 shrink-0">
                      Recov
                    </span>
                  )}
                  {prediction.violetSniper.active ? (
                    <span
                      title={`Violet ${prediction.violetSniper.tier} (${prediction.violetSniper.score}%) · #${prediction.violetSniper.targetDigit} · ${prediction.violetSniper.summary}`}
                      className="font-bold text-violet-600 dark:text-violet-300 shrink-0"
                    >
                      ◆V-{prediction.violetSniper.tier} #{prediction.violetSniper.targetDigit}
                    </span>
                  ) : prediction.violetSniper.tier === 'WATCH' ? (
                    <span className="font-semibold text-violet-600/80 dark:text-violet-400/90 shrink-0">
                      V-Watch #{prediction.violetSniper.targetDigit}
                    </span>
                  ) : prediction.violetRadar.active ? (
                    <span className="font-semibold text-violet-600 dark:text-violet-400 shrink-0">
                      {prediction.violetRadar.label}
                    </span>
                  ) : null}
                  {prediction.jackpotFocus.active && !prediction.shouldSkip && (
                    <span
                      title={prediction.jackpotFocus.reason}
                      className="hidden sm:inline font-bold text-amber-600 dark:text-amber-400 truncate"
                    >
                      ★{prediction.jackpotFocus.label}
                    </span>
                  )}
                  <span
                    title={prediction.marketHealth.reason}
                    className={`inline-flex items-center gap-0.5 font-bold shrink-0 ${
                      prediction.marketHealth.status === 'GOOD'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : prediction.marketHealth.status === 'CAUTION'
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                        prediction.marketHealth.status === 'GOOD'
                          ? 'bg-emerald-500'
                          : prediction.marketHealth.status === 'CAUTION'
                            ? 'bg-amber-500'
                            : 'bg-rose-500 animate-pulse'
                      }`}
                    />
                    {prediction.marketHealth.status === 'GOOD'
                      ? `Mkt ${prediction.marketHealth.score}%`
                      : prediction.marketHealth.status === 'CAUTION'
                        ? 'Caution'
                        : 'BAD MKT'}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Ultra-Slim Seconds Countdown Loading Bar separating Top Info & Bottom Primary Signal */}
          <div
            className="h-[2px] w-full bg-slate-200/80 dark:bg-slate-800/90 overflow-hidden"
            aria-hidden="true"
          >
            <div
              className={`h-full w-full origin-left transition-transform duration-700 ease-linear ${
                remainingSeconds <= 5 ? 'bg-rose-500' : 'bg-amber-500'
              }`}
              style={{ transform: `scaleX(${progressRatio})` }}
            />
          </div>

          {/* BOTTOM SECTION: Prominent BIG/SMALL + Large Number Balls + Micro Sentiment & Live Timer */}
          <div className="px-2 py-[3px] space-y-[2px]">
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-2 min-w-0">
                {lockReason ? (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <div className="flex flex-col justify-center">
                      <span
                        className={`font-display text-[15px] font-extrabold tracking-tight leading-none ${
                          lockReason === 'profit'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {lockReason === 'profit' ? 'TP LOCKED' : 'SL LOCKED'}
                      </span>
                      <span className="mt-[1px] text-[8px] font-semibold leading-none text-slate-500 dark:text-slate-400">
                        Signals paused
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={onUnlockSession}
                      className="h-5 px-2 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-display text-[9px] font-bold cursor-pointer shrink-0"
                    >
                      New Session
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-col justify-center shrink-0">
                      <span
                        className={`font-display text-[20px] sm:text-[22px] font-black tracking-tight leading-[0.95] ${
                          prediction?.shouldSkip
                            ? 'text-slate-400 dark:text-slate-500 line-through'
                            : prediction?.bs === 'SMALL'
                              ? 'text-sky-600 dark:text-sky-400'
                              : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {prediction ? prediction.bs : '---'}
                      </span>
                      <span
                        className={`mt-[1px] inline-flex items-center gap-1 text-[8.5px] sm:text-[9px] font-bold uppercase tracking-tight leading-none truncate max-w-[92px] ${
                          prediction?.shouldSkip
                            ? 'text-rose-600 dark:text-rose-400'
                            : colorTextClass
                        }`}
                      >
                        {!prediction?.shouldSkip && prediction && (
                          <span
                            aria-hidden="true"
                            className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                              prediction.color === 'GREEN'
                                ? 'bg-emerald-500'
                                : prediction.color === 'RED'
                                  ? 'bg-rose-500'
                                  : prediction.color === 'VIOLET+GREEN'
                                    ? 'bg-emerald-500 ring-1 ring-violet-500'
                                    : 'bg-rose-500 ring-1 ring-violet-500'
                            }`}
                          />
                        )}
                        <span className="truncate">
                          {prediction?.shouldSkip
                            ? 'NO BET · 0৳'
                            : prediction
                              ? prediction.colorLabel
                              : '--'}
                        </span>
                      </span>
                    </div>

                    {prediction && (
                      <div
                        className={`flex items-center gap-1 shrink-0 [&>span]:!h-[31px] [&>span]:!w-[31px] sm:[&>span]:!h-[34px] sm:[&>span]:!w-[34px] ${
                          prediction.shouldSkip ? 'opacity-55' : ''
                        }`}
                      >
                        <NumberBall num={prediction.mainNum} size="md" />
                        <NumberBall num={prediction.oppNum} size="md" />
                      </div>
                    )}
                    {prediction?.violetSniper.active && (
                      <div
                        title={`Violet ${prediction.violetSniper.tier} (${prediction.violetSniper.score}%) · #${prediction.violetSniper.targetDigit} · ${prediction.violetSniper.summary}`}
                        className="flex items-center gap-1 shrink-0 pl-1.5 border-l border-violet-500/35"
                      >
                        <span className="rounded-full ring-2 ring-violet-500/80 shadow-[0_0_8px_rgba(139,92,246,0.45)] [&>span]:!h-[29px] [&>span]:!w-[29px] sm:[&>span]:!h-[32px] sm:[&>span]:!w-[32px]">
                          <NumberBall num={prediction.violetSniper.targetDigit} size="md" />
                        </span>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Center Micro Market Sentiment Bar (fills middle space on >= 440px screens) */}
              {sentiment && (
                <div
                  aria-label="Market sentiment trend"
                  title={`Last ${sentiment.sampleCount} draws · BIG ${sentiment.bigPct}% / SMALL ${sentiment.smallPct}% · Green ${sentiment.greenPct}% / Red ${sentiment.redPct}% · Violet ${sentiment.violetPct}% · ${sentiment.regime}`}
                  className="hidden min-[440px]:flex flex-1 min-w-[78px] max-w-[136px] flex-col justify-center gap-[1.5px] px-0.5"
                >
                  <div className="flex items-center justify-between gap-1 font-mono text-[7.5px] font-bold leading-none tabular-nums">
                    <span className="text-amber-600 dark:text-amber-400">
                      B {sentiment.bigPct}%
                    </span>
                    <span className="text-sky-600 dark:text-sky-400">
                      S {sentiment.smallPct}%
                    </span>
                  </div>
                  <div className="w-full h-[2.5px] rounded-full overflow-hidden flex bg-slate-200 dark:bg-slate-800">
                    <div
                      className="h-full bg-amber-500 transition-all duration-300"
                      style={{ width: `${sentiment.bigPct}%` }}
                    />
                    <div
                      className="h-full bg-sky-500 transition-all duration-300"
                      style={{ width: `${sentiment.smallPct}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-1 font-mono text-[7.5px] font-bold leading-none tabular-nums">
                    <span className="text-emerald-600 dark:text-emerald-400">
                      G{sentiment.greenPct}%
                    </span>
                    <span className="text-rose-600 dark:text-rose-400">
                      R{sentiment.redPct}%
                    </span>
                    <span className="text-violet-600 dark:text-violet-400">
                      V{sentiment.violetPct}%
                    </span>
                  </div>
                </div>
              )}

              {/* Right: Compact Live status, Period & Countdown */}
              <div className="flex flex-col min-[500px]:flex-row items-end min-[500px]:items-center justify-center gap-[2px] min-[500px]:gap-1 font-mono tabular-nums shrink-0">
                <div className="flex items-center gap-1 text-[8px] sm:text-[8.5px] leading-none">
                  <span
                    title={feedStatusLabel}
                    className={`inline-flex items-center gap-0.5 font-sans text-[8px] font-semibold ${
                      isLiveConnected
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : isSyncing
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-rose-700 dark:text-rose-400'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                        isLiveConnected
                          ? 'bg-emerald-500 shadow-[0_0_5px_rgba(16,185,129,0.85)]'
                          : isSyncing
                            ? 'bg-amber-400 animate-pulse'
                            : 'bg-rose-500 shadow-[0_0_5px_rgba(244,63,94,0.85)] animate-pulse'
                      }`}
                    />
                    <span>{isLiveConnected ? 'Live' : isSyncing ? 'Sync' : 'Net'}</span>
                  </span>
                  <span className="font-semibold text-slate-500 dark:text-slate-400">
                    {prediction ? prediction.shortP : '#-----'}
                  </span>
                </div>
                <span
                  className={`px-1.5 py-[2px] rounded bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-[9px] sm:text-[9.5px] font-bold leading-none ${
                    remainingSeconds <= 5
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {formattedTimer}
                </span>
              </div>
            </div>

            {/* Narrow-Phone-Only Micro Single-Line Sentiment Strip (< 440px) */}
            {sentiment && (
              <div
                aria-label="Market sentiment trend"
                title={`Last ${sentiment.sampleCount} draws · BIG ${sentiment.bigPct}% / SMALL ${sentiment.smallPct}% · Green ${sentiment.greenPct}% / Red ${sentiment.redPct}% · Violet ${sentiment.violetPct}% · ${sentiment.regime}`}
                className="min-[440px]:hidden pt-[2px] border-t border-slate-100 dark:border-slate-800/70 flex items-center gap-1 font-mono text-[7.5px] font-bold leading-none tabular-nums"
              >
                <span className="text-amber-600 dark:text-amber-400 shrink-0">
                  B {sentiment.bigPct}%
                </span>
                <div className="flex-1 h-[2px] rounded-full overflow-hidden flex bg-slate-200 dark:bg-slate-800 min-w-[32px]">
                  <div
                    className="h-full bg-amber-500 transition-all duration-300"
                    style={{ width: `${sentiment.bigPct}%` }}
                  />
                  <div
                    className="h-full bg-sky-500 transition-all duration-300"
                    style={{ width: `${sentiment.smallPct}%` }}
                  />
                </div>
                <span className="text-sky-600 dark:text-sky-400 shrink-0">
                  S {sentiment.smallPct}%
                </span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                  |
                </span>
                <span className="inline-flex items-center gap-1 shrink-0 text-[7.5px]">
                  <span className="text-emerald-600 dark:text-emerald-400">
                    G{sentiment.greenPct}%
                  </span>
                  <span className="text-rose-600 dark:text-rose-400">
                    R{sentiment.redPct}%
                  </span>
                  <span className="text-violet-600 dark:text-violet-400">
                    V{sentiment.violetPct}%
                  </span>
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 3-COLUMN SINGLE-WINDOW LAYOUT:
          LEFT  = Live Signal + Engine + Session Summary + Outcome FX + Game Size/Zoom (zero vertical scroll on desktop)
          CENTER = Full-Height Resizable Game Portal (fixed pixel width on desktop so sidebar toggle never resizes/reloads iframe)
          RIGHT = Live Prediction History Panel (internal list scroll only) */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(270px,1fr)_auto_minmax(270px,1fr)] gap-2 items-stretch lg:flex-1 lg:min-h-0">
        {/* ================= LEFT SIDE PANEL ================= */}
        <aside
          aria-label="Live signal, session summary, outcome effects, and game controls"
          className="order-2 lg:order-1 mt-3 lg:mt-0 flex flex-col gap-1.5 min-w-0 lg:h-full lg:min-h-0 lg:overflow-y-auto"
        >
          {/* 1. Active Signal + Quick Platform/Engine Card */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] overflow-hidden shrink-0">
            <div className="h-0.5 w-full bg-slate-100 dark:bg-slate-800 overflow-hidden" aria-hidden="true">
              <div
                className={`h-full w-full origin-left transition-transform duration-700 ease-linear ${
                  remainingSeconds <= 5 ? 'bg-rose-500' : 'bg-amber-500'
                }`}
                style={{ transform: `scaleX(${progressRatio})` }}
              />
            </div>

            <div className="p-2 space-y-1.5">
              {/* Period + Timer + Actions */}
              <div className="flex items-center justify-between gap-1.5 pb-1.5 border-b border-slate-200 dark:border-slate-800">
                <div className="min-w-0">
                  <div className="flex items-center gap-1 text-[10px] font-medium text-slate-500 dark:text-slate-400 leading-tight whitespace-nowrap">
                    <span>{timeframe}</span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                    <span
                      className={`inline-flex items-center gap-1 font-semibold ${
                        isLiveConnected
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : isSyncing
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-rose-700 dark:text-rose-400'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                          isLiveConnected
                            ? 'bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.85)]'
                            : isSyncing
                              ? 'bg-amber-400 animate-pulse'
                              : 'bg-rose-500 shadow-[0_0_6px_rgba(244,63,94,0.85)] animate-pulse'
                        }`}
                      />
                      <span>{isLiveConnected ? 'Live' : isSyncing ? 'Sync' : 'Net'}</span>
                    </span>
                    {activeBdTime && activeBdTime.ms !== null && (
                      <>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                        <span
                          title={`Bet Round Open: ${activeBdTime.full}`}
                          className="font-mono text-[9.5px] text-slate-500 dark:text-slate-400 tabular-nums truncate"
                        >
                          {activeBdTime.time}
                        </span>
                      </>
                    )}
                  </div>
                  <p className="font-mono text-sm font-bold text-slate-950 dark:text-white tabular-nums truncate leading-tight">
                    {prediction ? prediction.shortP : '#-----'}
                  </p>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <span
                    className={`inline-flex items-center gap-1 px-1.5 h-6 rounded-md bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-[10.5px] font-bold tabular-nums ${
                      remainingSeconds <= 5
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    <Clock className="h-2.5 w-2.5" aria-hidden="true" />
                    {formattedTimer}
                  </span>
                  <button
                    type="button"
                    onClick={onToggleVoice}
                    aria-pressed={voiceEnabled}
                    aria-label={voiceEnabled ? 'Disable female voice callout' : 'Enable female voice callout'}
                    title={voiceEnabled ? 'Female Voice Callout: ON' : 'Female Voice Callout: OFF'}
                    className={`inline-flex h-6 w-6 items-center justify-center rounded-md border transition-colors cursor-pointer ${
                      voiceEnabled
                        ? 'border-emerald-500/60 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-amber-500/60 hover:text-amber-600 dark:hover:text-amber-400'
                    }`}
                  >
                    {voiceEnabled ? <Mic className="h-3 w-3" /> : <MicOff className="h-3 w-3" />}
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyClick}
                    disabled={!prediction}
                    aria-label="Copy Telegram signal"
                    title="Copy Telegram / WhatsApp signal"
                    className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-amber-500/60 hover:text-amber-600 dark:hover:text-amber-400 cursor-pointer disabled:opacity-40"
                  >
                    {copiedJustNow ? (
                      <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={onRecalculate}
                    aria-label="Recalculate signal"
                    title="Recalculate signal"
                    className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-amber-500/60 hover:text-amber-600 dark:hover:text-amber-400 cursor-pointer"
                  >
                    <Sparkles className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={onRefresh}
                    aria-label="Refresh feed"
                    title="Refresh feed"
                    className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-amber-500/60 hover:text-amber-600 dark:hover:text-amber-400 cursor-pointer"
                  >
                    <RefreshCw className="h-3 w-3" />
                  </button>
                </div>
              </div>

              {/* Compact Live Market Health Strip + Other Timeframe Comparator */}
              {prediction && (
                <div
                  title={prediction.marketHealth.reason}
                  className={`px-2 py-0.5 rounded-md border flex items-center justify-between gap-2 text-[10px] font-semibold ${
                    prediction.marketHealth.status === 'GOOD'
                      ? 'border-emerald-500/25 bg-emerald-500/8 text-emerald-700 dark:text-emerald-400'
                      : prediction.marketHealth.status === 'CAUTION'
                        ? 'border-amber-500/25 bg-amber-500/8 text-amber-700 dark:text-amber-400'
                        : 'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                        prediction.marketHealth.status === 'GOOD'
                          ? 'bg-emerald-500'
                          : prediction.marketHealth.status === 'CAUTION'
                            ? 'bg-amber-500'
                            : 'bg-rose-500 animate-pulse'
                      }`}
                    />
                    <span className="truncate">
                      {prediction.marketHealth.label} {prediction.marketHealth.score}%
                    </span>
                  </span>
                  {otherMarket && (
                    <button
                      type="button"
                      onClick={() => onChangeTimeframe(otherMarket.tf)}
                      title={`Switch to WinGo ${otherMarket.tf === '30S' ? '30s' : '1m'} (${otherMarket.label} ${otherMarket.score}%)`}
                      className={`inline-flex items-center gap-1 font-mono text-[9.5px] font-bold shrink-0 cursor-pointer hover:underline ${
                        otherMarket.status === 'GOOD'
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : otherMarket.status === 'CAUTION'
                            ? 'text-amber-700 dark:text-amber-300'
                            : 'text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      <ArrowRightLeft className="h-2.5 w-2.5" />
                      <span>
                        {otherMarket.tf === '30S' ? '30s' : '1m'}: {otherMarket.score}%
                      </span>
                    </button>
                  )}
                </div>
              )}

              {/* BIG/SMALL + Color + Primary/Hedge Numbers */}
              <div className="flex items-center justify-between gap-2.5 py-0.5" aria-live="polite">
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-baseline gap-2">
                      <span
                        className={`font-display text-3xl xl:text-4xl font-extrabold tracking-tight leading-none ${
                          lockReason || prediction?.shouldSkip
                            ? 'text-slate-400 dark:text-slate-500 line-through'
                            : prediction?.bs === 'SMALL'
                              ? 'text-sky-600 dark:text-sky-400'
                              : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {prediction ? prediction.bs : '---'}
                      </span>
                      {lockReason ? (
                        <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-700 dark:text-rose-300 uppercase">
                          LOCKED
                        </span>
                      ) : prediction?.shouldSkip ? (
                        <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-700 dark:text-rose-300 uppercase">
                          NO BET
                        </span>
                      ) : (
                        <span className="font-mono text-xs font-bold text-slate-600 dark:text-slate-300 tabular-nums">
                          {prediction ? `${prediction.confidence}%` : '--%'}
                        </span>
                      )}
                    </div>

                    {!lockReason && prediction?.violetSniper.active && (
                      <div
                        title={`Violet ${prediction.violetSniper.tier} (${prediction.violetSniper.score}%) · #${prediction.violetSniper.targetDigit} · ${prediction.violetSniper.summary}`}
                        className="inline-flex items-center gap-1.5 px-1.5 py-1 rounded-lg border border-violet-500/55 bg-violet-600/15 shadow-[0_0_12px_rgba(139,92,246,0.28)] shrink-0"
                      >
                        <span className="rounded-full ring-2 ring-violet-400/90">
                          <NumberBall num={prediction.violetSniper.targetDigit} size="md" />
                        </span>
                        <div className="leading-none font-mono">
                          <p className="text-[9px] font-extrabold uppercase text-violet-700 dark:text-violet-200">
                            {prediction.violetSniper.tier === 'LOCK' ? 'V-LOCK' : 'VIOLET'}
                          </p>
                          <p className="text-[10.5px] font-extrabold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                            {prediction.violetSniper.score}%
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 mt-1.5 min-w-0">
                    {prediction && (
                      <span
                        aria-hidden="true"
                        className={`h-3 w-3 rounded-full shrink-0 ${
                          prediction.color === 'GREEN'
                            ? 'bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.55)]'
                            : prediction.color === 'RED'
                              ? 'bg-rose-500 shadow-[0_0_6px_rgba(244,63,94,0.55)]'
                              : prediction.color === 'VIOLET+GREEN'
                                ? 'bg-emerald-500 ring-2 ring-violet-500'
                                : 'bg-rose-500 ring-2 ring-violet-500'
                        }`}
                      />
                    )}
                    <span
                      className={`font-display text-base xl:text-[17px] font-extrabold tracking-tight uppercase leading-none truncate ${
                        lockReason || prediction?.shouldSkip
                          ? 'text-slate-400 dark:text-slate-500'
                          : colorTextClass
                      }`}
                    >
                      {prediction ? prediction.colorLabel : 'SYNCING...'}
                    </span>
                    {prediction && !prediction.shouldSkip && !lockReason && (
                      <span className="font-mono text-[11px] font-bold text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
                        {prediction.colorEngine.confidence}%
                      </span>
                    )}
                  </div>
                  <p className="font-mono text-[10.5px] text-slate-500 dark:text-slate-400 leading-tight mt-0.5 truncate">
                    {prediction?.shouldSkip && !lockReason ? (
                      <span className="font-semibold text-rose-600 dark:text-rose-400">
                        {prediction.marketHealth.status === 'BAD'
                          ? 'Bad Market · No Bet (0৳)'
                          : 'Caution Market · No Bet (0৳)'}
                      </span>
                    ) : prediction ? (
                      `${prediction.colorEngine.patternLabel} · 12D ${prediction.colorEngine.recentAccuracy}%`
                    ) : (
                      ''
                    )}
                  </p>
                  {prediction?.violetSniper.active ? (
                    <p
                      title={`Dual backup: #${prediction.violetSniper.targetDigit}/#${prediction.violetSniper.altDigit} · ${prediction.violetSniper.reasons.join(', ')}`}
                      className="font-mono text-[10.5px] font-bold leading-tight mt-0.5 text-violet-700 dark:text-violet-300 truncate"
                    >
                      ◆ V-{prediction.violetSniper.tier} #{prediction.violetSniper.targetDigit} ({prediction.violetSniper.score}%) · {prediction.violetSniper.summary}
                    </p>
                  ) : prediction?.violetSniper.tier === 'WATCH' ? (
                    <p className="font-mono text-[10.5px] font-semibold leading-tight mt-0.5 text-violet-700/85 dark:text-violet-300/85 truncate">
                      Violet Watch · #{prediction.violetSniper.targetDigit} · {prediction.violetSniper.summary}
                    </p>
                  ) : prediction?.violetRadar.active ? (
                    <p className="font-mono text-[10.5px] font-semibold leading-tight mt-0.5 text-violet-700 dark:text-violet-300 truncate">
                      {prediction.violetRadar.label}
                    </p>
                  ) : null}
                  {prediction?.jackpotFocus.active && !prediction.shouldSkip && (
                    <p
                      title={prediction.jackpotFocus.reason}
                      className="font-mono text-[10.5px] font-semibold leading-tight mt-0.5 text-amber-700 dark:text-amber-300 truncate"
                    >
                      ★ {prediction.jackpotFocus.label}
                    </p>
                  )}
                </div>

                {prediction && (
                  <div
                    className={`flex items-center gap-1.5 shrink-0 ${
                      lockReason || prediction.shouldSkip ? 'opacity-55' : ''
                    }`}
                  >
                    <div className="text-center [&>span]:!h-[34px] [&>span]:!w-[34px] xl:[&>span]:!h-[38px] xl:[&>span]:!w-[38px]">
                      <NumberBall num={prediction.mainNum} size="md" />
                      <span className="block text-[9.5px] font-medium text-slate-500 dark:text-slate-400 leading-none mt-1">
                        Main
                      </span>
                    </div>
                    <div className="text-center [&>span]:!h-[34px] [&>span]:!w-[34px] xl:[&>span]:!h-[38px] xl:[&>span]:!w-[38px]">
                      <NumberBall num={prediction.oppNum} size="md" />
                      <span className="block text-[9.5px] font-medium text-slate-500 dark:text-slate-400 leading-none mt-1">
                        2nd
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Khata Matrix + Last 5 Draws */}
              <div className="pt-1.5 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                {prediction && (
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400 leading-tight">
                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      Khata {prediction.notebook.pairKey} = {prediction.notebook.exactSide}
                    </span>
                    <span className="truncate">{prediction.pattern.patCat}</span>
                  </div>
                )}

                <div className="grid grid-cols-5 items-center justify-items-center gap-1.5 py-0.5">
                  {recentDraws.slice(0, 5).map((d) => {
                    const n = parseInt(d.number, 10);
                    return (
                      <NumberBall key={d.issueNumber} num={Number.isNaN(n) ? 0 : n} size="md" />
                    );
                  })}
                </div>

                {sentiment && (
                  <div
                    aria-label="Market sentiment trend"
                    title={`Last ${sentiment.sampleCount} draws · BIG ${sentiment.bigPct}% / SMALL ${sentiment.smallPct}% · Green ${sentiment.greenPct}% / Red ${sentiment.redPct}% · Violet ${sentiment.violetPct}% · ${sentiment.regime}`}
                    className="space-y-1 pt-0.5 text-[10px] leading-none"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-semibold text-amber-600 dark:text-amber-400 tabular-nums shrink-0">
                        B {sentiment.bigPct}%
                      </span>
                      <div className="flex-1 h-1.5 rounded-full overflow-hidden flex bg-slate-200 dark:bg-slate-800">
                        <div
                          className="h-full bg-amber-500 transition-all duration-300"
                          style={{ width: `${sentiment.bigPct}%` }}
                        />
                        <div
                          className="h-full bg-sky-500 transition-all duration-300"
                          style={{ width: `${sentiment.smallPct}%` }}
                        />
                      </div>
                      <span className="font-mono font-semibold text-sky-600 dark:text-sky-400 tabular-nums shrink-0">
                        S {sentiment.smallPct}%
                      </span>
                      <span className="text-slate-500 dark:text-slate-400 shrink-0 whitespace-nowrap">
                        · {sentiment.regime}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 font-mono tabular-nums">
                      <span className="font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                        G {sentiment.greenPct}%
                      </span>
                      <div className="flex-1 h-1 rounded-full overflow-hidden flex bg-slate-200 dark:bg-slate-800">
                        <div
                          className="h-full bg-emerald-500 transition-all duration-300"
                          style={{ width: `${sentiment.greenPct}%` }}
                        />
                        <div
                          className="h-full bg-rose-500 transition-all duration-300"
                          style={{ width: `${sentiment.redPct}%` }}
                        />
                      </div>
                      <span className="font-semibold text-rose-600 dark:text-rose-400 shrink-0">
                        R {sentiment.redPct}%
                      </span>
                      <span className="font-semibold text-violet-600 dark:text-violet-400 shrink-0">
                        · V {sentiment.violetPct}%
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Compact Platform, TF & Engine Selectors */}
              <div className="pt-1 border-t border-slate-200 dark:border-slate-800 space-y-1">
                <div className="grid grid-cols-2 gap-1">
                  <div
                    role="group"
                    aria-label="Game site"
                    className="grid grid-cols-2 p-0.5 rounded-md bg-slate-100 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800"
                  >
                    {(['hgnice', 'dkwin'] as SiteKey[]).map((key) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => onChangeSite(key)}
                        aria-pressed={site === key}
                        className={`h-6 rounded text-[10px] font-semibold cursor-pointer ${
                          site === key
                            ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {SITE_URLS[key].label}
                      </button>
                    ))}
                  </div>

                  <div
                    role="group"
                    aria-label="Timeframe"
                    className="grid grid-cols-2 p-0.5 rounded-md bg-slate-100 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800"
                  >
                    {(['30S', '1M'] as Timeframe[]).map((tf) => (
                      <button
                        key={tf}
                        type="button"
                        onClick={() => onChangeTimeframe(tf)}
                        aria-pressed={timeframe === tf}
                        className={`h-6 rounded text-[10px] font-semibold cursor-pointer ${
                          timeframe === tf
                            ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {tf}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={onToggleAutoPilot}
                    aria-pressed={isAutoPilot}
                    title={isAutoPilot ? 'Auto 3-Pillar Fusion ON' : 'Manual Engine Mode'}
                    className={`inline-flex items-center gap-1 h-6 px-1.5 rounded-md border text-[10px] font-semibold cursor-pointer shrink-0 ${
                      isAutoPilot
                        ? 'border-amber-500/60 bg-amber-500/12 text-amber-800 dark:text-amber-300'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <Cpu className="h-2.5 w-2.5" aria-hidden="true" />
                    <span>{isAutoPilot ? 'Auto' : 'Man'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={onToggleSafeSkip}
                    aria-pressed={safeSkipEnabled}
                    title={
                      safeSkipEnabled
                        ? 'Bad Market Guard ON · BAD MARKET pauses with NO BET (0৳)'
                        : 'Bad Market Guard OFF · Direct Live Play (all rounds play live)'
                    }
                    className={`inline-flex items-center gap-1 h-6 px-1.5 rounded-md border text-[10px] font-semibold cursor-pointer shrink-0 ${
                      safeSkipEnabled
                        ? 'border-emerald-500/60 bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <ShieldCheck className="h-2.5 w-2.5" aria-hidden="true" />
                    <span>Guard</span>
                  </button>

                  <button
                    type="button"
                    onClick={onToggleStepCapS4}
                    aria-pressed={stepCapS4Enabled}
                    title={
                      stepCapS4Enabled
                        ? 'S4 Safe Cap ON · Max 4 steps (blocks S5/S6 wipeouts)'
                        : 'S4 Safe Cap OFF · Full step ladder active'
                    }
                    className={`inline-flex items-center gap-1 h-6 px-1.5 rounded-md border text-[10px] font-semibold cursor-pointer shrink-0 ${
                      stepCapS4Enabled
                        ? 'border-sky-500/60 bg-sky-500/12 text-sky-800 dark:text-sky-300'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <span>S4</span>
                  </button>

                  <div
                    role="group"
                    aria-label="Engine selector"
                    className="flex-1 grid grid-cols-3 gap-0.5 p-0.5 rounded-md bg-slate-100 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800"
                  >
                    {(['S1', 'S2', 'S3'] as ServerEngine[]).map((eng) => {
                      const active = (isAutoPilot ? prediction?.engineUsed : selectedEngine) === eng;
                      const vote = prediction
                        ? eng === 'S1'
                          ? prediction.fusion.s1Side
                          : eng === 'S2'
                            ? prediction.fusion.s2Side
                            : prediction.fusion.s3Side
                        : undefined;
                      const scoreObj = prediction?.engineScores.find((e) => e.engine === eng);
                      const isInverted = Boolean(scoreObj?.inverted);
                      const displayPct = scoreObj
                        ? isAutoPilot
                          ? scoreObj.alignedAccuracy
                          : scoreObj.recentAccuracy
                        : undefined;
                      return (
                        <button
                          key={eng}
                          type="button"
                          onClick={() => onSelectEngine(eng)}
                          aria-pressed={active}
                          title={`${ENGINE_META[eng].name}${vote ? ` · ${vote}` : ''}${scoreObj ? ` (${isInverted ? `Mirror ↻ ${scoreObj.alignedAccuracy}%` : `${displayPct}%`})` : ''}`}
                          className={`h-5 rounded text-[9.5px] font-semibold cursor-pointer inline-flex items-center justify-center gap-0.5 tabular-nums ${
                            active
                              ? 'bg-amber-500 text-slate-950'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          <span>
                            {eng}
                            {isInverted ? '↻' : ''}
                          </span>
                          {vote && (
                            <span
                              className={
                                active
                                  ? 'font-mono font-bold text-slate-950/85'
                                  : vote === 'BIG'
                                    ? 'font-mono font-bold text-amber-600 dark:text-amber-400'
                                    : 'font-mono font-bold text-sky-600 dark:text-sky-400'
                              }
                            >
                              {vote === 'BIG' ? 'B' : 'S'}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  <a
                    href={current.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Open ${current.label} in new tab`}
                    title={`Open ${current.label}`}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-amber-500/60 shrink-0"
                  >
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              </div>
            </div>
          </div>

          {/* 2. Session Summary Card (Ultra-compact single-frame fit) */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-2 space-y-1.5 shrink-0">
            <div className="flex items-center justify-between pb-1 border-b border-slate-200 dark:border-slate-800">
              <span className="font-display text-[11px] font-bold text-slate-950 dark:text-white">
                Session Summary
              </span>
              <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                {totalEvaluated > 0 ? `${winRate}% Win` : 'Ready'}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1 text-center font-mono tabular-nums">
              <div className="py-1 rounded-lg bg-slate-50 dark:bg-[#0B0F19] border border-slate-200/80 dark:border-slate-800">
                <p className="font-sans text-[9.5px] text-slate-500 dark:text-slate-400 leading-none">Win</p>
                <p className="text-sm font-bold text-emerald-700 dark:text-emerald-400 leading-tight mt-0.5">
                  {stats.win}
                </p>
              </div>
              <div className="py-1 rounded-lg bg-slate-50 dark:bg-[#0B0F19] border border-slate-200/80 dark:border-slate-800">
                <p className="font-sans text-[9.5px] text-slate-500 dark:text-slate-400 leading-none">Jackpot</p>
                <p className="text-sm font-bold text-amber-700 dark:text-amber-400 leading-tight mt-0.5">
                  {stats.jack}
                </p>
              </div>
              <div className="py-1 rounded-lg bg-slate-50 dark:bg-[#0B0F19] border border-slate-200/80 dark:border-slate-800">
                <p className="font-sans text-[9.5px] text-slate-500 dark:text-slate-400 leading-none">Loss</p>
                <p className="text-sm font-bold text-rose-700 dark:text-rose-400 leading-tight mt-0.5">
                  {stats.loss}
                </p>
              </div>
            </div>

            <div className="pt-1 border-t border-slate-200 dark:border-slate-800 space-y-0.5 text-[11px] font-mono tabular-nums">
              <div className="flex items-center justify-between">
                <span className="font-sans text-slate-500 dark:text-slate-400">Session P&L</span>
                <strong
                  className={`text-[11px] ${
                    sessionPnL >= 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-rose-700 dark:text-rose-400'
                  }`}
                >
                  {sessionPnL >= 0 ? '+' : ''}
                  {formatBdt(sessionPnL)}৳
                </strong>
              </div>
              <div className="flex items-center justify-between gap-1.5">
                <span className="font-sans text-slate-500 dark:text-slate-400 flex items-center gap-1 min-w-0">
                  <Flame className="h-2.5 w-2.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                  <span className="truncate">
                    Step {currentStepNumber}/{totalSteps} Bet
                  </span>
                </span>
                <div className="inline-flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => onAdjustStep(-1)}
                    disabled={currentStepNumber <= 1}
                    aria-label="Previous bet step"
                    title="Decrease step"
                    className="inline-flex h-5 w-5 items-center justify-center rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] text-slate-700 dark:text-slate-300 hover:border-amber-500/60 disabled:opacity-35 cursor-pointer"
                  >
                    <Minus className="h-2.5 w-2.5" />
                  </button>
                  <strong className="text-[11px] text-amber-700 dark:text-amber-400 min-w-[36px] text-center">
                    {formatBdt(nextBet)}৳
                  </strong>
                  <button
                    type="button"
                    onClick={() => onAdjustStep(1)}
                    disabled={currentStepNumber >= totalSteps}
                    aria-label="Next bet step"
                    title="Increase step"
                    className="inline-flex h-5 w-5 items-center justify-center rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] text-slate-700 dark:text-slate-300 hover:border-amber-500/60 disabled:opacity-35 cursor-pointer"
                  >
                    <Plus className="h-2.5 w-2.5" />
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-between">
                <span className="font-sans text-slate-500 dark:text-slate-400">Loss Streak</span>
                <strong className="text-[11px] text-slate-800 dark:text-slate-200">
                  {consecutiveLosses} / {maxStreak}
                </strong>
              </div>
            </div>

            {lockReason && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1 flex items-center justify-between gap-2 text-[10px]">
                <span className="font-semibold text-amber-900 dark:text-amber-200 truncate">
                  {lockReason === 'profit'
                    ? 'Target Profit Reached'
                    : lockReason === 'streak'
                      ? 'Max Loss Streak Reached'
                      : 'Stop-Loss Reached'}
                </span>
                <button
                  type="button"
                  onClick={onUnlockSession}
                  className="px-2 py-0.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold shrink-0 cursor-pointer"
                >
                  Resume
                </button>
              </div>
            )}

            <div className="pt-1.5 border-t border-slate-200 dark:border-slate-800 grid grid-cols-3 gap-1">
              <button
                type="button"
                onClick={() => onNavigateTab('history')}
                className="inline-flex items-center justify-center gap-1 h-6 px-1.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] text-[10px] font-semibold text-slate-700 dark:text-slate-300 hover:border-amber-500/60 cursor-pointer"
              >
                <History className="h-3 w-3 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                <span>History</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('planner')}
                className="inline-flex items-center justify-center gap-1 h-6 px-1.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] text-[10px] font-semibold text-slate-700 dark:text-slate-300 hover:border-amber-500/60 cursor-pointer"
              >
                <Calculator className="h-3 w-3 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
                <span>Steps</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('risk')}
                className="inline-flex items-center justify-center gap-1 h-6 px-1.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] text-[10px] font-semibold text-slate-700 dark:text-slate-300 hover:border-amber-500/60 cursor-pointer"
              >
                <ShieldCheck className="h-3 w-3 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                <span>Risk</span>
              </button>
            </div>
          </div>

          {/* 3. Outcome FX (4s) & Game Frame Size & Zoom Card (Ultra-compact single-frame fit) */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-2 space-y-1.5 shrink-0 lg:flex-1 lg:flex lg:flex-col lg:justify-between">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                  Outcome FX (4s)
                </span>
                <button
                  type="button"
                  onClick={onToggleEffects}
                  aria-pressed={effectsEnabled}
                  className={`h-5 px-1.5 rounded text-[10px] font-semibold border cursor-pointer ${
                    effectsEnabled
                      ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                      : 'border-slate-200 dark:border-slate-800 text-slate-500'
                  }`}
                >
                  {effectsEnabled ? 'FX: On' : 'FX: Off'}
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1">
                <button
                  type="button"
                  onClick={() => onPreviewEffect('WIN')}
                  className="inline-flex items-center justify-center gap-1 h-6 px-1.5 rounded-md border border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 text-[10px] font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Zap className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                  <span>Win</span>
                </button>
                <button
                  type="button"
                  onClick={() => onPreviewEffect('WIN_JACK')}
                  className="inline-flex items-center justify-center gap-1 h-6 px-1.5 rounded-md border border-amber-500/40 bg-amber-500/12 text-amber-800 dark:text-amber-300 hover:bg-amber-500/20 text-[10px] font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Trophy className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                  <span>Jackpot</span>
                </button>
                <button
                  type="button"
                  onClick={() => onPreviewEffect('LOSS')}
                  className="inline-flex items-center justify-center gap-1 h-6 px-1.5 rounded-md border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 text-[10px] font-semibold cursor-pointer whitespace-nowrap"
                >
                  <ShieldAlert className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                  <span>Loss</span>
                </button>
              </div>
            </div>

            <div className="pt-1.5 border-t border-slate-200 dark:border-slate-800 space-y-1">
              <span className="block text-[10.5px] font-semibold text-slate-800 dark:text-slate-200">
                Game Frame Size & Zoom
              </span>

              <div className="grid grid-cols-2 gap-1.5">
                <div className="flex items-center justify-between gap-1 min-w-0">
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">W</span>
                  <div
                    role="group"
                    aria-label="Game frame width"
                    className="inline-flex items-center p-0.5 rounded-md bg-slate-100 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800"
                  >
                    <button
                      type="button"
                      onClick={() => adjustWidth(-30)}
                      disabled={frameWidthPx <= 360}
                      aria-label="Shrink game width"
                      className="inline-flex h-5 w-5 items-center justify-center rounded text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                    >
                      <Minus className="h-2.5 w-2.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setFrameWidthPx(410)}
                      title="Reset width to 410px"
                      className="px-1 h-5 font-mono text-[10px] font-semibold text-slate-800 dark:text-slate-200 tabular-nums cursor-pointer"
                    >
                      {frameWidthPx}
                    </button>
                    <button
                      type="button"
                      onClick={() => adjustWidth(30)}
                      disabled={frameWidthPx >= 760}
                      aria-label="Expand game width"
                      className="inline-flex h-5 w-5 items-center justify-center rounded text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                    >
                      <Plus className="h-2.5 w-2.5" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-1 min-w-0">
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">Z</span>
                  <div
                    role="group"
                    aria-label="Game content zoom"
                    className="inline-flex items-center p-0.5 rounded-md bg-slate-100 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800"
                  >
                    <button
                      type="button"
                      onClick={() => adjustZoom(-5)}
                      disabled={zoomPct <= 50}
                      aria-label="Zoom out game"
                      className="inline-flex h-5 w-5 items-center justify-center rounded text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                    >
                      <ZoomOut className="h-2.5 w-2.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoomPct(100)}
                      title="Reset zoom to 100%"
                      className="px-1 h-5 font-mono text-[10px] font-semibold text-slate-800 dark:text-slate-200 tabular-nums cursor-pointer"
                    >
                      {zoomPct}%
                    </button>
                    <button
                      type="button"
                      onClick={() => adjustZoom(5)}
                      disabled={zoomPct >= 100}
                      aria-label="Zoom in game"
                      className="inline-flex h-5 w-5 items-center justify-center rounded text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                    >
                      <ZoomIn className="h-2.5 w-2.5" />
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] text-slate-500 dark:text-slate-400">Height</span>
                <div
                  role="group"
                  aria-label="Game frame height"
                  className="inline-flex p-0.5 rounded-md bg-slate-100 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800"
                >
                  {(Object.keys(HEIGHT_PRESETS) as FrameHeightPreset[]).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setHeightPreset(preset)}
                      aria-pressed={heightPreset === preset}
                      className={`h-5 px-2 rounded text-[10px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        heightPreset === preset
                          ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {HEIGHT_PRESETS[preset].label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </aside>

        {/* ================= CENTER COLUMN: FULL-HEIGHT GAME PORTAL ================= */}
        <div className="order-1 lg:order-2 flex justify-center w-full lg:w-auto lg:h-full lg:min-h-0">
          <div
            className={`w-full lg:w-[var(--portal-frame-w)] lg:shrink-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 overflow-hidden shadow-sm ${
              heightPreset === 'full' ? 'lg:h-full' : ''
            }`}
          >
            <div
              className={`relative w-full overflow-hidden bg-slate-950 ${HEIGHT_PRESETS[heightPreset].cls}`}
            >
              <PersistentGameIframe
                title={`${current.label} Live Game Portal`}
                src={current.url}
                zoomPct={zoomPct}
              />
            </div>
          </div>
        </div>

        {/* ================= RIGHT SIDE PANEL: LIVE PREDICTION HISTORY ================= */}
        <aside
          aria-label="Live prediction history"
          className="order-3 lg:order-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] flex flex-col overflow-hidden min-w-0 h-[520px] lg:h-full lg:min-h-0"
        >
          {/* Header */}
          <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
            <div className="min-w-0">
              <h2 className="font-display text-xs font-bold text-slate-950 dark:text-white flex items-center gap-1.5">
                <History className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                <span className="truncate">Prediction History</span>
              </h2>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums leading-tight">
                {completedRecords.length > 10
                  ? `Latest 10 of ${completedRecords.length} rounds`
                  : `${completedRecords.length} evaluated ${completedRecords.length === 1 ? 'round' : 'rounds'}`}
              </p>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onRefresh}
                aria-label="Refresh prediction history"
                title="Refresh"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-amber-500/60 cursor-pointer"
              >
                <RefreshCw className="h-3 w-3" />
              </button>
              {completedRecords.length > 0 && (
                <button
                  type="button"
                  onClick={onClearHistory}
                  aria-label="Clear prediction history"
                  title="Clear history"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-rose-500/60 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>

          {/* Search & Outcome Filters */}
          <div className="px-2.5 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0C1019] space-y-1.5 shrink-0">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-slate-400"
                aria-hidden="true"
              />
              <label htmlFor="portal-hist-search" className="sr-only">
                Search prediction history
              </label>
              <input
                id="portal-hist-search"
                type="search"
                value={histQuery}
                onChange={(e) => setHistQuery(e.target.value)}
                placeholder="Search period or BIG/SMALL..."
                className="w-full h-7 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] pl-7 pr-2 text-[11px] text-slate-900 dark:text-white placeholder:text-slate-400"
              />
            </div>

            <div
              role="group"
              aria-label="Filter prediction history"
              className="grid grid-cols-4 gap-0.5 p-0.5 rounded-md bg-slate-200/70 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800"
            >
              {HISTORY_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setHistFilter(f.id)}
                  aria-pressed={histFilter === f.id}
                  className={`h-6 rounded text-[10px] font-semibold transition-colors cursor-pointer ${
                    histFilter === f.id
                      ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* Live Pending Active Round Banner */}
          {prediction && (
            <div className="px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-amber-500/8 flex items-center justify-between gap-2 text-[11px] shrink-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                  {prediction.shortP}
                </span>
                <span
                  className={`font-display font-extrabold ${
                    prediction.bs === 'BIG'
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-sky-700 dark:text-sky-400'
                  }`}
                >
                  {prediction.bs}
                </span>
                <span className="font-mono text-[10.5px] text-slate-600 dark:text-slate-300 tabular-nums">
                  {prediction.mainNum}/{prediction.oppNum}
                </span>
                {prediction.shouldSkip && (
                  <span className="text-[10px] font-semibold text-rose-600 dark:text-rose-400 truncate">
                    · No Bet
                  </span>
                )}
              </div>
              <span
                title={activeBdTime?.full}
                className="font-mono text-[10.5px] font-semibold text-amber-700 dark:text-amber-400 tabular-nums shrink-0"
              >
                {activeBdTime && activeBdTime.ms !== null && (
                  <span className="hidden xl:inline text-slate-500 dark:text-slate-400 font-medium">
                    {activeBdTime.time} ·{' '}
                  </span>
                )}
                Live · {formattedTimer}
              </span>
            </div>
          )}

          {/* Scrollable Prediction History Rows */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800/80">
            {filteredHistory.length === 0 ? (
              <div className="px-4 py-10 text-center space-y-1">
                <Globe className="h-5 w-5 mx-auto text-slate-400 dark:text-slate-600" aria-hidden="true" />
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  No {histFilter === 'ALL' ? '' : `${histFilter.toLowerCase()} `}history yet
                </p>
                <p className="text-[10.5px] text-slate-500 dark:text-slate-400">
                  Every finished round will appear here live with draw ball, P&L, and outcome.
                </p>
              </div>
            ) : (
              filteredHistory.slice(0, 10).map((row) => {
                const isNoBet = row.status === 'SKIP' || Boolean(row.isSkipped);
                const isCautionNoBet = isNoBet && row.skipMarket === 'CAUTION';
                const isWin = row.status === 'WIN' || row.status === 'WIN_JACK';
                const isJackpot = row.status === 'WIN_JACK' || row.status === 'LOSS_JACK';
                const colorMeta = getPredictedColorDisplay(row.color);
                const bdTime = formatBdRecordTime(row.period, row.timestamp, nowMs);

                return (
                  <div
                    key={row.period}
                    className={`px-3 py-1.5 hover:bg-slate-50 dark:hover:bg-slate-800/35 transition-colors grid grid-cols-[minmax(0,1fr)_48px_minmax(0,1.18fr)] items-center gap-1.5 ${
                      isNoBet ? 'opacity-85' : ''
                    }`}
                  >
                    {/* Left: Period + Prediction + BD Bet Time */}
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 font-mono text-xs tabular-nums">
                        <span className="font-bold text-slate-900 dark:text-slate-100">
                          {row.shortP}
                        </span>
                        <span className="text-[10px] text-slate-500 dark:text-slate-400">
                          {row.engineUsed}
                        </span>
                      </div>
                      <div className="inline-grid grid-cols-[44px_12px_8px_40px] items-center text-[11px] whitespace-nowrap">
                        <span
                          className={`font-display font-bold truncate ${
                            row.bs === 'BIG'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-sky-700 dark:text-sky-400'
                          }`}
                        >
                          {row.bs}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400 text-center">
                          {colorMeta.shortTag}
                        </span>
                        <span aria-hidden="true" className="text-slate-400 dark:text-slate-600 text-center">
                          ·
                        </span>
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

                    {/* Center: Actual Draw Ball (Fixed center track for straight vertical alignment) */}
                    <div className="flex items-center justify-center gap-1">
                      {row.drawNum !== null && <NumberBall num={row.drawNum} size="sm" />}
                      <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 w-3 text-left">
                        {row.drawBS === 'BIG' ? 'B' : 'S'}
                      </span>
                    </div>

                    {/* Right: Outcome + P&L */}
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
                      <div className="font-mono text-[11px] tabular-nums flex items-center justify-end gap-1">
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
              })
            )}
          </div>

          {filteredHistory.length > 10 && (
            <div className="px-3 py-1.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0C1019] flex items-center justify-between gap-2 text-[10.5px] shrink-0">
              <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                Showing latest 10 of {filteredHistory.length}
              </span>
              <button
                type="button"
                onClick={() => onNavigateTab('history')}
                className="font-semibold text-amber-700 dark:text-amber-400 hover:underline underline-offset-2 cursor-pointer whitespace-nowrap"
              >
                Full History →
              </button>
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}
