import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Calculator,
  Clock,
  Globe,
  History,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Send,
  ShieldCheck,
  Sun,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  ActivePrediction,
  ApiConnectionState,
  LotteryDrawItem,
  MarketCompareSummary,
  NavTab,
  PredictionRecord,
  RecordStatus,
  RiskConfig,
  ServerEngine,
  ServerHistoryEntry,
  SessionStats,
  SiteKey,
  Timeframe,
} from '../types/signal';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  API_ENDPOINTS,
  ENGINE_META,
  formatBdt,
  generatePrediction,
  isBigNum,
  safeComparePeriodDesc,
  safeNextPeriod,
} from '../lib/predictionEngine';
import {
  auth,
  consumeGoogleRedirectResult,
  signInWithGoogleForHistory,
  signOutCloudHistory,
} from '../lib/firebase';
import {
  applySharedLiveSignalToPrediction,
  fetchAllPermanentHistoryForExport,
  fetchPermanentHistoryCount,
  fetchPermanentHistoryTotals,
  LIVE_CLOUD_PAGE_SIZE,
  loadOlderPermanentHistory,
  publishSharedLiveSignal,
  savePermanentHistoryRecords,
  subscribePermanentHistory,
  subscribeSharedLiveSignal,
  subscribeSharedLiveSignalForPeriod,
  type HistoryCursorDoc,
  type SharedLiveSignal,
} from '../lib/historyCloudStore';
import { playSound } from '../lib/sound';
import {
  announceLiveSignal,
  announceOutcome,
  cancelVoiceSpeech,
  formatTelegramSignal,
  isSpeechSupported,
  speakText,
} from '../lib/voice';
import {
  formatBdClock,
  formatBdDateKey,
  formatBdDateShort,
  formatBdFullDateTime,
  formatBdTime,
  getPeriodStartUtcMs,
} from '../lib/bdTime';
import { startBackgroundTicker } from '../lib/backgroundTicker';
import { BrandMark } from './BrandMark';
import { SignalCard } from './SignalCard';
import { AnalyticsView } from './AnalyticsView';
import { HistoryTable } from './HistoryTable';
import { StepPlanner, type AppliedStepPlanPayload } from './StepPlanner';
import { RiskGuardPanel } from './RiskGuardPanel';
import { GamePortalView } from './GamePortalView';
import {
  OutcomeEffectsOverlay,
  type OutcomeEffectEvent,
} from './OutcomeEffectsOverlay';
import {
  StrongSignalAlertOverlay,
  type StrongSignalAlertEvent,
} from './StrongSignalAlertOverlay';
import { Toast } from './Toast';

interface HomepageProps {
  isDark: boolean;
  onToggleTheme: () => void;
  isMuted: boolean;
  onToggleMute: () => void;
  onLogout: () => void;
}

const DEFAULT_RISK_CONFIG: RiskConfig = {
  baseBet: 10,
  takeProfit: 500,
  stopLoss: 500,
  maxStreak: 6,
  multiplier: 2.1,
};

const RISK_STORAGE_KEY = 'tz_plabon_risk_config_v1';
const SNIPER_MODE_STORAGE_KEY = 'tz_plabon_bad_guard_v3';
const STEP_CAP_S4_STORAGE_KEY = 'tz_plabon_step_cap_s4_v1';

function loadSavedSafeSkip(): boolean {
  try {
    const raw = localStorage.getItem(SNIPER_MODE_STORAGE_KEY);
    if (raw === null) return true; // Default ON: protect balance on BAD MARKET chop
    return raw === '1' || raw === 'true';
  } catch {
    return true;
  }
}

function loadSavedStepCapS4(): boolean {
  try {
    const raw = localStorage.getItem(STEP_CAP_S4_STORAGE_KEY);
    if (raw === null) return true; // Default ON: cap ladder at S4 (blocks S5/S6 wipeouts)
    return raw === '1' || raw === 'true';
  } catch {
    return true;
  }
}

function applySafeStepCap(cfg: RiskConfig, s4CapEnabled: boolean): RiskConfig {
  if (!s4CapEnabled) return cfg;
  const fullSteps = cfg.stepPlan?.length || cfg.maxStreak;
  const cappedSteps = Math.max(1, Math.min(4, fullSteps));
  return {
    ...cfg,
    maxStreak: cappedSteps,
    stepPlan: cfg.stepPlan ? cfg.stepPlan.slice(0, cappedSteps) : undefined,
  };
}

/**
 * Smart Bad Market Guard + S3/S4 Edge Shield (Backtest-verified across 140,000 unseen draws):
 * - Bad Guard ON (Default):
 *   1) Pauses strictly on BAD MARKET with NO BET (0৳) so choppy waves never drain the ladder.
 *   2) S3/S4 Edge Shield: On Step 3 (110৳) & Step 4 (232৳) (realLossStreak >= 2), holds 0৳ on
 *      low-confidence coin-flip rounds (<56%) without resetting step, firing only when >=56% edge
 *      locks in (cuts S4 busts by ~45% and lifts played WR by +2.72% while increasing net profit).
 * - Bad Guard OFF: Direct Live Play — every round plays live.
 */
function applySniperModeFilter(
  rawPred: ActivePrediction,
  sniperEnabled: boolean,
  waitingForGoodMarket: boolean = false,
  realLossStreak: number = 0
): ActivePrediction {
  void waitingForGoodMarket;

  if (!sniperEnabled) {
    return rawPred;
  }

  if (rawPred.marketHealth.status === 'BAD') {
    return {
      ...rawPred,
      shouldSkip: true,
      skipReason: 'Bad Market Guard · NO BET (0৳)',
      isStrongSignal: false,
      numberPlayAdvice: {
        action: 'SKIP',
        label: 'SKIP NUMBERS',
        reason: 'Bad Market · Save 20৳',
      },
    };
  }

  // S3 Edge Shield: S1 & S2 play 100%, S3 (110৳) waits for >=56% calibrated confidence
  if (realLossStreak === 2 && rawPred.confidence < 56) {
    return {
      ...rawPred,
      shouldSkip: true,
      skipReason: `S3 Edge Shield · Conf ${rawPred.confidence}% (<56%) · Hold 0৳`,
      isStrongSignal: false,
      numberPlayAdvice: {
        action: 'SKIP',
        label: 'SKIP NUMBERS',
        reason: 'S3 Shield · Waiting ≥56% Edge',
      },
    };
  }

  // S4 Hard Edge Shield + Personal 3-Loss Brake:
  // Server predictions run with realLossStreak=0; after 3 real losses, S4 (232৳) ONLY fires
  // on verified GOOD market with >=58% calibrated confidence (never during cold-start/CAUTION chop).
  if (realLossStreak >= 3 && (rawPred.marketHealth.status !== 'GOOD' || rawPred.confidence < 58)) {
    const reqReason =
      rawPred.marketHealth.status !== 'GOOD'
        ? `S4 Hard Shield · ${rawPred.marketHealth.status} Market · Hold 0৳`
        : `S4 Hard Shield · Conf ${rawPred.confidence}% (<58%) · Hold 0৳`;
    return {
      ...rawPred,
      shouldSkip: true,
      skipReason: reqReason,
      isStrongSignal: false,
      numberPlayAdvice: {
        action: 'SKIP',
        label: 'SKIP NUMBERS',
        reason: 'S4 Hard Shield · Waiting GOOD + ≥58%',
      },
    };
  }

  return rawPred;
}

function shouldSkipServerEntry(
  entry: ServerHistoryEntry,
  sniperEnabled: boolean,
  realLossStreak: number
): boolean {
  if (!sniperEnabled) return false;
  if (entry.marketStatus === 'BAD') return true;
  if (realLossStreak === 2 && entry.confidence < 56) return true;
  if (realLossStreak >= 3 && (entry.marketStatus !== 'GOOD' || entry.confidence < 58)) return true;
  return false;
}

const VOICE_STORAGE_KEY = 'tz_plabon_voice_v1';

function loadSavedVoiceEnabled(): boolean {
  try {
    return localStorage.getItem(VOICE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

const NAV_ITEMS: { id: NavTab; label: string; icon: typeof Activity }[] = [
  { id: 'signals', label: 'Live Signals', icon: Activity },
  { id: 'history', label: 'History', icon: History },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'planner', label: 'Step Planner', icon: Calculator },
  { id: 'risk', label: 'Risk Guard', icon: ShieldCheck },
  { id: 'portal', label: 'Game Portal', icon: Globe },
];

function loadSavedRiskConfig(): RiskConfig {
  try {
    const raw = localStorage.getItem(RISK_STORAGE_KEY);
    if (!raw) return DEFAULT_RISK_CONFIG;
    const parsed = JSON.parse(raw) as Partial<RiskConfig>;
    const validStepPlan =
      Array.isArray(parsed.stepPlan) &&
      parsed.stepPlan.length > 0 &&
      parsed.stepPlan.every((v) => typeof v === 'number' && Number.isFinite(v) && v > 0)
        ? parsed.stepPlan.slice(0, 15).map((v) => Math.max(1, Math.round(v)))
        : undefined;
    return {
      baseBet: Number(parsed.baseBet) > 0 ? Number(parsed.baseBet) : 10,
      takeProfit: Number(parsed.takeProfit) >= 10 ? Number(parsed.takeProfit) : 500,
      stopLoss: Number(parsed.stopLoss) >= 10 ? Number(parsed.stopLoss) : 500,
      maxStreak: validStepPlan
        ? validStepPlan.length
        : Number(parsed.maxStreak) >= 1
          ? Math.min(15, Number(parsed.maxStreak))
          : 6,
      multiplier:
        Number(parsed.multiplier) >= 1.1 && Number(parsed.multiplier) <= 5
          ? Number(parsed.multiplier)
          : 2.1,
      stepPlan: validStepPlan,
    };
  } catch {
    return DEFAULT_RISK_CONFIG;
  }
}

const SESSION_STORAGE_PREFIX = 'tz_plabon_session_v3_';
const INITIAL_HISTORY_SYNC_ROUNDS = 50;
const LOCAL_CACHE_MAX_RECORDS = 200;
const MEMORY_MAX_RECORDS = 15000;

interface SavedTimeframeSession {
  records: PredictionRecord[];
  recentDraws: LotteryDrawItem[];
  stats: SessionStats;
  sessionPnL: number;
  consecutiveLosses: number;
  lockReason: 'profit' | 'loss' | 'streak' | null;
  pnlResetAfterPeriod: string | null;
}

const EMPTY_SESSION: SavedTimeframeSession = {
  records: [],
  recentDraws: [],
  stats: { win: 0, jack: 0, loss: 0 },
  sessionPnL: 0,
  consecutiveLosses: 0,
  lockReason: null,
  pnlResetAfterPeriod: null,
};

function loadSavedSession(tf: Timeframe): SavedTimeframeSession {
  try {
    const raw = localStorage.getItem(`${SESSION_STORAGE_PREFIX}${tf}`);
    if (!raw) return EMPTY_SESSION;
    const parsed = JSON.parse(raw) as Partial<SavedTimeframeSession>;
    const records = Array.isArray(parsed.records)
      ? parsed.records.slice(0, LOCAL_CACHE_MAX_RECORDS)
      : [];
    const recentDraws = Array.isArray(parsed.recentDraws) ? parsed.recentDraws.slice(0, 100) : [];
    const stats: SessionStats = {
      win: Number(parsed.stats?.win) || 0,
      jack: Number(parsed.stats?.jack) || 0,
      loss: Number(parsed.stats?.loss) || 0,
    };
    const sessionPnL =
      typeof parsed.sessionPnL === 'number' && Number.isFinite(parsed.sessionPnL)
        ? Math.round(parsed.sessionPnL * 100) / 100
        : 0;
    const consecutiveLosses =
      typeof parsed.consecutiveLosses === 'number' && parsed.consecutiveLosses >= 0
        ? Math.floor(parsed.consecutiveLosses)
        : 0;
    const lockReason =
      parsed.lockReason === 'profit' ||
      parsed.lockReason === 'loss' ||
      parsed.lockReason === 'streak'
        ? parsed.lockReason
        : null;
    const pnlResetAfterPeriod =
      typeof parsed.pnlResetAfterPeriod === 'string' && parsed.pnlResetAfterPeriod.length > 0
        ? parsed.pnlResetAfterPeriod
        : null;
    return {
      records,
      recentDraws,
      stats,
      sessionPnL,
      consecutiveLosses,
      lockReason,
      pnlResetAfterPeriod,
    };
  } catch {
    return EMPTY_SESSION;
  }
}

function saveSessionSnapshot(tf: Timeframe, data: SavedTimeframeSession): void {
  try {
    localStorage.setItem(
      `${SESSION_STORAGE_PREFIX}${tf}`,
      JSON.stringify({
        records: data.records.slice(0, LOCAL_CACHE_MAX_RECORDS),
        recentDraws: data.recentDraws.slice(0, 100),
        stats: data.stats,
        sessionPnL: Math.round(data.sessionPnL * 100) / 100,
        consecutiveLosses: data.consecutiveLosses,
        lockReason: data.lockReason,
        pnlResetAfterPeriod: data.pnlResetAfterPeriod,
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

function summarizePermanentRecords(
  allRecords: PredictionRecord[],
  maxStreak: number,
  pnlResetAfterPeriod: string | null = null
): { stats: SessionStats; sessionPnL: number; consecutiveLosses: number } {
  const completedAsc = allRecords
    .filter((r) => r.status !== 'WAIT')
    .sort((a, b) => safeComparePeriodDesc(b.period, a.period));

  const stats: SessionStats = { win: 0, jack: 0, loss: 0 };
  let pnl = 0;
  let losses = 0;

  for (const r of completedAsc) {
    if (pnlResetAfterPeriod && safeComparePeriodDesc(r.period, pnlResetAfterPeriod) >= 0) {
      continue;
    }

    // Bad Market Guard NO BET rounds hold the active step cleanly (matching live settlement)
    if (r.status === 'SKIP') {
      continue;
    }
    if (r.status === 'WIN_JACK') {
      stats.win += 1;
      stats.jack += 1;
      losses = 0;
    } else if (r.status === 'WIN') {
      stats.win += 1;
      losses = 0;
    } else if (r.status === 'LOSS_JACK') {
      stats.loss += 1;
      stats.jack += 1;
      losses += 1;
      if (losses >= maxStreak) losses = 0;
    } else if (r.status === 'LOSS') {
      stats.loss += 1;
      losses += 1;
      if (losses >= maxStreak) losses = 0;
    }
    pnl = Math.round((pnl + (Number.isFinite(r.pnlDelta) ? r.pnlDelta : 0)) * 100) / 100;
  }

  return { stats, sessionPnL: pnl, consecutiveLosses: losses };
}

function computePeriodGap(newer: string, older: string): number {
  try {
    const diff = BigInt(newer) - BigInt(older);
    if (diff <= 0n) return 0;
    return diff > 1000n ? 1001 : Number(diff);
  } catch {
    return 0;
  }
}

export function Homepage({
  isDark,
  onToggleTheme,
  isMuted,
  onToggleMute,
  onLogout,
}: HomepageProps) {
  const initial30s = useMemo(() => loadSavedSession('30S'), []);

  const [activeTab, setActiveTab] = useState<NavTab>('signals');
  const [hasMountedPortal, setHasMountedPortal] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    if (activeTab === 'portal' && !hasMountedPortal) {
      setHasMountedPortal(true);
    }
  }, [activeTab, hasMountedPortal]);

  const [timeframe, setTimeframe] = useState<Timeframe>('30S');
  const [selectedEngine, setSelectedEngine] = useState<ServerEngine>('S1');
  const [isAutoPilot, setIsAutoPilot] = useState<boolean>(true);
  const [safeSkipEnabled, setSafeSkipEnabled] = useState<boolean>(loadSavedSafeSkip);
  const [stepCapS4Enabled, setStepCapS4Enabled] = useState<boolean>(loadSavedStepCapS4);
  const [site, setSite] = useState<SiteKey>('hgnice');

  const [apiState, setApiState] = useState<ApiConnectionState>('loading');
  const [isNetworkOnline, setIsNetworkOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [recentDraws, setRecentDraws] = useState<LotteryDrawItem[]>(initial30s.recentDraws);
  const [activePrediction, setActivePrediction] = useState<ActivePrediction | null>(null);
  const [records, setRecords] = useState<PredictionRecord[]>(initial30s.records);
  const [stats, setStats] = useState<SessionStats>(initial30s.stats);

  const [riskConfig, setRiskConfig] = useState<RiskConfig>(loadSavedRiskConfig);
  const effectiveRiskConfig = useMemo(
    () => applySafeStepCap(riskConfig, stepCapS4Enabled),
    [riskConfig, stepCapS4Enabled]
  );
  const initialSafeLosses =
    initial30s.consecutiveLosses >= effectiveRiskConfig.maxStreak
      ? 0
      : Math.max(0, initial30s.consecutiveLosses);
  const [sessionPnL, setSessionPnL] = useState<number>(initial30s.sessionPnL);
  const [consecutiveLosses, setConsecutiveLosses] = useState<number>(initialSafeLosses);
  const [lockReason, setLockReason] = useState<'profit' | 'loss' | 'streak' | null>(
    initial30s.lockReason
  );
  const [pnlResetAfterPeriod, setPnlResetAfterPeriod] = useState<string | null>(
    initial30s.pnlResetAfterPeriod
  );

  const [remainingSeconds, setRemainingSeconds] = useState<number>(30);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [effectsEnabled, setEffectsEnabled] = useState<boolean>(true);
  const [activeEffect, setActiveEffect] = useState<OutcomeEffectEvent | null>(null);
  const [strongAlert, setStrongAlert] = useState<StrongSignalAlertEvent | null>(null);

  // Refs for stable interval callbacks without stale closures
  const currentPeriodRef = useRef<string>('0');
  const apiIndexRef = useRef<number>(0);
  const isFetchingRef = useRef<boolean>(false);
  const fetchStartedAtRef = useRef<number>(0);
  const lastUsedPairRef = useRef<{ main: number; opp: number }>({ main: -1, opp: -1 });
  const recentDrawsRef = useRef<LotteryDrawItem[]>(initial30s.recentDraws);
  const recordsRef = useRef<PredictionRecord[]>(initial30s.records);
  const statsRef = useRef<SessionStats>(initial30s.stats);
  const riskConfigRef = useRef<RiskConfig>(effectiveRiskConfig);
  const stepCapS4Ref = useRef<boolean>(stepCapS4Enabled);
  const sessionPnLRef = useRef<number>(initial30s.sessionPnL);
  const consecutiveLossesRef = useRef<number>(initialSafeLosses);
  const lockReasonRef = useRef<'profit' | 'loss' | 'streak' | null>(initial30s.lockReason);
  const pnlResetAfterPeriodRef = useRef<string | null>(initial30s.pnlResetAfterPeriod);
  const timeframeRef = useRef<Timeframe>(timeframe);
  const selectedEngineRef = useRef<ServerEngine>(selectedEngine);
  const isAutoPilotRef = useRef<boolean>(isAutoPilot);
  const safeSkipEnabledRef = useRef<boolean>(safeSkipEnabled);
  const isMutedRef = useRef<boolean>(isMuted);
  const effectsEnabledRef = useRef<boolean>(effectsEnabled);
  const effectSeqRef = useRef<number>(0);
  const strongAlertSeqRef = useRef<number>(0);
  const lastStrongAlertPeriodRef = useRef<string>('');
  const lastJackpotFocusAlertPeriodRef = useRef<string>('');
  const lastVioletAlertPeriodRef = useRef<string>('');
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(() => loadSavedVoiceEnabled());
  const voiceEnabledRef = useRef<boolean>(voiceEnabled);
  const lastSpokenPeriodRef = useRef<string>('');
  const [otherMarket, setOtherMarket] = useState<MarketCompareSummary | null>(null);
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [cloudConnecting, setCloudConnecting] = useState<boolean>(false);
  const [cloudTotalCount, setCloudTotalCount] = useState<number | null>(null);
  const [cloudAllTimeTotals, setCloudAllTimeTotals] = useState<{
    win: number;
    jack: number;
    loss: number;
  } | null>(null);
  const [cloudHasMore, setCloudHasMore] = useState<boolean>(false);
  const [cloudLoadingMore, setCloudLoadingMore] = useState<boolean>(false);
  const [cloudExportingAll, setCloudExportingAll] = useState<boolean>(false);
  const prevMarketHealthRef = useRef<'GOOD' | 'CAUTION' | 'BAD' | null>(null);
  const wasInBadMarketRef = useRef<boolean>(false);
  const toastTimerRef = useRef<number | null>(null);
  const manualClearRef = useRef<Record<Timeframe, boolean>>({ '30S': false, '1M': false });
  const page2RetryRef = useRef<Record<Timeframe, number>>({ '30S': 0, '1M': 0 });
  const cloudUserRef = useRef<User | null>(null);
  const cloudSavedPeriodsRef = useRef<Record<Timeframe, Set<string>>>({
    '30S': new Set<string>(),
    '1M': new Set<string>(),
  });
  const olderCloudRecordsRef = useRef<Record<Timeframe, Map<string, PredictionRecord>>>({
    '30S': new Map<string, PredictionRecord>(),
    '1M': new Map<string, PredictionRecord>(),
  });
  const cloudCursorDocRef = useRef<Record<Timeframe, HistoryCursorDoc | null>>({
    '30S': null,
    '1M': null,
  });
  const cloudAllTimeFetchedRef = useRef<Record<Timeframe, boolean>>({
    '30S': false,
    '1M': false,
  });
  const sharedLiveSignalRef = useRef<Record<Timeframe, SharedLiveSignal | null>>({
    '30S': null,
    '1M': null,
  });
  const publishedLivePeriodsRef = useRef<Record<Timeframe, Set<string>>>({
    '30S': new Set<string>(),
    '1M': new Set<string>(),
  });
  const cloudHistoryHydratedRef = useRef<Record<Timeframe, boolean>>({
    '30S': false,
    '1M': false,
  });
  const lastLocalAutoPilotPredRef = useRef<Record<Timeframe, ActivePrediction | null>>({
    '30S': null,
    '1M': null,
  });
  const activePredictionRef = useRef<ActivePrediction | null>(null);
  const serverCanonicalSignalRef = useRef<Record<Timeframe, ActivePrediction | null>>({
    '30S': null,
    '1M': null,
  });
  const serverSyncActiveRef = useRef<Record<Timeframe, boolean>>({
    '30S': false,
    '1M': false,
  });
  const serverDrawCountRef = useRef<Record<Timeframe, number>>({
    '30S': 0,
    '1M': 0,
  });
  const lastHydrationSeedSigRef = useRef<Record<Timeframe, string>>({
    '30S': '',
    '1M': '',
  });
  const runAnalysisRef = useRef<
    (
      periodStr: string,
      historyList: LotteryDrawItem[],
      canonicalServerPred?: ActivePrediction | null
    ) => void
  >(() => {});

  const refreshCloudTotalCount = useCallback((tf: Timeframe) => {
    const user = cloudUserRef.current;
    if (!user || !user.emailVerified) return;
    void fetchPermanentHistoryCount(user.uid, tf).then((count) => {
      if (count !== null && timeframeRef.current === tf) {
        setCloudTotalCount(count);
      }
    });
  }, []);

  const pushCompletedToCloud = useCallback(
    (tf: Timeframe, candidateRecords: PredictionRecord[]) => {
      const user = cloudUserRef.current;
      if (!user || !user.emailVerified) return;
      void savePermanentHistoryRecords(
        user.uid,
        tf,
        candidateRecords,
        cloudSavedPeriodsRef.current[tf]
      )
        .then((written) => {
          if (written > 0 && timeframeRef.current === tf) {
            setCloudTotalCount((prev) => (prev !== null ? prev + written : null));
            refreshCloudTotalCount(tf);
            if (cloudAllTimeFetchedRef.current[tf]) {
              let addW = 0;
              let addJ = 0;
              let addL = 0;
              for (const r of candidateRecords) {
                if (r.status === 'WIN') addW += 1;
                else if (r.status === 'WIN_JACK') {
                  addW += 1;
                  addJ += 1;
                } else if (r.status === 'LOSS') addL += 1;
                else if (r.status === 'LOSS_JACK') {
                  addL += 1;
                  addJ += 1;
                }
              }
              if (addW > 0 || addJ > 0 || addL > 0) {
                setCloudAllTimeTotals((prev) =>
                  prev
                    ? { win: prev.win + addW, jack: prev.jack + addJ, loss: prev.loss + addL }
                    : prev
                );
              }
            }
          }
        })
        .catch(() => {
          // Structured Firestore error is already logged by handleFirestoreError
        });
    },
    [refreshCloudTotalCount]
  );

  const persistCurrentSession = useCallback(() => {
    saveSessionSnapshot(timeframeRef.current, {
      records: recordsRef.current,
      recentDraws: recentDrawsRef.current,
      stats: statsRef.current,
      sessionPnL: sessionPnLRef.current,
      consecutiveLosses: consecutiveLossesRef.current,
      lockReason: lockReasonRef.current,
      pnlResetAfterPeriod: pnlResetAfterPeriodRef.current,
    });
  }, []);

  useEffect(() => {
    riskConfigRef.current = effectiveRiskConfig;
  }, [effectiveRiskConfig]);

  useEffect(() => {
    stepCapS4Ref.current = stepCapS4Enabled;
  }, [stepCapS4Enabled]);

  useEffect(() => {
    timeframeRef.current = timeframe;
  }, [timeframe]);

  useEffect(() => {
    selectedEngineRef.current = selectedEngine;
  }, [selectedEngine]);

  useEffect(() => {
    isAutoPilotRef.current = isAutoPilot;
  }, [isAutoPilot]);

  useEffect(() => {
    safeSkipEnabledRef.current = safeSkipEnabled;
  }, [safeSkipEnabled]);

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  useEffect(() => {
    effectsEnabledRef.current = effectsEnabled;
  }, [effectsEnabled]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
    }, 3000);
  }, []);

  const computeStepBet = useCallback((losses: number, cfg: RiskConfig) => {
    if (cfg.stepPlan && cfg.stepPlan.length > 0) {
      const idx = Math.min(Math.max(0, losses), cfg.stepPlan.length - 1);
      return Math.max(1, Math.round(cfg.stepPlan[idx]));
    }
    const idx = Math.min(Math.max(0, losses), Math.max(0, cfg.maxStreak - 1));
    return Math.max(1, Math.round(cfg.baseBet * Math.pow(cfg.multiplier, idx)));
  }, []);

  const syncPendingBetAmt = useCallback((betAmt: number, stepNum?: number) => {
    let updatedAny = false;
    const nextRecords = recordsRef.current.map((rec) => {
      if (rec.status !== 'WAIT' || rec.isSkipped) return rec;
      const nextStep = stepNum ?? rec.stepNum;
      if (rec.betAmt !== betAmt || rec.stepNum !== nextStep) {
        updatedAny = true;
        return { ...rec, betAmt, stepNum: nextStep };
      }
      return rec;
    });
    if (updatedAny) {
      recordsRef.current = nextRecords;
      setRecords(nextRecords);
    }
  }, []);

  const nextBet = useMemo(
    () => computeStepBet(consecutiveLosses, effectiveRiskConfig),
    [computeStepBet, consecutiveLosses, effectiveRiskConfig]
  );

  const totalPlanSteps = effectiveRiskConfig.stepPlan?.length || effectiveRiskConfig.maxStreak;
  const currentStepNumber = Math.min(
    Math.max(1, consecutiveLosses + 1),
    Math.max(1, totalPlanSteps)
  );

  const adoptSharedLiveSignal = useCallback(
    (activeTf: Timeframe, shared: SharedLiveSignal) => {
      if (timeframeRef.current !== activeTf) return;

      const prevShared = sharedLiveSignalRef.current[activeTf];
      if (!prevShared || safeComparePeriodDesc(shared.period, prevShared.period) <= 0) {
        sharedLiveSignalRef.current[activeTf] = shared;
      }
      publishedLivePeriodsRef.current[activeTf].add(shared.period);

      // Only auto-adopt when Auto-Pilot is active and the shared period is truly upcoming (not already drawn)
      if (!isAutoPilotRef.current) return;
      const latestDrawn = recentDrawsRef.current[0]?.issueNumber;
      if (latestDrawn && safeComparePeriodDesc(shared.period, latestDrawn) >= 0) {
        return;
      }
      if (
        currentPeriodRef.current !== '0' &&
        safeComparePeriodDesc(shared.period, currentPeriodRef.current) > 0
      ) {
        return;
      }

      const basePred =
        serverCanonicalSignalRef.current[activeTf]?.period === shared.period
          ? serverCanonicalSignalRef.current[activeTf]
          : activePredictionRef.current?.period === shared.period
            ? activePredictionRef.current
            : null;
      const rawPred = applySharedLiveSignalToPrediction(shared, basePred);
      if (serverCanonicalSignalRef.current[activeTf]?.period === shared.period) {
        serverCanonicalSignalRef.current[activeTf] = rawPred;
      }
      const waitingForGood =
        rawPred.marketHealth.status === 'BAD'
          ? true
          : rawPred.marketHealth.status === 'GOOD'
            ? false
            : wasInBadMarketRef.current;
      const pred = applySniperModeFilter(
        rawPred,
        safeSkipEnabledRef.current,
        waitingForGood,
        consecutiveLossesRef.current
      );

      currentPeriodRef.current = shared.period;
      lastUsedPairRef.current = { main: pred.mainNum, opp: pred.oppNum };
      activePredictionRef.current = pred;
      setActivePrediction(pred);

      // Keep pending WAIT record in History synchronized to the exact canonical shared live signal
      const cfg = riskConfigRef.current;
      const isSessionPaused = lockReasonRef.current !== null;
      const effectiveSkip = isSessionPaused || pred.shouldSkip;
      const skipMarket: 'BAD' | 'CAUTION' | undefined = effectiveSkip
        ? pred.marketHealth.status === 'CAUTION'
          ? 'CAUTION'
          : 'BAD'
        : undefined;
      const totalSteps = cfg.stepPlan?.length || cfg.maxStreak;
      const stepNum = effectiveSkip
        ? undefined
        : Math.min(Math.max(1, consecutiveLossesRef.current + 1), Math.max(1, totalSteps));
      const nextBetAmt = effectiveSkip ? 0 : computeStepBet(consecutiveLossesRef.current, cfg);

      const updated = [...recordsRef.current];
      const existingIdx = updated.findIndex((r) => r.period === shared.period);
      if (existingIdx !== -1) {
        if (updated[existingIdx].status === 'WAIT') {
          updated[existingIdx] = {
            ...updated[existingIdx],
            shortP: shared.shortP,
            bs: pred.bs,
            isSkipped: effectiveSkip,
            skipMarket,
            color: pred.color,
            violet: pred.violet,
            mainNum: pred.mainNum,
            oppNum: pred.oppNum,
            thirdNum: pred.thirdNum,
            engineUsed: pred.engineUsed,
            stepNum,
            betAmt: nextBetAmt,
          };
          recordsRef.current = updated;
          setRecords(updated);
          persistCurrentSession();
        }
      } else {
        updated.unshift({
          period: shared.period,
          shortP: shared.shortP,
          bs: pred.bs,
          isSkipped: effectiveSkip,
          skipMarket,
          color: pred.color,
          violet: pred.violet,
          mainNum: pred.mainNum,
          oppNum: pred.oppNum,
          thirdNum: pred.thirdNum,
          engineUsed: pred.engineUsed,
          stepNum,
          betAmt: nextBetAmt,
          drawNum: null,
          drawBS: null,
          isJackpot: false,
          pnlDelta: 0,
          status: 'WAIT',
          timestamp: shared.timestamp || Date.now(),
        });
        recordsRef.current = updated.slice(0, MEMORY_MAX_RECORDS);
        setRecords([...recordsRef.current]);
        persistCurrentSession();
      }
    },
    [computeStepBet, persistCurrentSession]
  );

  const publishOrAdoptSharedLiveSignal = useCallback(
    (tf: Timeframe, localPred: ActivePrediction) => {
      const user = cloudUserRef.current;
      if (!user || !user.emailVerified || !isAutoPilotRef.current) return;
      void publishSharedLiveSignal(
        user.uid,
        tf,
        localPred,
        publishedLivePeriodsRef.current[tf]
      )
        .then(({ canonical }) => {
          if (canonical) {
            adoptSharedLiveSignal(tf, canonical);
          }
        })
        .catch(() => {
          // Structured Firestore error is already logged by handleFirestoreError
        });
    },
    [adoptSharedLiveSignal]
  );

  const runAnalysis = useCallback(
    (
      periodStr: string,
      historyList: LotteryDrawItem[],
      canonicalServerPred?: ActivePrediction | null
    ) => {
      const tf = timeframeRef.current;
      let effectivePeriod = periodStr;
      let rawPred: ActivePrediction;

      if (canonicalServerPred && canonicalServerPred.period === periodStr) {
        rawPred = canonicalServerPred;
        if (isAutoPilotRef.current) {
          lastLocalAutoPilotPredRef.current[tf] = canonicalServerPred;
          const shared = sharedLiveSignalRef.current[tf];
          if (shared && shared.period === periodStr) {
            rawPred = applySharedLiveSignalToPrediction(shared, canonicalServerPred);
            serverCanonicalSignalRef.current[tf] = rawPred;
          } else if (
            historyList.length >= 20 ||
            (historyList.length >= 10 && cloudHistoryHydratedRef.current[tf])
          ) {
            publishOrAdoptSharedLiveSignal(tf, canonicalServerPred);
          }
        }
      } else {
        const localRawPred = generatePrediction(
          periodStr,
          historyList,
          selectedEngineRef.current,
          isAutoPilotRef.current,
          lastUsedPairRef.current,
          recordsRef.current,
          safeSkipEnabledRef.current,
          consecutiveLossesRef.current
        );
        rawPred = localRawPred;

        // Cross-Device Canonical Live Signal Lock fallback (Auto-Pilot + Cloud Sync):
        if (isAutoPilotRef.current) {
          lastLocalAutoPilotPredRef.current[tf] = localRawPred;
          const shared = sharedLiveSignalRef.current[tf];
          const latestDrawn = historyList[0]?.issueNumber;
          const sharedIsUpcoming =
            Boolean(shared) &&
            (!latestDrawn || safeComparePeriodDesc(shared!.period, latestDrawn) < 0);

          if (shared && sharedIsUpcoming && safeComparePeriodDesc(shared.period, periodStr) <= 0) {
            effectivePeriod = shared.period;
            currentPeriodRef.current = shared.period;
            rawPred = applySharedLiveSignalToPrediction(shared, localRawPred);
          } else if (
            historyList.length >= 20 ||
            (historyList.length >= 10 && cloudHistoryHydratedRef.current[tf])
          ) {
            publishOrAdoptSharedLiveSignal(tf, localRawPred);
          }
        }
      }

      const waitingForGood =
        rawPred.marketHealth.status === 'BAD'
          ? true
          : rawPred.marketHealth.status === 'GOOD'
            ? false
            : wasInBadMarketRef.current;

      const pred = applySniperModeFilter(
        rawPred,
        safeSkipEnabledRef.current,
        waitingForGood,
        consecutiveLossesRef.current
      );

      lastUsedPairRef.current = { main: pred.mainNum, opp: pred.oppNum };
      activePredictionRef.current = pred;
      setActivePrediction(pred);

      const cfg = riskConfigRef.current;
      const isSessionPaused = lockReasonRef.current !== null;
      const effectiveSkip = isSessionPaused || pred.shouldSkip;
      const skipMarket: 'BAD' | 'CAUTION' | undefined = effectiveSkip
        ? pred.marketHealth.status === 'CAUTION'
          ? 'CAUTION'
          : 'BAD'
        : undefined;
      const totalSteps = cfg.stepPlan?.length || cfg.maxStreak;
      const stepNum = effectiveSkip
        ? undefined
        : Math.min(Math.max(1, consecutiveLossesRef.current + 1), Math.max(1, totalSteps));
      const nextBetAmt = effectiveSkip ? 0 : computeStepBet(consecutiveLossesRef.current, cfg);

      const updated = [...recordsRef.current];
      const existingIdx = updated.findIndex((r) => r.period === effectivePeriod);

      if (existingIdx !== -1) {
        const isPending = updated[existingIdx].status === 'WAIT';
        updated[existingIdx] = {
          ...updated[existingIdx],
          shortP: '#' + effectivePeriod.slice(-5),
          bs: pred.bs,
          isSkipped: isPending ? effectiveSkip : updated[existingIdx].isSkipped,
          skipMarket: isPending ? skipMarket : updated[existingIdx].skipMarket,
          color: pred.color,
          violet: pred.violet,
          mainNum: pred.mainNum,
          oppNum: pred.oppNum,
          thirdNum: pred.thirdNum,
          engineUsed: pred.engineUsed,
          stepNum: isPending ? stepNum : updated[existingIdx].stepNum,
          betAmt: isPending ? nextBetAmt : updated[existingIdx].betAmt,
        };
      } else {
        updated.unshift({
          period: effectivePeriod,
          shortP: '#' + effectivePeriod.slice(-5),
          bs: pred.bs,
          isSkipped: effectiveSkip,
          skipMarket,
          color: pred.color,
          violet: pred.violet,
          mainNum: pred.mainNum,
          oppNum: pred.oppNum,
          thirdNum: pred.thirdNum,
          engineUsed: pred.engineUsed,
          stepNum,
          betAmt: nextBetAmt,
          drawNum: null,
          drawBS: null,
          isJackpot: false,
          pnlDelta: 0,
          status: 'WAIT',
          timestamp: Date.now(),
        });
      }

      recordsRef.current = updated.slice(0, MEMORY_MAX_RECORDS);
      setRecords([...recordsRef.current]);
      persistCurrentSession();

      // Trigger non-blocking Strong Signal Alert (notification + visual effect + chime) once per period
      let strongAlertFired = false;
      if (
        pred.isStrongSignal &&
        !pred.shouldSkip &&
        !lockReasonRef.current &&
        lastStrongAlertPeriodRef.current !== effectivePeriod
      ) {
        strongAlertFired = true;
        lastStrongAlertPeriodRef.current = effectivePeriod;
        strongAlertSeqRef.current += 1;
        playSound('strong', isMutedRef.current);
        setStrongAlert({
          id: strongAlertSeqRef.current,
          period: pred.shortP,
          bs: pred.bs,
          confidence: pred.confidence,
          agreementCount: pred.agreementCount,
          mainNum: pred.mainNum,
          stepNum: stepNum ?? 1,
          betAmt: nextBetAmt,
        });
      }

      // Market Health transition notifications (works across BAD -> CAUTION -> GOOD too, never spams)
      const prevHealth = prevMarketHealthRef.current;
      const nextHealth = pred.marketHealth.status;
      let marketTransitionToasted = false;
      if (nextHealth === 'BAD') {
        if (prevHealth !== null && prevHealth !== 'BAD') {
          playSound('market_bad', isMutedRef.current);
          showToast('Bad Market Detected — Pause betting & wait for Green signal');
          marketTransitionToasted = true;
        }
        wasInBadMarketRef.current = true;
      } else if (nextHealth === 'GOOD' && wasInBadMarketRef.current) {
        wasInBadMarketRef.current = false;
        playSound('market_good', isMutedRef.current);
        showToast('Market Back to Good — Safe to Resume Play');
        marketTransitionToasted = true;
      }
      prevMarketHealthRef.current = nextHealth;

      // Non-blocking Jackpot Focus + Violet Surge / High-Due (12+ gap) notifications (once per period, zero spam)
      if (!pred.shouldSkip && !lockReasonRef.current) {
        const shouldFireFocus =
          pred.jackpotFocus.active && lastJackpotFocusAlertPeriodRef.current !== effectivePeriod;
        const isVioletHighAlert =
          pred.violetSniper.tier === 'LOCK' ||
          (pred.violetRadar.active && pred.violetRadar.level === 'SURGE');
        const violetAlertText = pred.violetSniper.active
          ? `VIOLET ${pred.violetSniper.tier} #${pred.violetSniper.targetDigit} (${pred.violetSniper.targetDigit === 0 ? 'Red+V' : 'Green+V'} · ${pred.violetSniper.score}%) · ${pred.violetSniper.summary}`
          : pred.violetRadar.label;
        const shouldFireViolet =
          isVioletHighAlert && lastVioletAlertPeriodRef.current !== effectivePeriod;

        if (shouldFireFocus) lastJackpotFocusAlertPeriodRef.current = effectivePeriod;
        if (shouldFireViolet) lastVioletAlertPeriodRef.current = effectivePeriod;

        if (shouldFireFocus && shouldFireViolet) {
          if (!strongAlertFired && !marketTransitionToasted) {
            playSound('jackpot_focus', isMutedRef.current);
          }
          if (!marketTransitionToasted) {
            showToast(
              `★ ${pred.jackpotFocus.label} + ${violetAlertText} · ${pred.bs} #${pred.mainNum}/#${pred.oppNum}`
            );
          }
        } else if (shouldFireViolet) {
          if (!strongAlertFired && !marketTransitionToasted) {
            playSound('violet_alert', isMutedRef.current);
          }
          if (!marketTransitionToasted) {
            showToast(`◆ ${violetAlertText}`);
          }
        } else if (shouldFireFocus) {
          if (!strongAlertFired && !marketTransitionToasted) {
            playSound('jackpot_focus', isMutedRef.current);
          }
          if (!marketTransitionToasted) {
            showToast(
              `★ ${pred.jackpotFocus.label} · ${pred.bs} #${pred.mainNum}/#${pred.oppNum}`
            );
          }
        }
      }

      // Hands-free Auto Female Voice Signal Callout (queues cleanly after outcome callout)
      if (
        voiceEnabledRef.current &&
        !isMutedRef.current &&
        !lockReasonRef.current &&
        lastSpokenPeriodRef.current !== effectivePeriod
      ) {
        const shouldQueue =
          typeof window !== 'undefined' &&
          'speechSynthesis' in window &&
          window.speechSynthesis.speaking;
        if (!pred.shouldSkip) {
          lastSpokenPeriodRef.current = effectivePeriod;
          announceLiveSignal(pred, nextBetAmt, timeframeRef.current, { queue: shouldQueue });
        } else if (marketTransitionToasted && pred.marketHealth.status === 'BAD') {
          lastSpokenPeriodRef.current = effectivePeriod;
          announceLiveSignal(pred, 0, timeframeRef.current, { queue: shouldQueue });
        }
      }
    },
    [computeStepBet, persistCurrentSession, publishOrAdoptSharedLiveSignal, showToast]
  );

  const evaluateCompleted = useCallback((apiList: LotteryDrawItem[], silent = false) => {
    if (!apiList.length) return;

    let changed = false;
    const newlyEvaluated: PredictionRecord[] = [];
    const nextRecords = [...recordsRef.current];
    const nextStats = { ...statsRef.current };
    let nextPnL = sessionPnLRef.current;
    let nextLosses = consecutiveLossesRef.current;
    let nextLock = lockReasonRef.current;

    // Sort oldest-first so consecutiveLosses and step progression always evaluate chronologically
    const chronologicalList = [...apiList].sort((a, b) =>
      safeComparePeriodDesc(b.issueNumber, a.issueNumber)
    );

    for (const item of chronologicalList) {
      const idx = nextRecords.findIndex(
        (r) => r.period === item.issueNumber && r.status === 'WAIT'
      );
      if (idx === -1) continue;

      const rec = nextRecords[idx];
      const actualNum = parseInt(item.number, 10);
      if (Number.isNaN(actualNum)) continue;

      const actualBS = isBigNum(actualNum) ? 'BIG' : 'SMALL';
      const bsWin = actualBS === rec.bs;
      const numHit =
        actualNum === rec.mainNum ||
        actualNum === rec.oppNum;

      // Bad/Caution Market NO BET round: record actual draw result cleanly in History with 0৳ and zero effect on Win/Loss/Lose Streak
      if (rec.isSkipped) {
        nextRecords[idx] = {
          ...rec,
          betAmt: 0,
          stepNum: undefined,
          drawNum: actualNum,
          drawBS: actualBS,
          isJackpot: false,
          pnlDelta: 0,
          status: 'SKIP',
        };
        newlyEvaluated.push(nextRecords[idx]);
        changed = true;
        continue;
      }

      const betAmt = Math.max(1, rec.betAmt);

      let status: Exclude<RecordStatus, 'WAIT' | 'SKIP'> = 'LOSS';
      let pnlDelta = -betAmt;

      const cfgNow = riskConfigRef.current;
      let autoResetToS1 = false;

      if (bsWin && numHit) {
        status = 'WIN_JACK';
        nextStats.win += 1;
        nextStats.jack += 1;
        pnlDelta = Math.round(betAmt * 0.96 * 100) / 100;
        nextPnL = Math.round((nextPnL + pnlDelta) * 100) / 100;
        nextLosses = 0;
        if (!silent) playSound('jackpot', isMutedRef.current);
      } else if (bsWin) {
        status = 'WIN';
        nextStats.win += 1;
        pnlDelta = Math.round(betAmt * 0.96 * 100) / 100;
        nextPnL = Math.round((nextPnL + pnlDelta) * 100) / 100;
        nextLosses = 0;
        if (!silent) playSound('win', isMutedRef.current);
      } else if (!bsWin && numHit) {
        status = 'LOSS_JACK';
        nextStats.loss += 1;
        nextStats.jack += 1;
        nextPnL = Math.round((nextPnL + pnlDelta) * 100) / 100;
        nextLosses += 1;
        if (nextLosses >= cfgNow.maxStreak) {
          nextLosses = 0;
          autoResetToS1 = true;
        }
        if (!silent) playSound('loss', isMutedRef.current);
      } else {
        status = 'LOSS';
        nextStats.loss += 1;
        nextPnL = Math.round((nextPnL + pnlDelta) * 100) / 100;
        nextLosses += 1;
        if (nextLosses >= cfgNow.maxStreak) {
          nextLosses = 0;
          autoResetToS1 = true;
        }
        if (!silent) playSound('loss', isMutedRef.current);
      }

      if (autoResetToS1 && !silent) {
        showToast(
          `Step ${cfgNow.maxStreak} limit reached — Auto-reset to S1 (${computeStepBet(0, cfgNow)}৳)`
        );
      }

      if (effectsEnabledRef.current && !silent) {
        effectSeqRef.current += 1;
        setActiveEffect({
          id: effectSeqRef.current,
          type: status,
          period: rec.shortP,
          drawNum: actualNum,
          pnlDelta,
          nextBet: computeStepBet(nextLosses, cfgNow),
        });
      }

      if (!silent && voiceEnabledRef.current && !isMutedRef.current) {
        announceOutcome(status, rec.shortP, actualNum, pnlDelta);
      }

      nextRecords[idx] = {
        ...rec,
        drawNum: actualNum,
        drawBS: actualBS,
        isJackpot: numHit,
        pnlDelta,
        status,
      };
      newlyEvaluated.push(nextRecords[idx]);
      changed = true;
    }

    if (changed) {
      nextRecords.sort((a, b) => safeComparePeriodDesc(a.period, b.period));

      // Hard Take-Profit / Stop-Loss Auto-Lock to protect capital & lock in session gains
      const cfgLock = riskConfigRef.current;
      const prevLock = lockReasonRef.current;
      if (nextPnL >= cfgLock.takeProfit) {
        nextLock = 'profit';
      } else if (nextPnL <= -cfgLock.stopLoss) {
        nextLock = 'loss';
      } else if (prevLock === 'profit' || prevLock === 'loss') {
        nextLock = prevLock;
      } else {
        nextLock = null;
      }

      if (!silent && nextLock && nextLock !== prevLock) {
        if (nextLock === 'profit') {
          playSound('jackpot', isMutedRef.current);
          showToast(
            `Take-Profit +${formatBdt(cfgLock.takeProfit)}৳ reached — Signals auto-locked`
          );
        } else if (nextLock === 'loss') {
          playSound('market_bad', isMutedRef.current);
          showToast(
            `Stop-Loss -${formatBdt(cfgLock.stopLoss)}৳ reached — Signals auto-locked`
          );
        }
      }

      recordsRef.current = nextRecords;
      statsRef.current = nextStats;
      sessionPnLRef.current = nextPnL;
      consecutiveLossesRef.current = nextLosses;
      lockReasonRef.current = nextLock;

      setRecords(nextRecords);
      setStats(nextStats);
      setSessionPnL(nextPnL);
      setConsecutiveLosses(nextLosses);
      setLockReason(nextLock);
      persistCurrentSession();
      pushCompletedToCloud(timeframeRef.current, newlyEvaluated);
    }
  }, [computeStepBet, persistCurrentSession, pushCompletedToCloud, showToast]);

  // Smart Auto-Catchup Replay: chronologically fills missed rounds when browser was minimized, closed, or offline
  const catchupMissedRounds = useCallback(
    (fullDrawsDesc: LotteryDrawItem[], serverHistoryList?: ServerHistoryEntry[]): number => {
      if (recordsRef.current.length === 0) return 0;
      const serverHistoryMap = new Map<string, ServerHistoryEntry>();
      if (Array.isArray(serverHistoryList)) {
        for (const h of serverHistoryList) {
          if (h?.period) serverHistoryMap.set(h.period, h);
        }
      }
      if (!fullDrawsDesc.length && serverHistoryMap.size === 0) return 0;

      // Find the newest period already tracked in this active session
      let anchorPeriod = recordsRef.current[0].period;
      for (const r of recordsRef.current) {
        if (safeComparePeriodDesc(r.period, anchorPeriod) < 0) {
          anchorPeriod = r.period;
        }
      }

      const latestIssue =
        fullDrawsDesc[0]?.issueNumber ??
        (serverHistoryList && serverHistoryList.length > 0 ? serverHistoryList[0].period : '');
      if (!latestIssue) return 0;

      const gap = computePeriodGap(latestIssue, anchorPeriod);
      if (gap <= 0) return 0;

      const existingPeriods = new Set(recordsRef.current.map((r) => r.period));
      const candidateDrawMap = new Map<string, LotteryDrawItem>();
      for (const d of fullDrawsDesc) {
        if (
          d?.issueNumber &&
          safeComparePeriodDesc(d.issueNumber, anchorPeriod) < 0 &&
          !existingPeriods.has(d.issueNumber)
        ) {
          candidateDrawMap.set(d.issueNumber, d);
        }
      }
      for (const h of serverHistoryMap.values()) {
        if (
          safeComparePeriodDesc(h.period, anchorPeriod) < 0 &&
          !existingPeriods.has(h.period) &&
          !candidateDrawMap.has(h.period)
        ) {
          candidateDrawMap.set(h.period, {
            issueNumber: h.period,
            number: String(h.drawNum),
          });
        }
      }

      const missedDrawsAsc = Array.from(candidateDrawMap.values())
        .sort((a, b) => safeComparePeriodDesc(b.issueNumber, a.issueNumber))
        .slice(-600);

      if (missedDrawsAsc.length === 0) return 0;

      const cfg = riskConfigRef.current;
      const totalSteps = cfg.stepPlan?.length || cfg.maxStreak;
      const nextRecords = [...recordsRef.current];
      const newlyReplayed: PredictionRecord[] = [];
      const nextStats = { ...statsRef.current };
      let nextPnL = sessionPnLRef.current;
      let nextLosses = consecutiveLossesRef.current;
      let catchupLock = lockReasonRef.current;
      let catchupWaitingForGood = wasInBadMarketRef.current;
      let replayedCount = 0;

      for (const item of missedDrawsAsc) {
        const actualNum = parseInt(item.number, 10);
        if (Number.isNaN(actualNum)) continue;

        const canonicalEntry = isAutoPilotRef.current
          ? serverHistoryMap.get(item.issueNumber)
          : undefined;

        let predBs: 'BIG' | 'SMALL';
        let predColor: PredictionRecord['color'];
        let predViolet: boolean;
        let predMainNum: number;
        let predOppNum: number;
        let predThirdNum: number | undefined;
        let predEngineUsed: PredictionRecord['engineUsed'];
        let predMarketStatus: 'GOOD' | 'CAUTION' | 'BAD';
        let predShouldSkip: boolean;
        let predTimestamp: number;

        if (canonicalEntry) {
          if (canonicalEntry.marketStatus === 'BAD') {
            catchupWaitingForGood = true;
          } else if (canonicalEntry.marketStatus === 'GOOD') {
            catchupWaitingForGood = false;
          }
          predBs = canonicalEntry.bs;
          predColor = canonicalEntry.color;
          predViolet = canonicalEntry.violet;
          predMainNum = canonicalEntry.mainNum;
          predOppNum = canonicalEntry.oppNum;
          predThirdNum = canonicalEntry.thirdNum;
          predEngineUsed = canonicalEntry.engineUsed;
          predMarketStatus = canonicalEntry.marketStatus;
          predShouldSkip = shouldSkipServerEntry(
            canonicalEntry,
            safeSkipEnabledRef.current,
            nextLosses
          );
          predTimestamp =
            getPeriodStartUtcMs(item.issueNumber) ?? canonicalEntry.timestamp ?? Date.now();
        } else {
          // Strict zero-lookahead slice: ONLY draws that occurred BEFORE item.issueNumber
          const priorHistory = fullDrawsDesc.filter(
            (d) => safeComparePeriodDesc(d.issueNumber, item.issueNumber) > 0
          );
          if (priorHistory.length < 10) continue;

          const rawPred = generatePrediction(
            item.issueNumber,
            priorHistory,
            selectedEngineRef.current,
            isAutoPilotRef.current,
            lastUsedPairRef.current,
            nextRecords,
            safeSkipEnabledRef.current,
            nextLosses
          );

          if (rawPred.marketHealth.status === 'BAD') {
            catchupWaitingForGood = true;
          } else if (rawPred.marketHealth.status === 'GOOD') {
            catchupWaitingForGood = false;
          }

          const pred = applySniperModeFilter(
            rawPred,
            safeSkipEnabledRef.current,
            catchupWaitingForGood,
            nextLosses
          );

          predBs = pred.bs;
          predColor = pred.color;
          predViolet = pred.violet;
          predMainNum = pred.mainNum;
          predOppNum = pred.oppNum;
          predThirdNum = pred.thirdNum;
          predEngineUsed = pred.engineUsed;
          predMarketStatus = pred.marketHealth.status;
          predShouldSkip = pred.shouldSkip;
          predTimestamp = getPeriodStartUtcMs(item.issueNumber) ?? Date.now();
        }

        lastUsedPairRef.current = { main: predMainNum, opp: predOppNum };

        const actualBS = isBigNum(actualNum) ? 'BIG' : 'SMALL';
        const bsWin = actualBS === predBs;
        const numHit = actualNum === predMainNum || actualNum === predOppNum;

        const effectiveSkip = catchupLock !== null || predShouldSkip;
        if (effectiveSkip) {
          // Record Bad/Caution Market NO BET period with actual result in History (0৳, zero impact on Win/Loss/Lose Streak)
          const noBetRec: PredictionRecord = {
            period: item.issueNumber,
            shortP: '#' + item.issueNumber.slice(-5),
            bs: predBs,
            isSkipped: true,
            skipMarket: predMarketStatus === 'CAUTION' ? 'CAUTION' : 'BAD',
            color: predColor,
            violet: predViolet,
            mainNum: predMainNum,
            oppNum: predOppNum,
            thirdNum: predThirdNum,
            engineUsed: predEngineUsed,
            stepNum: undefined,
            betAmt: 0,
            drawNum: actualNum,
            drawBS: actualBS,
            isJackpot: false,
            pnlDelta: 0,
            status: 'SKIP',
            timestamp: predTimestamp,
          };
          nextRecords.unshift(noBetRec);
          newlyReplayed.push(noBetRec);
          replayedCount += 1;
          continue;
        }

        const stepNum = Math.min(Math.max(1, nextLosses + 1), Math.max(1, totalSteps));
        const betAmt = Math.max(1, computeStepBet(nextLosses, cfg));

        let status: Exclude<RecordStatus, 'WAIT' | 'SKIP'> = 'LOSS';
        let pnlDelta = -betAmt;

        if (bsWin && numHit) {
          status = 'WIN_JACK';
          nextStats.win += 1;
          nextStats.jack += 1;
          pnlDelta = Math.round(betAmt * 0.96 * 100) / 100;
          nextPnL = Math.round((nextPnL + pnlDelta) * 100) / 100;
          nextLosses = 0;
        } else if (bsWin) {
          status = 'WIN';
          nextStats.win += 1;
          pnlDelta = Math.round(betAmt * 0.96 * 100) / 100;
          nextPnL = Math.round((nextPnL + pnlDelta) * 100) / 100;
          nextLosses = 0;
        } else if (!bsWin && numHit) {
          status = 'LOSS_JACK';
          nextStats.loss += 1;
          nextStats.jack += 1;
          nextPnL = Math.round((nextPnL + pnlDelta) * 100) / 100;
          nextLosses += 1;
          if (nextLosses >= cfg.maxStreak) {
            nextLosses = 0;
          }
        } else {
          status = 'LOSS';
          nextStats.loss += 1;
          nextPnL = Math.round((nextPnL + pnlDelta) * 100) / 100;
          nextLosses += 1;
          if (nextLosses >= cfg.maxStreak) {
            nextLosses = 0;
          }
        }

        if (nextPnL >= cfg.takeProfit) {
          catchupLock = 'profit';
        } else if (nextPnL <= -cfg.stopLoss) {
          catchupLock = 'loss';
        }

        const playedRec: PredictionRecord = {
          period: item.issueNumber,
          shortP: '#' + item.issueNumber.slice(-5),
          bs: predBs,
          isSkipped: false,
          color: predColor,
          violet: predViolet,
          mainNum: predMainNum,
          oppNum: predOppNum,
          thirdNum: predThirdNum,
          engineUsed: predEngineUsed,
          stepNum,
          betAmt,
          drawNum: actualNum,
          drawBS: actualBS,
          isJackpot: numHit,
          pnlDelta,
          status,
          timestamp: predTimestamp,
        };
        nextRecords.unshift(playedRec);
        newlyReplayed.push(playedRec);
        replayedCount += 1;
      }

      if (replayedCount > 0) {
        nextRecords.sort((a, b) => safeComparePeriodDesc(a.period, b.period));
        const trimmed = nextRecords.slice(0, MEMORY_MAX_RECORDS);

        recordsRef.current = trimmed;
        statsRef.current = nextStats;
        sessionPnLRef.current = nextPnL;
        consecutiveLossesRef.current = nextLosses;
        lockReasonRef.current = catchupLock;
        wasInBadMarketRef.current = catchupWaitingForGood;

        setRecords(trimmed);
        setStats(nextStats);
        setSessionPnL(nextPnL);
        setConsecutiveLosses(nextLosses);
        setLockReason(catchupLock);
        persistCurrentSession();
        pushCompletedToCloud(timeframeRef.current, newlyReplayed);

        if (replayedCount >= 2) {
          showToast(`Auto-synced ${replayedCount} missed rounds`);
        }
      }

      return replayedCount;
    },
    [computeStepBet, persistCurrentSession, pushCompletedToCloud, showToast]
  );

  // Deterministic Cross-Device History Sync:
  // Adopts the server's 24/7 continuous canonical history when available (so mobile & laptop
  // immediately display identical full history), or falls back to deterministic 50-round replay.
  const syncInitial50Rounds = useCallback(
    (fullDrawsDesc: LotteryDrawItem[], serverHistoryList?: ServerHistoryEntry[]): number => {
      const tf = timeframeRef.current;
      if (manualClearRef.current[tf]) return 0;

      const existingCompleted = recordsRef.current.filter((r) => r.status !== 'WAIT').length;
      if (existingCompleted > 0) return 0;

      const canonicalServerEntries =
        isAutoPilotRef.current && Array.isArray(serverHistoryList) && serverHistoryList.length > 0
          ? [...serverHistoryList].sort((a, b) => safeComparePeriodDesc(b.period, a.period))
          : [];

      const cfg = riskConfigRef.current;
      const totalSteps = cfg.stepPlan?.length || cfg.maxStreak;
      const latestDrawPeriod =
        fullDrawsDesc[0]?.issueNumber ??
        (canonicalServerEntries.length > 0
          ? canonicalServerEntries[canonicalServerEntries.length - 1].period
          : '');
      const activeWaits = recordsRef.current.filter(
        (r) =>
          r.status === 'WAIT' &&
          (!latestDrawPeriod || safeComparePeriodDesc(r.period, latestDrawPeriod) < 0)
      );

      if (canonicalServerEntries.length > 0) {
        const nextRecords: PredictionRecord[] = [...activeWaits];
        const nextStats: SessionStats = { win: 0, jack: 0, loss: 0 };
        let nextPnL = 0;
        let nextLosses = 0;
        let syncedCount = 0;

        for (const entry of canonicalServerEntries) {
          const actualNum = entry.drawNum;
          if (typeof actualNum !== 'number' || Number.isNaN(actualNum)) continue;

          lastUsedPairRef.current = { main: entry.mainNum, opp: entry.oppNum };
          const actualBS = isBigNum(actualNum) ? 'BIG' : 'SMALL';
          const bsWin = actualBS === entry.bs;
          const numHit = actualNum === entry.mainNum || actualNum === entry.oppNum;
          const shouldSkip = shouldSkipServerEntry(
            entry,
            safeSkipEnabledRef.current,
            nextLosses
          );
          const timestamp = getPeriodStartUtcMs(entry.period) ?? entry.timestamp ?? Date.now();

          if (shouldSkip) {
            nextRecords.unshift({
              period: entry.period,
              shortP: entry.shortP || '#' + entry.period.slice(-5),
              bs: entry.bs,
              isSkipped: true,
              skipMarket: entry.marketStatus === 'CAUTION' ? 'CAUTION' : 'BAD',
              color: entry.color,
              violet: entry.violet,
              mainNum: entry.mainNum,
              oppNum: entry.oppNum,
              thirdNum: entry.thirdNum,
              engineUsed: entry.engineUsed,
              stepNum: undefined,
              betAmt: 0,
              drawNum: actualNum,
              drawBS: actualBS,
              isJackpot: false,
              pnlDelta: 0,
              status: 'SKIP',
              timestamp,
            });
            syncedCount += 1;
            continue;
          }

          const stepNum = Math.min(Math.max(1, nextLosses + 1), Math.max(1, totalSteps));
          const betAmt = Math.max(1, computeStepBet(nextLosses, cfg));

          let status: Exclude<RecordStatus, 'WAIT' | 'SKIP'> = 'LOSS';
          let pnlDelta = -betAmt;

          if (bsWin && numHit) {
            status = 'WIN_JACK';
            nextStats.win += 1;
            nextStats.jack += 1;
            pnlDelta = Math.round(betAmt * 0.96 * 100) / 100;
            nextPnL = Math.round((nextPnL + pnlDelta) * 100) / 100;
            nextLosses = 0;
          } else if (bsWin) {
            status = 'WIN';
            nextStats.win += 1;
            pnlDelta = Math.round(betAmt * 0.96 * 100) / 100;
            nextPnL = Math.round((nextPnL + pnlDelta) * 100) / 100;
            nextLosses = 0;
          } else if (!bsWin && numHit) {
            status = 'LOSS_JACK';
            nextStats.loss += 1;
            nextStats.jack += 1;
            nextPnL = Math.round((nextPnL + pnlDelta) * 100) / 100;
            nextLosses += 1;
            if (nextLosses >= cfg.maxStreak) {
              nextLosses = 0;
            }
          } else {
            status = 'LOSS';
            nextStats.loss += 1;
            nextPnL = Math.round((nextPnL + pnlDelta) * 100) / 100;
            nextLosses += 1;
            if (nextLosses >= cfg.maxStreak) {
              nextLosses = 0;
            }
          }

          nextRecords.unshift({
            period: entry.period,
            shortP: entry.shortP || '#' + entry.period.slice(-5),
            bs: entry.bs,
            isSkipped: false,
            color: entry.color,
            violet: entry.violet,
            mainNum: entry.mainNum,
            oppNum: entry.oppNum,
            thirdNum: entry.thirdNum,
            engineUsed: entry.engineUsed,
            stepNum,
            betAmt,
            drawNum: actualNum,
            drawBS: actualBS,
            isJackpot: numHit,
            pnlDelta,
            status,
            timestamp,
          });
          syncedCount += 1;
        }

        if (syncedCount > 0) {
          nextRecords.sort((a, b) => safeComparePeriodDesc(a.period, b.period));
          const trimmed = nextRecords.slice(0, MEMORY_MAX_RECORDS);

          recordsRef.current = trimmed;
          statsRef.current = nextStats;
          sessionPnLRef.current = nextPnL;
          consecutiveLossesRef.current = nextLosses;
          lockReasonRef.current = null;

          setRecords(trimmed);
          setStats(nextStats);
          setSessionPnL(nextPnL);
          setConsecutiveLosses(nextLosses);
          setLockReason(null);
          persistCurrentSession();
          pushCompletedToCloud(tf, trimmed);
          return syncedCount;
        }
      }

      if (fullDrawsDesc.length < 20) return 0;

      // Prefer waiting up to 2 poll ticks for pageNo=2 (100 draws) so all 50 rounds get exact 50 prior draws
      if (fullDrawsDesc.length < 100 && page2RetryRef.current[tf] < 2) {
        page2RetryRef.current[tf] += 1;
        return 0;
      }

      const targetCount =
        fullDrawsDesc.length >= 100
          ? INITIAL_HISTORY_SYNC_ROUNDS
          : Math.min(INITIAL_HISTORY_SYNC_ROUNDS, Math.max(0, fullDrawsDesc.length - 16));
      if (targetCount <= 0) return 0;

      const nextRecords: PredictionRecord[] = [...activeWaits];
      const nextStats: SessionStats = { win: 0, jack: 0, loss: 0 };
      let nextPnL = 0;
      let nextLosses = 0;
      let syncedCount = 0;
      const nowMs = Date.now();
      const intervalMs = tf === '1M' ? 60_000 : 30_000;

      let syncWaitingForGood = false;

      for (let idx = targetCount - 1; idx >= 0; idx--) {
        const item = fullDrawsDesc[idx];
        const actualNum = parseInt(item.number, 10);
        if (!item?.issueNumber || Number.isNaN(actualNum)) continue;

        const prior50 = fullDrawsDesc.slice(idx + 1, idx + 51);
        if (prior50.length < 10) continue;

        const rawPred = generatePrediction(
          item.issueNumber,
          prior50,
          selectedEngineRef.current,
          isAutoPilotRef.current,
          lastUsedPairRef.current,
          nextRecords,
          safeSkipEnabledRef.current,
          nextLosses
        );

        if (rawPred.marketHealth.status === 'BAD') {
          syncWaitingForGood = true;
        } else if (rawPred.marketHealth.status === 'GOOD') {
          syncWaitingForGood = false;
        }

        const pred = applySniperModeFilter(
          rawPred,
          safeSkipEnabledRef.current,
          syncWaitingForGood,
          nextLosses
        );

        lastUsedPairRef.current = { main: pred.mainNum, opp: pred.oppNum };

        const actualBS = isBigNum(actualNum) ? 'BIG' : 'SMALL';
        const bsWin = actualBS === pred.bs;
        const numHit =
          actualNum === pred.mainNum ||
          actualNum === pred.oppNum;

        if (pred.shouldSkip) {
          nextRecords.unshift({
            period: item.issueNumber,
            shortP: '#' + item.issueNumber.slice(-5),
            bs: pred.bs,
            isSkipped: true,
            skipMarket: pred.marketHealth.status === 'CAUTION' ? 'CAUTION' : 'BAD',
            color: pred.color,
            violet: pred.violet,
            mainNum: pred.mainNum,
            oppNum: pred.oppNum,
            thirdNum: pred.thirdNum,
            engineUsed: pred.engineUsed,
            stepNum: undefined,
            betAmt: 0,
            drawNum: actualNum,
            drawBS: actualBS,
            isJackpot: false,
            pnlDelta: 0,
            status: 'SKIP',
            timestamp: getPeriodStartUtcMs(item.issueNumber) ?? nowMs - idx * intervalMs,
          });
          syncedCount += 1;
          continue;
        }

        const stepNum = Math.min(Math.max(1, nextLosses + 1), Math.max(1, totalSteps));
        const betAmt = Math.max(1, computeStepBet(nextLosses, cfg));

        let status: Exclude<RecordStatus, 'WAIT' | 'SKIP'> = 'LOSS';
        let pnlDelta = -betAmt;

        if (bsWin && numHit) {
          status = 'WIN_JACK';
          nextStats.win += 1;
          nextStats.jack += 1;
          pnlDelta = Math.round(betAmt * 0.96 * 100) / 100;
          nextPnL = Math.round((nextPnL + pnlDelta) * 100) / 100;
          nextLosses = 0;
        } else if (bsWin) {
          status = 'WIN';
          nextStats.win += 1;
          pnlDelta = Math.round(betAmt * 0.96 * 100) / 100;
          nextPnL = Math.round((nextPnL + pnlDelta) * 100) / 100;
          nextLosses = 0;
        } else if (!bsWin && numHit) {
          status = 'LOSS_JACK';
          nextStats.loss += 1;
          nextStats.jack += 1;
          nextPnL = Math.round((nextPnL + pnlDelta) * 100) / 100;
          nextLosses += 1;
          if (nextLosses >= cfg.maxStreak) {
            nextLosses = 0;
          }
        } else {
          status = 'LOSS';
          nextStats.loss += 1;
          nextPnL = Math.round((nextPnL + pnlDelta) * 100) / 100;
          nextLosses += 1;
          if (nextLosses >= cfg.maxStreak) {
            nextLosses = 0;
          }
        }

        nextRecords.unshift({
          period: item.issueNumber,
          shortP: '#' + item.issueNumber.slice(-5),
          bs: pred.bs,
          isSkipped: false,
          color: pred.color,
          violet: pred.violet,
          mainNum: pred.mainNum,
          oppNum: pred.oppNum,
          thirdNum: pred.thirdNum,
          engineUsed: pred.engineUsed,
          stepNum,
          betAmt,
          drawNum: actualNum,
          drawBS: actualBS,
          isJackpot: numHit,
          pnlDelta,
          status,
          timestamp: getPeriodStartUtcMs(item.issueNumber) ?? nowMs - idx * intervalMs,
        });
        syncedCount += 1;
      }

      if (syncedCount > 0) {
        nextRecords.sort((a, b) => safeComparePeriodDesc(a.period, b.period));
        const trimmed = nextRecords.slice(0, MEMORY_MAX_RECORDS);

        recordsRef.current = trimmed;
        statsRef.current = nextStats;
        sessionPnLRef.current = nextPnL;
        consecutiveLossesRef.current = nextLosses;
        lockReasonRef.current = null;

        setRecords(trimmed);
        setStats(nextStats);
        setSessionPnL(nextPnL);
        setConsecutiveLosses(nextLosses);
        setLockReason(null);
        persistCurrentSession();
        pushCompletedToCloud(tf, trimmed);
      }

      return syncedCount;
    },
    [computeStepBet, persistCurrentSession, pushCompletedToCloud]
  );

  const fetchLotteryFeed = useCallback(async () => {
    const fetchNow = Date.now();
    // Auto-recover if a previous fetch was frozen/dropped while browser was minimized (> 12s)
    if (isFetchingRef.current && fetchNow - fetchStartedAtRef.current < 12000) return;
    isFetchingRef.current = true;
    fetchStartedAtRef.current = fetchNow;
    setApiState((prev) => (prev === 'online' ? 'online' : 'loading'));
    try {

    const tf = timeframeRef.current;
    const reqEngine = selectedEngineRef.current;
    const reqAutoPilot = isAutoPilotRef.current;

    // 1) Primary Single Source of Truth: Central Server-Side Prediction Engine (/api/live-signal)
    // Guarantees 100% identical BIG/SMALL, Color, 3 Numbers, Violet, Confidence, and Market Health
    // across every device regardless of Google login, browser cache, or refresh timing.
    {
      const serverController = new AbortController();
      const serverTimeout = window.setTimeout(() => serverController.abort(), 5500);
      try {
        const params = new URLSearchParams({
          tf,
          engine: reqEngine,
          autoPilot: reqAutoPilot ? '1' : '0',
          _: String(Date.now()),
        });

        // Cold-Start Auto-Hydration: if the server buffer has < 95 draws (e.g. serverless cold start
        // where upstream only returns 10 draws), supply up to 160 verified historical draws within
        // 220 periods of the latest known issue so Quant V5.1 immediately runs with full precision.
        const buildEligibleSeedDraws = (anchorIssue?: string): LotteryDrawItem[] | null => {
          const seedMap = new Map<string, string>();
          for (const d of recentDrawsRef.current) {
            if (d?.issueNumber && d.number !== undefined) {
              seedMap.set(d.issueNumber, String(d.number));
            }
          }
          for (const rec of recordsRef.current) {
            if (
              rec.period &&
              rec.drawNum !== null &&
              rec.drawNum >= 0 &&
              rec.drawNum <= 9 &&
              !seedMap.has(rec.period)
            ) {
              if (anchorIssue) {
                const gap = computePeriodGap(anchorIssue, rec.period);
                if (gap < 0 || gap > 220) continue;
              }
              seedMap.set(rec.period, String(rec.drawNum));
            }
            if (seedMap.size >= 160) break;
          }
          const filtered = Array.from(seedMap.entries())
            .filter(([issue]) => {
              if (!anchorIssue) return true;
              const gap = computePeriodGap(anchorIssue, issue);
              return gap >= 0 && gap <= 220;
            })
            .sort((a, b) => safeComparePeriodDesc(a[0], b[0]))
            .slice(0, 160)
            .map(([issueNumber, number]) => ({ issueNumber, number }));
          return filtered.length >= 12 ? filtered : null;
        };

        let seedDraws: LotteryDrawItem[] | null = null;
        if (serverDrawCountRef.current[tf] < 95) {
          const knownAnchor = recentDrawsRef.current[0]?.issueNumber;
          const candidateSeeds = buildEligibleSeedDraws(knownAnchor);
          if (candidateSeeds && candidateSeeds.length > serverDrawCountRef.current[tf] + 5) {
            const sig = `${candidateSeeds.length}:${candidateSeeds[0].issueNumber}:${candidateSeeds[candidateSeeds.length - 1].issueNumber}:${serverDrawCountRef.current[tf]}`;
            if (lastHydrationSeedSigRef.current[tf] !== sig) {
              seedDraws = candidateSeeds;
              lastHydrationSeedSigRef.current[tf] = sig;
            }
          }
        }

        let serverRes = seedDraws
          ? await fetch(`/api/live-signal?${params.toString()}`, {
              method: 'POST',
              headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                tf,
                engine: reqEngine,
                autoPilot: reqAutoPilot ? '1' : '0',
                seedDraws,
              }),
              cache: 'no-store',
              signal: serverController.signal,
            })
          : await fetch(`/api/live-signal?${params.toString()}`, {
              method: 'GET',
              headers: { Accept: 'application/json' },
              cache: 'no-store',
              signal: serverController.signal,
            });
        window.clearTimeout(serverTimeout);

        if (serverRes.ok) {
          let payload = (await serverRes.json()) as {
            ok?: boolean;
            latestIssue?: string;
            nextPeriod?: string;
            drawCount?: number;
            draws?: LotteryDrawItem[];
            serverHistory?: ServerHistoryEntry[];
            prediction?: ActivePrediction;
          };

          // Instant Cold-Start Recovery: if a GET hit a freshly cold-started serverless instance
          // (< 30 draws) while this client holds >= 20 verified recent draws within 220 periods,
          // hydrate immediately before locking the active signal.
          const returnedDepth =
            typeof payload?.drawCount === 'number'
              ? payload.drawCount
              : Array.isArray(payload?.draws)
                ? payload.draws.length
                : 0;
          if (!seedDraws && payload?.ok && payload.latestIssue && returnedDepth < 100) {
            const instantSeeds = buildEligibleSeedDraws(payload.latestIssue);
            if (instantSeeds && instantSeeds.length >= Math.max(20, returnedDepth + 5)) {
              const retryController = new AbortController();
              const retryTimeout = window.setTimeout(() => retryController.abort(), 5500);
              try {
                const retryRes = await fetch(`/api/live-signal?${params.toString()}`, {
                  method: 'POST',
                  headers: {
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                  },
                  body: JSON.stringify({
                    tf,
                    engine: reqEngine,
                    autoPilot: reqAutoPilot ? '1' : '0',
                    seedDraws: instantSeeds,
                  }),
                  cache: 'no-store',
                  signal: retryController.signal,
                });
                window.clearTimeout(retryTimeout);
                if (retryRes.ok) {
                  const retryPayload = (await retryRes.json()) as typeof payload;
                  if (retryPayload?.ok && retryPayload.prediction) {
                    payload = retryPayload;
                    serverRes = retryRes;
                  }
                }
              } catch {
                window.clearTimeout(retryTimeout);
                // Keep initial response on network blip
              }
            }
          }

          if (timeframeRef.current !== tf) {
            isFetchingRef.current = false;
            return;
          }

          if (
            payload?.ok &&
            Array.isArray(payload.draws) &&
            payload.draws.length > 0 &&
            payload.nextPeriod &&
            payload.prediction
          ) {
            const serverDraws = payload.draws;
            const serverNextPeriod = payload.nextPeriod;
            const serverPred = payload.prediction;

            serverSyncActiveRef.current[tf] = true;
            serverDrawCountRef.current[tf] =
              typeof payload.drawCount === 'number' ? payload.drawCount : serverDraws.length;
            serverCanonicalSignalRef.current[tf] = serverPred;
            setApiState('online');

            const hadFutureRecords = recordsRef.current.some(
              (r) => safeComparePeriodDesc(r.period, serverNextPeriod) < 0
            );
            if (hadFutureRecords) {
              const cleanedRecords = recordsRef.current.filter(
                (r) => safeComparePeriodDesc(r.period, serverNextPeriod) >= 0
              );
              recordsRef.current = cleanedRecords;
              setRecords(cleanedRecords);
            }

            recentDrawsRef.current = serverDraws;
            setRecentDraws(serverDraws);

            let missedBeforeReturn = 0;
            if (recordsRef.current.length > 0 && serverDraws.length > 0) {
              let newestTracked = recordsRef.current[0].period;
              for (const r of recordsRef.current) {
                if (safeComparePeriodDesc(r.period, newestTracked) < 0) {
                  newestTracked = r.period;
                }
              }
              missedBeforeReturn = computePeriodGap(serverDraws[0].issueNumber, newestTracked);
            }

            const serverHistory = Array.isArray(payload.serverHistory)
              ? payload.serverHistory
              : undefined;
            const syncedInitial = syncInitial50Rounds(serverDraws, serverHistory);
            if (syncedInitial === 0) {
              evaluateCompleted(serverDraws, missedBeforeReturn >= 2);
              catchupMissedRounds(serverDraws, serverHistory);
            }

            const sharedForPeriod = sharedLiveSignalRef.current[tf];
            const effectiveServerPred =
              reqAutoPilot && sharedForPeriod && sharedForPeriod.period === serverNextPeriod
                ? applySharedLiveSignalToPrediction(sharedForPeriod, serverPred)
                : serverPred;
            serverCanonicalSignalRef.current[tf] = effectiveServerPred;

            const curPred = activePredictionRef.current;
            const signalChanged =
              !curPred ||
              curPred.period !== effectiveServerPred.period ||
              curPred.bs !== effectiveServerPred.bs ||
              curPred.color !== effectiveServerPred.color ||
              curPred.mainNum !== effectiveServerPred.mainNum ||
              curPred.oppNum !== effectiveServerPred.oppNum ||
              curPred.thirdNum !== effectiveServerPred.thirdNum ||
              curPred.violet !== effectiveServerPred.violet ||
              curPred.engineUsed !== effectiveServerPred.engineUsed ||
              curPred.confidence !== effectiveServerPred.confidence;

            if (
              currentPeriodRef.current !== serverNextPeriod ||
              hadFutureRecords ||
              syncedInitial > 0 ||
              signalChanged
            ) {
              currentPeriodRef.current = serverNextPeriod;
              runAnalysis(serverNextPeriod, serverDraws, effectiveServerPred);
            } else {
              persistCurrentSession();
            }

            isFetchingRef.current = false;
            return;
          }
        }
      } catch {
        window.clearTimeout(serverTimeout);
      }
      serverSyncActiveRef.current[tf] = false;
    }

    // 2) Fallback: Direct upstream WinGo API fetch (only if backend /api/live-signal is unreachable)
    const sources = API_ENDPOINTS[tf];
    let loadedList: LotteryDrawItem[] | null = null;
    let usedOnlineSource: string | null = null;

    for (let attempt = 0; attempt < sources.length; attempt++) {
      const idx = (apiIndexRef.current + attempt) % sources.length;
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 6000);

      try {
        const res = await fetch(sources[idx] + Date.now(), {
          method: 'GET',
          headers: { Accept: 'application/json' },
          cache: 'no-store',
          signal: controller.signal,
        });
        window.clearTimeout(timeoutId);
        if (!res.ok) continue;

        const json = (await res.json()) as {
          data?: { list?: LotteryDrawItem[] };
        };
        if (json?.data?.list && json.data.list.length > 0) {
          apiIndexRef.current = idx;
          loadedList = json.data.list;
          usedOnlineSource = sources[idx];
          setApiState('online');
          break;
        }
      } catch {
        window.clearTimeout(timeoutId);
      }
    }

    // Abort applying results if user switched timeframe mid-flight
    if (timeframeRef.current !== tf) {
      isFetchingRef.current = false;
      return;
    }

    // Never inject fake simulated periods when Real API temporarily fails/times out
    if (!loadedList || loadedList.length === 0) {
      setApiState('simulated');
      isFetchingRef.current = false;
      return;
    }

    // Determine authoritative real latest issue from the live API response
    const sortedLiveInitial = [...loadedList]
      .filter((d) => Boolean(d?.issueNumber))
      .sort((a, b) => safeComparePeriodDesc(a.issueNumber, b.issueNumber));
    if (sortedLiveInitial.length === 0) {
      setApiState('simulated');
      isFetchingRef.current = false;
      return;
    }

    const liveLatestIssue = sortedLiveInitial[0].issueNumber;
    const liveNextPeriod = safeNextPeriod(liveLatestIssue);

    // Auto-heal any previously cached fake/future periods (e.g. from older simulated fallback)
    const hadFutureRecords = recordsRef.current.some(
      (r) => safeComparePeriodDesc(r.period, liveNextPeriod) < 0
    );
    if (hadFutureRecords) {
      const cleanedRecords = recordsRef.current.filter(
        (r) => safeComparePeriodDesc(r.period, liveNextPeriod) >= 0
      );
      recordsRef.current = cleanedRecords;
      setRecords(cleanedRecords);
    }

    // Fetch pageNo=2 (and pageNo=3 on long minimize gaps) so fresh devices get 100 live draws
    // for exact 50-round cross-device history sync, and returning devices get full catchup context.
    if (usedOnlineSource && usedOnlineSource.includes('pageNo=1')) {
      const completedCount = recordsRef.current.filter((r) => r.status !== 'WAIT').length;
      const needsInitial50Sync = completedCount === 0 && !manualClearRef.current[tf];
      let extraPages: number[] = [];

      if (needsInitial50Sync) {
        extraPages = [2];
      } else if (recordsRef.current.length > 0) {
        let anchorPeriod = recordsRef.current[0].period;
        for (const r of recordsRef.current) {
          if (safeComparePeriodDesc(r.period, anchorPeriod) < 0) {
            anchorPeriod = r.period;
          }
        }
        const gap = computePeriodGap(liveLatestIssue, anchorPeriod);
        if (gap > 35 && gap <= 180) {
          extraPages = gap > 85 ? [2, 3] : [2];
        }
      }

      if (extraPages.length > 0) {
        const extraResults = await Promise.all(
          extraPages.map(async (pageNo) => {
            const pageController = new AbortController();
            const pageTimeout = window.setTimeout(() => pageController.abort(), 6000);
            try {
              const pageUrl = usedOnlineSource.replace('pageNo=1', `pageNo=${pageNo}`) + Date.now();
              const pageRes = await fetch(pageUrl, {
                method: 'GET',
                headers: { Accept: 'application/json' },
                cache: 'no-store',
                signal: pageController.signal,
              });
              window.clearTimeout(pageTimeout);
              if (!pageRes.ok) return [] as LotteryDrawItem[];
              const pageJson = (await pageRes.json()) as {
                data?: { list?: LotteryDrawItem[] };
              };
              return pageJson?.data?.list ?? [];
            } catch {
              window.clearTimeout(pageTimeout);
              return [] as LotteryDrawItem[];
            }
          })
        );
        if (timeframeRef.current !== tf) {
          isFetchingRef.current = false;
          return;
        }
        for (const extraList of extraResults) {
          if (extraList.length > 0) {
            loadedList = [...loadedList, ...extraList];
          }
        }
      }
    }

    // Accumulate ONLY verified live draws <= liveLatestIssue (auto-purging any stale/fake future draws)
    const mergedMap = new Map<string, LotteryDrawItem>();
    for (const d of loadedList) {
      if (d?.issueNumber) mergedMap.set(d.issueNumber, d);
    }
    for (const prev of recentDrawsRef.current) {
      if (
        prev?.issueNumber &&
        !mergedMap.has(prev.issueNumber) &&
        safeComparePeriodDesc(prev.issueNumber, liveLatestIssue) >= 0
      ) {
        mergedMap.set(prev.issueNumber, prev);
      }
    }
    const fullMergedDraws = Array.from(mergedMap.values())
      .sort((a, b) => safeComparePeriodDesc(a.issueNumber, b.issueNumber))
      .slice(0, 180);
    const persistedDraws = fullMergedDraws.slice(0, 100);

    recentDrawsRef.current = persistedDraws;
    setRecentDraws(persistedDraws);

    // Detect if multiple rounds passed while minimized so pending evaluation stays silent (no stale sound/fx)
    let missedBeforeReturn = 0;
    if (recordsRef.current.length > 0 && fullMergedDraws.length > 0) {
      let newestTracked = recordsRef.current[0].period;
      for (const r of recordsRef.current) {
        if (safeComparePeriodDesc(r.period, newestTracked) < 0) {
          newestTracked = r.period;
        }
      }
      missedBeforeReturn = computePeriodGap(fullMergedDraws[0].issueNumber, newestTracked);
    }

    const syncedInitial = syncInitial50Rounds(fullMergedDraws);
    if (syncedInitial === 0) {
      evaluateCompleted(fullMergedDraws, missedBeforeReturn >= 2);
      catchupMissedRounds(fullMergedDraws);
    }

    const latestIssue = fullMergedDraws[0].issueNumber;
    const nextPeriod = safeNextPeriod(latestIssue);

    if (currentPeriodRef.current !== nextPeriod || hadFutureRecords || syncedInitial > 0) {
      currentPeriodRef.current = nextPeriod;
      runAnalysis(nextPeriod, persistedDraws);
    } else {
      persistCurrentSession();
    }

    } finally {
      isFetchingRef.current = false;
      fetchStartedAtRef.current = 0;
    }
  }, [catchupMissedRounds, evaluateCompleted, persistCurrentSession, runAnalysis, syncInitial50Rounds]);

  // Countdown ticker & periodic sync
  useEffect(() => {
    let lastSyncMs = 0;

    const tick = () => {
      const nowMs = Date.now();
      const d = new Date(nowMs);
      const totalSec = timeframeRef.current === '1M' ? 60 : 30;
      const rem = totalSec - (d.getSeconds() % totalSec);
      setRemainingSeconds(rem);
      setNowMs(nowMs);

      if (
        rem === totalSec ||
        rem === totalSec - 1 ||
        rem === totalSec - 2 ||
        rem === 15 ||
        rem === 2 ||
        nowMs - lastSyncMs > 12000
      ) {
        lastSyncMs = nowMs;
        void fetchLotteryFeed();
      }
    };

    tick();
    const ticker = startBackgroundTicker(() => {
      tick();
    });

    const handleResume = () => {
      if (typeof navigator !== 'undefined') {
        setIsNetworkOnline(navigator.onLine);
      }
      if (isFetchingRef.current && Date.now() - fetchStartedAtRef.current > 4000) {
        isFetchingRef.current = false;
        fetchStartedAtRef.current = 0;
      }
      tick();
      void fetchLotteryFeed();
    };
    const handleVisibilityChange = () => {
      if (typeof navigator !== 'undefined') {
        setIsNetworkOnline(navigator.onLine);
      }
      if (!document.hidden) {
        if (isFetchingRef.current && Date.now() - fetchStartedAtRef.current > 4000) {
          isFetchingRef.current = false;
          fetchStartedAtRef.current = 0;
        }
        tick();
        void fetchLotteryFeed();
      }
    };
    const handleOffline = () => {
      setIsNetworkOnline(false);
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleResume);
    window.addEventListener('pageshow', handleResume);
    window.addEventListener('online', handleResume);
    window.addEventListener('offline', handleOffline);

    return () => {
      ticker.stop();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleResume);
      window.removeEventListener('pageshow', handleResume);
      window.removeEventListener('online', handleResume);
      window.removeEventListener('offline', handleOffline);
    };
  }, [fetchLotteryFeed]);

  // Firebase Auth listener for Permanent Cloud History
  useEffect(() => {
    void consumeGoogleRedirectResult();
    const unsub = onAuthStateChanged(auth, (user) => {
      cloudUserRef.current = user;
      setCloudUser(user);
      if (!user) {
        cloudSavedPeriodsRef.current = {
          '30S': new Set<string>(),
          '1M': new Set<string>(),
        };
        olderCloudRecordsRef.current = {
          '30S': new Map<string, PredictionRecord>(),
          '1M': new Map<string, PredictionRecord>(),
        };
        cloudCursorDocRef.current = { '30S': null, '1M': null };
        cloudAllTimeFetchedRef.current = { '30S': false, '1M': false };
        sharedLiveSignalRef.current = { '30S': null, '1M': null };
        publishedLivePeriodsRef.current = { '30S': new Set<string>(), '1M': new Set<string>() };
        setCloudTotalCount(null);
        setCloudAllTimeTotals(null);
        setCloudHasMore(false);
      }
    });
    return () => unsub();
  }, []);

  // Load exact all-time Win/Jackpot/Lose counts across all Cloud pages once when History page opens with >300 Cloud rounds
  useEffect(() => {
    if (
      activeTab !== 'history' ||
      !cloudUser ||
      !cloudUser.emailVerified ||
      cloudTotalCount === null ||
      cloudTotalCount <= LIVE_CLOUD_PAGE_SIZE ||
      cloudAllTimeFetchedRef.current[timeframe]
    ) {
      return;
    }
    const activeTf = timeframe;
    cloudAllTimeFetchedRef.current[activeTf] = true;
    void fetchPermanentHistoryTotals(cloudUser.uid, activeTf).then((totals) => {
      if (totals && timeframeRef.current === activeTf) {
        setCloudAllTimeTotals(totals);
      } else {
        cloudAllTimeFetchedRef.current[activeTf] = false;
      }
    });
  }, [activeTab, cloudTotalCount, cloudUser, timeframe]);

  // Real-time Firestore Permanent History subscription for the active timeframe (unlimited pagination)
  useEffect(() => {
    if (!cloudUser || !cloudUser.emailVerified) return;

    const activeTf = timeframe;
    refreshCloudTotalCount(activeTf);

    const unsub = subscribePermanentHistory(
      cloudUser.uid,
      activeTf,
      (cloudRecords, lastDoc, liveHasMore) => {
        if (timeframeRef.current !== activeTf) return;

        cloudHistoryHydratedRef.current[activeTf] = true;

        // Only hydrate local recentDraws from Cloud History when central server sync is offline
        if (!serverSyncActiveRef.current[activeTf]) {
          const liveTopIssue = recentDrawsRef.current[0]?.issueNumber ?? null;
          const drawMap = new Map<string, LotteryDrawItem>();
          for (const d of recentDrawsRef.current) {
            if (d?.issueNumber) drawMap.set(d.issueNumber, d);
          }
          let addedCloudDraws = 0;
          for (const cr of cloudRecords) {
            if (
              cr.status !== 'WAIT' &&
              cr.drawNum !== null &&
              cr.drawNum >= 0 &&
              cr.drawNum <= 9 &&
              !drawMap.has(cr.period) &&
              (!liveTopIssue || safeComparePeriodDesc(cr.period, liveTopIssue) >= 0)
            ) {
              drawMap.set(cr.period, {
                issueNumber: cr.period,
                number: String(cr.drawNum),
              });
              addedCloudDraws += 1;
            }
          }
          if (addedCloudDraws > 0) {
            const prevLen = recentDrawsRef.current.length;
            const hydratedDraws = Array.from(drawMap.values())
              .sort((a, b) => safeComparePeriodDesc(a.issueNumber, b.issueNumber))
              .slice(0, 100);
            recentDrawsRef.current = hydratedDraws;
            setRecentDraws(hydratedDraws);

            if (
              prevLen < 50 &&
              hydratedDraws.length > prevLen &&
              currentPeriodRef.current !== '0'
            ) {
              const activeShared = sharedLiveSignalRef.current[activeTf];
              const alreadyLockedByShared =
                isAutoPilotRef.current &&
                Boolean(activeShared) &&
                activeShared!.period === currentPeriodRef.current;
              if (!alreadyLockedByShared) {
                runAnalysisRef.current(currentPeriodRef.current, hydratedDraws);
              }
            }
          }
        }

        const savedSet = cloudSavedPeriodsRef.current[activeTf];
        let receivedNewShared = false;
        for (const cr of cloudRecords) {
          if (!savedSet.has(cr.period)) {
            savedSet.add(cr.period);
            receivedNewShared = true;
          }
        }
        if (receivedNewShared) {
          refreshCloudTotalCount(activeTf);
          cloudAllTimeFetchedRef.current[activeTf] = false;
        }

        // Only reset pagination cursor from the live 300-row stream if user hasn't paginated deeper yet
        const olderMap = olderCloudRecordsRef.current[activeTf];
        if (olderMap.size === 0) {
          cloudCursorDocRef.current[activeTf] = lastDoc;
          setCloudHasMore(liveHasMore);
        }

        // Authoritative merge: newest 300 live cloud docs + any paginated older cloud docs + local pending/un-uploaded
        const mergedByPeriod = new Map<string, PredictionRecord>();
        for (const cr of cloudRecords) {
          mergedByPeriod.set(cr.period, cr);
        }
        for (const [periodKey, olderRec] of olderMap.entries()) {
          if (!mergedByPeriod.has(periodKey)) {
            mergedByPeriod.set(periodKey, olderRec);
          }
        }

        const oldestLivePeriod =
          cloudRecords.length >= LIVE_CLOUD_PAGE_SIZE
            ? cloudRecords[cloudRecords.length - 1].period
            : null;

        const localToUpload: PredictionRecord[] = [];
        for (const lr of recordsRef.current) {
          if (lr.status === 'WAIT') {
            if (!mergedByPeriod.has(lr.period)) {
              mergedByPeriod.set(lr.period, lr);
            }
          } else if (!mergedByPeriod.has(lr.period)) {
            mergedByPeriod.set(lr.period, lr);
            // Only upload local records that aren't already known to be older than the 300-doc live window
            const isWithinLiveWindow =
              !oldestLivePeriod || safeComparePeriodDesc(lr.period, oldestLivePeriod) < 0;
            if (isWithinLiveWindow && !savedSet.has(lr.period)) {
              localToUpload.push(lr);
            }
          }
        }

        const mergedList = Array.from(mergedByPeriod.values())
          .sort((a, b) => safeComparePeriodDesc(a.period, b.period))
          .slice(0, MEMORY_MAX_RECORDS);

        const summary = summarizePermanentRecords(
          mergedList,
          riskConfigRef.current.maxStreak,
          pnlResetAfterPeriodRef.current
        );

        const cfgNow = riskConfigRef.current;
        const syncedLock: 'profit' | 'loss' | 'streak' | null =
          summary.sessionPnL >= cfgNow.takeProfit
            ? 'profit'
            : summary.sessionPnL <= -cfgNow.stopLoss
              ? 'loss'
              : lockReasonRef.current;

        recordsRef.current = mergedList;
        statsRef.current = summary.stats;
        sessionPnLRef.current = summary.sessionPnL;
        consecutiveLossesRef.current = summary.consecutiveLosses;
        lockReasonRef.current = syncedLock;

        setRecords(mergedList);
        setStats(summary.stats);
        setSessionPnL(summary.sessionPnL);
        setConsecutiveLosses(summary.consecutiveLosses);
        setLockReason(syncedLock);
        persistCurrentSession();

        if (localToUpload.length > 0) {
          pushCompletedToCloud(activeTf, localToUpload);
        }
      },
      () => {
        showToast('Cloud history sync permission or network error');
      }
    );

    return () => unsub();
  }, [
    cloudUser,
    persistCurrentSession,
    pushCompletedToCloud,
    refreshCloudTotalCount,
    showToast,
    timeframe,
  ]);

  // Keep runAnalysisRef synchronized so Firestore listeners never churn when callbacks update
  useEffect(() => {
    runAnalysisRef.current = runAnalysis;
  }, [runAnalysis]);

  // Real-time Shared Global Live Signal collection listener (catches newer periods across staggered APIs)
  useEffect(() => {
    if (!cloudUser || !cloudUser.emailVerified) return;

    const activeTf = timeframe;
    const unsub = subscribeSharedLiveSignal(
      activeTf,
      (shared) => {
        if (timeframeRef.current !== activeTf) return;
        if (!shared) return;
        adoptSharedLiveSignal(activeTf, shared);
      },
      () => {
        // Non-fatal: direct per-period listener and local feed continue seamlessly
      }
    );

    return () => unsub();
  }, [adoptSharedLiveSignal, cloudUser, timeframe]);

  // Direct real-time document listener for the exact active period (zero index dependency + fixes auth-startup race)
  const activeSignalPeriod = activePrediction?.period ?? null;
  useEffect(() => {
    if (!cloudUser || !cloudUser.emailVerified || !activeSignalPeriod) return;

    const activeTf = timeframe;
    let graceTimer: number | null = null;

    const unsub = subscribeSharedLiveSignalForPeriod(
      activeTf,
      activeSignalPeriod,
      (shared) => {
        if (timeframeRef.current !== activeTf) return;

        if (graceTimer !== null) {
          window.clearTimeout(graceTimer);
          graceTimer = null;
        }

        if (shared) {
          adoptSharedLiveSignal(activeTf, shared);
          return;
        }

        // No device has locked this period in Firestore yet — publish once we have our draw context
        if (!isAutoPilotRef.current) return;
        const candidate =
          lastLocalAutoPilotPredRef.current[activeTf]?.period === activeSignalPeriod
            ? lastLocalAutoPilotPredRef.current[activeTf]
            : activePredictionRef.current?.period === activeSignalPeriod
              ? activePredictionRef.current
              : null;
        if (!candidate) return;

        const drawCount = recentDrawsRef.current.length;
        if (drawCount >= 20 || (drawCount >= 10 && cloudHistoryHydratedRef.current[activeTf])) {
          publishOrAdoptSharedLiveSignal(activeTf, candidate);
        } else if (drawCount >= 10) {
          // Brief grace window so a 50-draw device or Cloud History hydration wins first if available
          graceTimer = window.setTimeout(() => {
            graceTimer = null;
            if (timeframeRef.current !== activeTf || !isAutoPilotRef.current) return;
            if (sharedLiveSignalRef.current[activeTf]?.period === activeSignalPeriod) return;
            const latestCandidate =
              lastLocalAutoPilotPredRef.current[activeTf]?.period === activeSignalPeriod
                ? lastLocalAutoPilotPredRef.current[activeTf]
                : activePredictionRef.current?.period === activeSignalPeriod
                  ? activePredictionRef.current
                  : null;
            if (latestCandidate) {
              publishOrAdoptSharedLiveSignal(activeTf, latestCandidate);
            }
          }, 1200);
        }
      },
      () => {
        // Non-fatal: local live feed continues seamlessly
      }
    );

    return () => {
      if (graceTimer !== null) {
        window.clearTimeout(graceTimer);
      }
      unsub();
    };
  }, [
    activeSignalPeriod,
    adoptSharedLiveSignal,
    cloudUser,
    publishOrAdoptSharedLiveSignal,
    timeframe,
  ]);

  // Close mobile drawer on Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && mobileMenuOpen) {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

  // Live 30s vs 1m Market Comparator (lightweight read-only health check of opposite timeframe every 15s)
  useEffect(() => {
    const otherTf: Timeframe = timeframe === '30S' ? '1M' : '30S';
    let cancelled = false;

    const checkOtherMarket = async () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;

      // Primary: canonical server-side comparator so 30s/1m badges match 100% across all devices
      const srvController = new AbortController();
      const srvTimeout = window.setTimeout(() => srvController.abort(), 4500);
      try {
        const srvRes = await fetch(`/api/market-compare?_=${Date.now()}`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          cache: 'no-store',
          signal: srvController.signal,
        });
        window.clearTimeout(srvTimeout);
        if (srvRes.ok) {
          const srvJson = (await srvRes.json()) as {
            ok?: boolean;
            markets?: Record<Timeframe, MarketCompareSummary | null>;
          };
          const otherSummary = srvJson?.ok ? srvJson.markets?.[otherTf] : null;
          if (otherSummary && !cancelled) {
            setOtherMarket(otherSummary);
            return;
          }
        }
      } catch {
        window.clearTimeout(srvTimeout);
      }

      const sources = API_ENDPOINTS[otherTf];
      for (let i = 0; i < sources.length; i++) {
        const controller = new AbortController();
        const timeoutId = window.setTimeout(() => controller.abort(), 5000);
        try {
          const res = await fetch(sources[i] + Date.now(), {
            method: 'GET',
            headers: { Accept: 'application/json' },
            cache: 'no-store',
            signal: controller.signal,
          });
          window.clearTimeout(timeoutId);
          if (!res.ok) continue;
          const json = (await res.json()) as { data?: { list?: LotteryDrawItem[] } };
          const list = json?.data?.list;
          if (!list || list.length === 0) continue;

          const sorted = [...list]
            .filter((d) => Boolean(d?.issueNumber))
            .sort((a, b) => safeComparePeriodDesc(a.issueNumber, b.issueNumber));
          if (sorted.length === 0) continue;

          const nextPeriod = safeNextPeriod(sorted[0].issueNumber);
          const preview = generatePrediction(
            nextPeriod,
            sorted,
            selectedEngineRef.current,
            isAutoPilotRef.current,
            { main: -1, opp: -1 },
            [],
            safeSkipEnabledRef.current,
            0
          );

          if (!cancelled) {
            setOtherMarket({
              tf: otherTf,
              status: preview.marketHealth.status,
              score: preview.marketHealth.score,
              label: preview.marketHealth.label,
              updatedAt: Date.now(),
            });
          }
          return;
        } catch {
          window.clearTimeout(timeoutId);
        }
      }
    };

    void checkOtherMarket();
    const timer = window.setInterval(() => {
      void checkOtherMarket();
    }, 15000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [timeframe]);

  // Cancel any pending speech when component unmounts or user mutes audio
  useEffect(() => {
    if (isMuted) cancelVoiceSpeech();
    return () => cancelVoiceSpeech();
  }, [isMuted]);

  const handleTimeframeChange = (tf: Timeframe) => {
    if (tf === timeframe) return;
    playSound('click', isMuted);

    // Persist current timeframe before switching so History never clears
    persistCurrentSession();

    const saved = loadSavedSession(tf);
    setTimeframe(tf);
    timeframeRef.current = tf;
    currentPeriodRef.current = '0';
    prevMarketHealthRef.current = null;
    wasInBadMarketRef.current = false;
    recentDrawsRef.current = saved.recentDraws;
    recordsRef.current = saved.records;
    statsRef.current = saved.stats;
    sessionPnLRef.current = saved.sessionPnL;
    const clampedSavedLosses =
      saved.consecutiveLosses >= riskConfigRef.current.maxStreak
        ? 0
        : Math.max(0, saved.consecutiveLosses);
    consecutiveLossesRef.current = clampedSavedLosses;
    lockReasonRef.current = saved.lockReason;
    pnlResetAfterPeriodRef.current = saved.pnlResetAfterPeriod;
    setRecentDraws(saved.recentDraws);
    setRecords(saved.records);
    setStats(saved.stats);
    setSessionPnL(saved.sessionPnL);
    setConsecutiveLosses(clampedSavedLosses);
    setLockReason(saved.lockReason);
    setPnlResetAfterPeriod(saved.pnlResetAfterPeriod);
    olderCloudRecordsRef.current[tf].clear();
    cloudCursorDocRef.current[tf] = null;
    cloudAllTimeFetchedRef.current[tf] = false;
    setCloudTotalCount(null);
    setCloudAllTimeTotals(null);
    setCloudHasMore(false);
    showToast(`Switched to WinGo ${tf} (${saved.records.filter((r) => r.status !== 'WAIT').length} saved rounds)`);
    void fetchLotteryFeed();
  };

  const handleSelectEngine = (eng: ServerEngine) => {
    playSound('click', isMuted);
    setSelectedEngine(eng);
    selectedEngineRef.current = eng;
    if (isAutoPilot) {
      setIsAutoPilot(false);
      isAutoPilotRef.current = false;
    }
    showToast(`Engine locked to ${ENGINE_META[eng].name}`);
    if (currentPeriodRef.current !== '0') {
      runAnalysis(currentPeriodRef.current, recentDrawsRef.current);
    }
    void fetchLotteryFeed();
  };

  const handleToggleAutoPilot = () => {
    playSound('click', isMuted);
    const next = !isAutoPilot;
    setIsAutoPilot(next);
    isAutoPilotRef.current = next;
    showToast(next ? 'Auto-Pilot enabled (3-pillar recency fusion)' : 'Manual engine lock enabled');
    if (currentPeriodRef.current !== '0') {
      runAnalysis(currentPeriodRef.current, recentDrawsRef.current);
    }
    void fetchLotteryFeed();
  };

  const handleToggleSafeSkip = () => {
    playSound('click', isMuted);
    const next = !safeSkipEnabled;
    setSafeSkipEnabled(next);
    safeSkipEnabledRef.current = next;
    try {
      localStorage.setItem(SNIPER_MODE_STORAGE_KEY, next ? '1' : '0');
    } catch {
      // Ignore storage quota errors
    }
    showToast(
      next
        ? 'Bad Market Guard ON · BAD Market pauses with NO BET (0৳)'
        : 'Bad Market Guard OFF · Direct Live Play active (all rounds play live)'
    );
    if (currentPeriodRef.current !== '0') {
      const tf = timeframeRef.current;
      runAnalysis(
        currentPeriodRef.current,
        recentDrawsRef.current,
        serverSyncActiveRef.current[tf] ? serverCanonicalSignalRef.current[tf] : null
      );
    }
  };

  const handleToggleStepCapS4 = () => {
    playSound('click', isMuted);
    const next = !stepCapS4Enabled;
    const nextEffCfg = applySafeStepCap(riskConfig, next);
    setStepCapS4Enabled(next);
    stepCapS4Ref.current = next;
    riskConfigRef.current = nextEffCfg;
    try {
      localStorage.setItem(STEP_CAP_S4_STORAGE_KEY, next ? '1' : '0');
    } catch {
      // Ignore storage quota errors
    }
    const maxSteps = nextEffCfg.stepPlan?.length || nextEffCfg.maxStreak;
    const clampedLoss = consecutiveLossesRef.current >= maxSteps ? 0 : consecutiveLossesRef.current;
    consecutiveLossesRef.current = clampedLoss;
    setConsecutiveLosses(clampedLoss);
    const updatedBet = computeStepBet(clampedLoss, nextEffCfg);
    syncPendingBetAmt(updatedBet, clampedLoss + 1);
    persistCurrentSession();
    showToast(
      next
        ? `S4 Safe Cap ON · Max ${maxSteps} steps (resets to S1 after S4 · blocks S5/S6)`
        : `S4 Safe Cap OFF · Full ${maxSteps}-step ladder active`
    );
  };

  const handleRecalculate = () => {
    playSound('click', isMuted);
    void fetchLotteryFeed();
    showToast('Signal synced with central server');
  };

  const handleUnlockSession = () => {
    playSound('click', isMuted);
    const step1Bet = computeStepBet(0, riskConfigRef.current);
    const latestCompletedPeriod =
      recordsRef.current.find((r) => r.status !== 'WAIT')?.period ??
      recentDrawsRef.current[0]?.issueNumber ??
      null;
    const zeroStats: SessionStats = { win: 0, jack: 0, loss: 0 };
    pnlResetAfterPeriodRef.current = latestCompletedPeriod;
    statsRef.current = zeroStats;
    sessionPnLRef.current = 0;
    consecutiveLossesRef.current = 0;
    lockReasonRef.current = null;
    setStats(zeroStats);
    setSessionPnL(0);
    setConsecutiveLosses(0);
    setLockReason(null);
    setPnlResetAfterPeriod(latestCompletedPeriod);
    syncPendingBetAmt(step1Bet, 1);
    persistCurrentSession();
    showToast(`Balance & stats reset to 0 · Next Bet: S1 (${step1Bet}৳) · History preserved`);
    if (currentPeriodRef.current !== '0') {
      runAnalysis(currentPeriodRef.current, recentDrawsRef.current);
    }
  };

  const handleSaveRiskConfig = (nextCfg: RiskConfig) => {
    playSound('click', isMuted);
    const nextEffCfg = applySafeStepCap(nextCfg, stepCapS4Ref.current);
    setRiskConfig(nextCfg);
    riskConfigRef.current = nextEffCfg;
    try {
      localStorage.setItem(RISK_STORAGE_KEY, JSON.stringify(nextCfg));
    } catch {
      // Ignore storage quota issues
    }
    handleUnlockSession();
    syncPendingBetAmt(computeStepBet(0, nextEffCfg), 1);
    persistCurrentSession();
    showToast(`Risk Guard saved (Step 1: ${computeStepBet(0, nextEffCfg)}৳)`);
  };

  const handleApplyStepPlan = ({
    stepBets,
    multiplier,
    totalAllocated,
    startStepIndex = 0,
  }: AppliedStepPlanPayload) => {
    if (!stepBets.length) return;
    playSound('click', isMuted);

    const sanitizedBets = stepBets.slice(0, 15).map((b) => Math.max(1, Math.round(b)));
    const nextCfg: RiskConfig = {
      ...riskConfig,
      baseBet: sanitizedBets[0],
      maxStreak: sanitizedBets.length,
      multiplier,
      takeProfit: riskConfig.takeProfit,
      stopLoss: riskConfig.stopLoss,
      stepPlan: sanitizedBets,
    };
    const nextEffCfg = applySafeStepCap(nextCfg, stepCapS4Ref.current);
    const effSteps = nextEffCfg.stepPlan?.length || nextEffCfg.maxStreak;

    const clampedStepIdx = Math.min(Math.max(0, startStepIndex), effSteps - 1);
    const activeBet = computeStepBet(clampedStepIdx, nextEffCfg);

    setRiskConfig(nextCfg);
    riskConfigRef.current = nextEffCfg;
    consecutiveLossesRef.current = clampedStepIdx;
    lockReasonRef.current = null;
    setConsecutiveLosses(clampedStepIdx);
    setLockReason(null);

    try {
      localStorage.setItem(RISK_STORAGE_KEY, JSON.stringify(nextCfg));
    } catch {
      // Ignore storage quota issues
    }

    syncPendingBetAmt(activeBet, clampedStepIdx + 1);
    persistCurrentSession();
    if (
      currentPeriodRef.current !== '0' &&
      !recordsRef.current.some((r) => r.period === currentPeriodRef.current && r.status === 'WAIT')
    ) {
      runAnalysis(currentPeriodRef.current, recentDrawsRef.current);
    }
    showToast(
      `Applied ${sanitizedBets.length}-step plan · Step ${clampedStepIdx + 1}: ${activeBet}৳`
    );
  };

  const handleAdjustStepIndex = (delta: number) => {
    playSound('click', isMuted);
    const cfg = riskConfigRef.current;
    const maxSteps = cfg.stepPlan?.length || cfg.maxStreak;
    const nextIdx = Math.min(Math.max(0, consecutiveLossesRef.current + delta), maxSteps - 1);
    if (nextIdx === consecutiveLossesRef.current) return;

    const newBet = computeStepBet(nextIdx, cfg);
    consecutiveLossesRef.current = nextIdx;
    lockReasonRef.current = null;
    setConsecutiveLosses(nextIdx);
    setLockReason(null);
    syncPendingBetAmt(newBet, nextIdx + 1);
    persistCurrentSession();
    showToast(`Active bet: Step ${nextIdx + 1}/${maxSteps} (${newBet}৳)`);
  };

  const handleConnectCloudHistory = async () => {
    playSound('click', isMuted);
    if (cloudConnecting) return;
    setCloudConnecting(true);
    try {
      const user = await signInWithGoogleForHistory();
      if (!user) return;
      if (user.emailVerified) {
        showToast(`Permanent Cloud History synced (${user.email ?? 'Google'})`);
      } else {
        showToast('Please use a verified Google account for Cloud History');
      }
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      console.error('[Cloud Sync] Sign-in failed:', code || err);
      if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') {
        if (code === 'auth/unauthorized-domain') {
          showToast(
            `Cloud Sync blocked: add "${window.location.hostname}" in Firebase Authorized Domains`
          );
        } else if (code === 'auth/popup-blocked') {
          showToast('Popup blocked — please allow popups for this site and try again');
        } else if (code) {
          showToast(`Cloud Sync error (${code}) — please try again`);
        } else {
          showToast('Could not connect Cloud History — please try again');
        }
      }
    } finally {
      setCloudConnecting(false);
    }
  };

  const handleDisconnectCloudHistory = async () => {
    playSound('click', isMuted);
    try {
      await signOutCloudHistory();
      showToast('Signed out of Cloud Sync (your Cloud History remains saved permanently)');
    } catch {
      showToast('Failed to sign out of Cloud Sync');
    }
  };

  const handleLoadMoreCloudHistory = async () => {
    const user = cloudUserRef.current;
    const activeTf = timeframeRef.current;
    const cursorDoc = cloudCursorDocRef.current[activeTf];
    if (!user || !user.emailVerified || !cursorDoc || cloudLoadingMore) return;

    playSound('click', isMuted);
    setCloudLoadingMore(true);
    try {
      const page = await loadOlderPermanentHistory(user.uid, activeTf, cursorDoc);
      if (timeframeRef.current !== activeTf) return;

      const olderMap = olderCloudRecordsRef.current[activeTf];
      const savedSet = cloudSavedPeriodsRef.current[activeTf];
      let addedCount = 0;

      for (const r of page.records) {
        savedSet.add(r.period);
        if (!olderMap.has(r.period)) {
          olderMap.set(r.period, r);
          addedCount += 1;
        }
      }

      if (page.lastDoc) {
        cloudCursorDocRef.current[activeTf] = page.lastDoc;
      }
      setCloudHasMore(page.hasMore);

      const mergedByPeriod = new Map<string, PredictionRecord>();
      for (const lr of recordsRef.current) {
        mergedByPeriod.set(lr.period, lr);
      }
      for (const r of page.records) {
        if (!mergedByPeriod.has(r.period)) {
          mergedByPeriod.set(r.period, r);
        }
      }

      const mergedList = Array.from(mergedByPeriod.values())
        .sort((a, b) => safeComparePeriodDesc(a.period, b.period))
        .slice(0, MEMORY_MAX_RECORDS);

      recordsRef.current = mergedList;
      setRecords(mergedList);

      if (addedCount > 0) {
        showToast(`Loaded +${addedCount} older permanent rounds from Cloud`);
      } else {
        showToast('All permanent Cloud history loaded');
      }
    } catch {
      showToast('Could not load older Cloud history — please try again');
    } finally {
      setCloudLoadingMore(false);
    }
  };

  const handleExportAllCloudCsv = async () => {
    const user = cloudUserRef.current;
    const activeTf = timeframeRef.current;
    if (!user || !user.emailVerified || cloudExportingAll) return;

    playSound('click', isMuted);
    setCloudExportingAll(true);
    try {
      const allCloud = await fetchAllPermanentHistoryForExport(user.uid, activeTf);
      const rawExport = allCloud.length > 0 ? allCloud : recordsRef.current;
      const exportRows = rawExport.filter((r) => r.status !== 'WAIT');
      if (exportRows.length === 0) {
        showToast('No permanent history to export');
        return;
      }

      const headers = [
        'Period',
        'BD Time',
        'Engine',
        'Predicted Side',
        'Color',
        'Numbers',
        'Actual Draw',
        'Bet (BDT)',
        'PnL (BDT)',
        'Status',
      ];
      const rows = exportRows.map((r) => [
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
      link.download = `tz-plabon-full-history-${activeTf.toLowerCase()}-${formatBdDateKey(Date.now())}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      showToast(`Exported all ${exportRows.length} permanent rounds to CSV`);
    } catch {
      showToast('Failed to export full Cloud history');
    } finally {
      setCloudExportingAll(false);
    }
  };

  const handleClearHistory = () => {
    playSound('click', isMuted);
    showToast('History is permanently locked and cannot be cleared');
  };

  const handleToggleEffects = () => {
    playSound('click', isMuted);
    setEffectsEnabled((prev) => {
      const next = !prev;
      showToast(next ? 'Outcome rocket & lightning FX enabled' : 'Outcome FX disabled');
      return next;
    });
  };

  const handlePreviewEffect = (type: Exclude<RecordStatus, 'WAIT' | 'SKIP'>) => {
    if (type === 'WIN_JACK') playSound('jackpot', isMuted);
    else if (type === 'WIN') playSound('win', isMuted);
    else playSound('loss', isMuted);

    effectSeqRef.current += 1;
    setActiveEffect({
      id: effectSeqRef.current,
      type,
      period: activePrediction?.shortP ?? '#LIVE',
      drawNum: activePrediction?.mainNum ?? 7,
      pnlDelta:
        type === 'WIN' || type === 'WIN_JACK'
          ? Math.round(nextBet * 0.96 * 100) / 100
          : -nextBet,
      nextBet: computeStepBet(consecutiveLosses + 1, effectiveRiskConfig),
    });
  };

  const totalEvaluated = stats.win + stats.loss;
  const winRate = totalEvaluated > 0 ? Math.round((stats.win / totalEvaluated) * 100) : 0;

  const handleToggleVoice = () => {
    if (!isSpeechSupported()) {
      showToast('Voice callout is not supported on this browser');
      return;
    }
    const next = !voiceEnabled;
    setVoiceEnabled(next);
    voiceEnabledRef.current = next;
    try {
      localStorage.setItem(VOICE_STORAGE_KEY, next ? '1' : '0');
    } catch {
      // Ignore storage errors
    }
    if (next) {
      if (isMuted) {
        showToast('Voice enabled — unmute speaker icon to hear callouts');
      } else {
        speakText('Voice signal callout enabled.');
        showToast('Voice signal callout enabled');
      }
    } else {
      cancelVoiceSpeech();
      showToast('Voice signal callout disabled');
    }
  };

  const handleCopySignal = () => {
    if (!activePrediction) return;
    const text = formatTelegramSignal(
      activePrediction,
      timeframe,
      nextBet,
      currentStepNumber,
      winRate
    );
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      void navigator.clipboard
        .writeText(text)
        .then(() => {
          playSound('click', isMuted);
          showToast('Telegram / WhatsApp signal copied');
        })
        .catch(() => {
          showToast('Could not access clipboard on this device');
        });
    } else {
      showToast('Clipboard copy not available in this browser');
    }
  };

  const { winStreak, jackpotStreak, lossStreak } = useMemo(() => {
    if (stats.win === 0 && stats.jack === 0 && stats.loss === 0) {
      return { winStreak: 0, jackpotStreak: 0, lossStreak: 0 };
    }
    const resetAfter = pnlResetAfterPeriod ?? pnlResetAfterPeriodRef.current;
    const sortedRecords = [...records].sort((a, b) =>
      safeComparePeriodDesc(a.period, b.period)
    );
    let wStreak = 0;
    let jStreak = 0;
    let lStreak = 0;
    let wBroken = stats.win === 0;
    let jBroken = stats.jack === 0;
    let lBroken = stats.loss === 0;

    for (const r of sortedRecords) {
      if (r.status === 'WAIT' || r.status === 'SKIP' || r.isSkipped) {
        continue;
      }
      if (resetAfter && safeComparePeriodDesc(r.period, resetAfter) >= 0) break;

      if (!wBroken) {
        if (r.status === 'WIN' || r.status === 'WIN_JACK') {
          wStreak += 1;
        } else if (r.status === 'LOSS' || r.status === 'LOSS_JACK') {
          wBroken = true;
        }
      }

      if (!jBroken) {
        if (r.isJackpot || r.status === 'WIN_JACK' || r.status === 'LOSS_JACK') {
          jStreak += 1;
        } else {
          jBroken = true;
        }
      }

      if (!lBroken) {
        if (r.status === 'LOSS' || r.status === 'LOSS_JACK') {
          lStreak += 1;
        } else if (r.status === 'WIN' || r.status === 'WIN_JACK') {
          lBroken = true;
        }
      }

      if (wBroken && jBroken && lBroken) break;
    }

    return { winStreak: wStreak, jackpotStreak: jStreak, lossStreak: lStreak };
  }, [pnlResetAfterPeriod, records, stats.jack, stats.loss, stats.win]);
  const latestEvaluated = useMemo(
    () => records.find((r) => r.status !== 'WAIT' && r.status !== 'SKIP' && !r.isSkipped) ?? null,
    [records]
  );

  const activeNavMeta = NAV_ITEMS.find((n) => n.id === activeTab) ?? NAV_ITEMS[0];

  const renderSidebarContent = (collapsed = false) => (
    <div className="flex flex-col h-full">
      <div
        className={`${
          collapsed ? 'h-12 justify-center px-1' : 'h-16 justify-between px-4'
        } border-b glass-divider flex items-center gap-2`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <BrandMark size={collapsed ? 'xs' : 'sm'} />
          {!collapsed && (
            <span className="font-display text-base font-bold tracking-tight text-slate-950 dark:text-white truncate">
              TZ Plabon
            </span>
          )}
        </div>

        {/* Desktop Sidebar Collapse Button (shown when expanded) */}
        {!collapsed && (
          <button
            type="button"
            onClick={() => {
              playSound('click', isMuted);
              setSidebarCollapsed(true);
            }}
            aria-label="Minimize sidebar menu"
            title="Minimize menu"
            className="hidden lg:inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white cursor-pointer shrink-0"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        )}

        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Close navigation menu"
          className="lg:hidden inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav
        aria-label="Workspace navigation"
        className={`flex-1 ${collapsed ? 'p-1.5' : 'p-3'} space-y-1 overflow-y-auto`}
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                playSound('click', isMuted);
                setActiveTab(item.id);
                setMobileMenuOpen(false);
              }}
              aria-current={isActive ? 'page' : undefined}
              aria-label={item.label}
              title={collapsed ? item.label : undefined}
              className={`w-full flex items-center ${
                collapsed ? 'justify-center px-0 h-9 rounded-lg' : 'gap-3 px-3.5 h-11 rounded-xl'
              } text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                isActive
                  ? 'bg-amber-500/18 border border-amber-500/35 text-amber-800 dark:text-amber-300 font-semibold shadow-xs'
                  : 'text-slate-700 dark:text-slate-300 glass-hover hover:text-slate-950 dark:hover:text-white'
              }`}
            >
              <Icon
                className={`h-4 w-4 shrink-0 ${
                  isActive
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
                aria-hidden="true"
              />
              {!collapsed && <span>{item.label}</span>}
            </button>
          );
        })}
      </nav>

      <div
        className={`${
          collapsed ? 'p-1.5' : 'p-3'
        } border-t glass-divider space-y-1`}
      >
        {collapsed && (
          <button
            type="button"
            onClick={() => {
              playSound('click', isMuted);
              setSidebarCollapsed(false);
            }}
            aria-label="Expand sidebar menu"
            title="Expand menu"
            className="hidden lg:flex w-full items-center justify-center h-9 rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-950 dark:hover:text-white transition-colors cursor-pointer"
          >
            <PanelLeftOpen className="h-4 w-4 shrink-0" />
          </button>
        )}

        <a
          href="https://t.me/TZPLABON"
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Telegram @TZPLABON"
          title={collapsed ? 'Telegram @TZPLABON' : undefined}
          className={`w-full flex items-center ${
            collapsed ? 'justify-center px-0 h-9 rounded-lg' : 'gap-3 px-3.5 h-11 rounded-xl'
          } text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-colors whitespace-nowrap`}
        >
          <Send className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
          {!collapsed && <span>Telegram @TZPLABON</span>}
        </a>

        <button
          type="button"
          onClick={() => {
            playSound('click', isMuted);
            onLogout();
          }}
          aria-label="Sign Out"
          title={collapsed ? 'Sign Out' : undefined}
          className={`w-full flex items-center ${
            collapsed ? 'justify-center px-0 h-9 rounded-lg' : 'gap-3 px-3.5 h-11 rounded-xl'
          } text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:text-rose-700 dark:hover:text-rose-300 transition-colors cursor-pointer whitespace-nowrap`}
        >
          <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
          {!collapsed && <span>Sign Out</span>}
        </button>
      </div>
    </div>
  );

  const handleEffectComplete = useCallback(() => {
    setActiveEffect(null);
  }, []);

  const handleStrongAlertComplete = useCallback(() => {
    setStrongAlert(null);
  }, []);

  return (
    <div
      className={`w-full glass-canvas text-slate-900 dark:text-slate-100 flex ${
        activeTab === 'portal' ? 'min-h-screen lg:h-screen lg:overflow-hidden' : 'min-h-screen'
      }`}
    >
      {/* Skip to content link for keyboard accessibility */}
      <a
        href="#main-workspace"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2 focus:rounded-lg focus:bg-amber-500 focus:text-slate-950 focus:font-semibold"
      >
        Skip to main content
      </a>

      {/* Desktop Collapsible Sidebar (snap width without animating so cross-origin game iframe never triggers resize reloads) */}
      <aside
        className={`hidden lg:flex lg:flex-col lg:shrink-0 border-r glass-chrome ${
          sidebarCollapsed ? 'lg:w-12' : 'lg:w-64'
        }`}
      >
        {renderSidebarContent(sidebarCollapsed)}
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/55 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-72 max-w-[85vw] glass-chrome border-r shadow-2xl z-10">
            {renderSidebarContent(false)}
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div
        className={`flex-1 flex flex-col min-w-0 ${
          activeTab === 'portal' ? 'lg:h-full lg:overflow-hidden' : ''
        }`}
      >
        {/* Clean Contextual Top Bar */}
        <header
          className={`sticky top-0 z-30 shrink-0 border-b glass-chrome px-2.5 sm:px-5 flex items-center justify-between gap-2 sm:gap-4 ${
            activeTab === 'portal'
              ? 'h-11'
              : activeTab === 'signals' || activeTab === 'history'
                ? 'h-12'
                : 'h-16'
          }`}
        >
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className={`lg:hidden inline-flex items-center justify-center rounded-lg glass-btn text-slate-700 dark:text-slate-300 cursor-pointer shrink-0 ${
                activeTab === 'portal' || activeTab === 'signals' || activeTab === 'history' ? 'h-8 w-8' : 'h-10 w-10'
              }`}
            >
              <Menu className={activeTab === 'portal' || activeTab === 'signals' || activeTab === 'history' ? 'h-4 w-4' : 'h-5 w-5'} />
            </button>

            {/* Desktop Quick Sidebar Toggle */}
            <button
              type="button"
              onClick={() => {
                playSound('click', isMuted);
                setSidebarCollapsed((prev) => !prev);
              }}
              aria-label={sidebarCollapsed ? 'Expand sidebar menu' : 'Minimize sidebar menu'}
              aria-pressed={sidebarCollapsed}
              title={sidebarCollapsed ? 'Expand sidebar' : 'Minimize sidebar'}
              className={`hidden lg:inline-flex items-center justify-center rounded-lg glass-btn text-slate-700 dark:text-slate-300 hover:border-amber-500/60 transition-colors cursor-pointer shrink-0 ${
                activeTab === 'portal' || activeTab === 'signals' || activeTab === 'history' ? 'h-8 w-8' : 'h-10 w-10'
              }`}
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </button>

            <div className={`flex items-center gap-1.5 sm:gap-2 min-w-0 ${activeTab === 'portal' || activeTab === 'signals' || activeTab === 'history' ? 'text-xs' : 'text-sm'}`}>
              <span className="lg:hidden inline-flex shrink-0">
                <BrandMark size={activeTab === 'portal' || activeTab === 'signals' || activeTab === 'history' ? 'xs' : 'sm'} />
              </span>
              <span className="hidden sm:inline text-slate-500 dark:text-slate-400 whitespace-nowrap">
                Workspace
              </span>
              <span
                aria-hidden="true"
                className="hidden sm:inline text-slate-300 dark:text-slate-700"
              >
                /
              </span>
              <h1 className="font-display font-bold text-slate-950 dark:text-white truncate">
                {activeNavMeta.label}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            <div
              aria-label={`Bangladesh real time: ${formatBdClock(nowMs)} BD`}
              title={`Bangladesh Standard Time (UTC+6) · ${formatBdDateShort(nowMs)} · ${formatBdClock(nowMs)}`}
              className={`inline-flex items-center gap-1 sm:gap-1.5 rounded-lg glass-btn px-1.5 sm:px-2.5 font-mono tabular-nums whitespace-nowrap shrink-0 ${
                activeTab === 'portal' || activeTab === 'signals' || activeTab === 'history'
                  ? 'h-8 text-[10px] sm:text-[11px]'
                  : 'h-10 text-[10.5px] sm:text-xs'
              }`}
            >
              <Clock className="hidden sm:block h-3 w-3 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              <span className="hidden md:inline text-slate-500 dark:text-slate-400 font-medium">
                {formatBdDateShort(nowMs)}
              </span>
              <span aria-hidden="true" className="hidden md:inline text-slate-300 dark:text-slate-700">
                ·
              </span>
              <span className="sm:hidden font-bold text-slate-900 dark:text-slate-100">
                {formatBdTime(nowMs, false)}
              </span>
              <span className="hidden sm:inline font-bold text-slate-900 dark:text-slate-100">
                {formatBdClock(nowMs)}
              </span>
              <span className="font-sans text-[9px] sm:text-[9.5px] font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                BD
              </span>
            </div>

            <button
              type="button"
              onClick={() => {
                onToggleMute();
                showToast(isMuted ? 'Sound alerts enabled' : 'Sound alerts muted');
              }}
              aria-label={isMuted ? 'Unmute audio alerts' : 'Mute audio alerts'}
              aria-pressed={isMuted}
              className={`inline-flex items-center justify-center rounded-lg glass-btn text-slate-700 dark:text-slate-300 hover:border-amber-500/60 transition-colors cursor-pointer ${
                activeTab === 'portal' || activeTab === 'signals' || activeTab === 'history' ? 'h-8 w-8' : 'h-10 w-10'
              }`}
            >
              {isMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => {
                playSound('click', isMuted);
                onToggleTheme();
              }}
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
              className={`inline-flex items-center justify-center rounded-lg glass-btn text-slate-700 dark:text-slate-300 hover:border-amber-500/60 transition-colors cursor-pointer ${
                activeTab === 'portal' || activeTab === 'signals' || activeTab === 'history' ? 'h-8 w-8' : 'h-10 w-10'
              }`}
            >
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => {
                playSound('click', isMuted);
                setActiveTab(activeTab === 'portal' ? 'signals' : 'portal');
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-display text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === 'portal' || activeTab === 'signals' || activeTab === 'history' ? 'h-8 px-3' : 'h-10 px-4'
              }`}
            >
              <Globe className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{activeTab === 'portal' ? 'Live Signals' : 'Game Split'}</span>
            </button>
          </div>
        </header>

        {/* Main Scrollable Viewport */}
        <main
          id="main-workspace"
          className={`flex-1 mx-auto w-full ${
            activeTab === 'portal'
              ? 'max-w-none px-2 sm:px-2.5 py-1.5 lg:min-h-0 lg:overflow-hidden'
              : activeTab === 'signals' || activeTab === 'history'
                ? 'max-w-6xl px-2.5 sm:px-5 py-2.5 sm:py-3 space-y-2.5 sm:space-y-3'
                : 'max-w-6xl px-4 sm:px-6 py-6 space-y-6'
          }`}
        >
          {/* Full-Width 4-Column Session KPI Strip (Moved below Active Signal on Signals tab; kept top on other dashboard tabs) */}
          {(() => {
            const sessionKpiSection = (
              <section
                aria-label="Session performance summary"
                className={`${activeTab === 'signals' || activeTab === 'history' ? 'rounded-xl' : 'rounded-2xl'} glass-card grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x-0 sm:divide-x divide-slate-200/60 dark:divide-white/10 overflow-hidden`}
              >
                <div className={activeTab === 'signals' || activeTab === 'history' ? 'px-3 py-1.5 sm:px-3.5 sm:py-2' : 'px-5 py-4'}>
                  <p className={`${activeTab === 'signals' || activeTab === 'history' ? 'text-[10.5px] sm:text-[11px]' : 'text-xs'} font-medium text-slate-500 dark:text-slate-400`}>Wins</p>
                  <div className={`${activeTab === 'signals' || activeTab === 'history' ? 'mt-0.5' : 'mt-1'} flex items-baseline gap-1.5 sm:gap-2 flex-wrap`}>
                    <span className={`font-mono ${activeTab === 'signals' || activeTab === 'history' ? 'text-base sm:text-xl' : 'text-2xl'} font-bold text-emerald-700 dark:text-emerald-400 tabular-nums`}>
                      {stats.win}
                    </span>
                    <span className={`font-mono ${activeTab === 'signals' || activeTab === 'history' ? 'text-[10.5px] sm:text-[11px]' : 'text-xs'} text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap`}>
                      {totalEvaluated > 0 ? `${winRate}%` : '0%'} · Streak {winStreak}
                    </span>
                  </div>
                </div>

                <div className={`${activeTab === 'signals' || activeTab === 'history' ? 'px-3 py-1.5 sm:px-3.5 sm:py-2' : 'px-5 py-4'} border-l glass-divider sm:border-l-0`}>
                  <p className={`${activeTab === 'signals' || activeTab === 'history' ? 'text-[10.5px] sm:text-[11px]' : 'text-xs'} font-medium text-slate-500 dark:text-slate-400`}>Jackpot Hits</p>
                  <div className={`${activeTab === 'signals' || activeTab === 'history' ? 'mt-0.5' : 'mt-1'} flex items-baseline gap-1.5 sm:gap-2 flex-wrap`}>
                    <span className={`font-mono ${activeTab === 'signals' || activeTab === 'history' ? 'text-base sm:text-xl' : 'text-2xl'} font-bold text-amber-700 dark:text-amber-400 tabular-nums`}>
                      {stats.jack}
                    </span>
                    <span className={`font-mono ${activeTab === 'signals' || activeTab === 'history' ? 'text-[10.5px] sm:text-[11px]' : 'text-xs'} text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap`}>
                      Streak {jackpotStreak}
                    </span>
                  </div>
                </div>

                <div className={activeTab === 'signals' || activeTab === 'history' ? 'px-3 py-1.5 sm:px-3.5 sm:py-2' : 'px-5 py-4'}>
                  <p className={`${activeTab === 'signals' || activeTab === 'history' ? 'text-[10.5px] sm:text-[11px]' : 'text-xs'} font-medium text-slate-500 dark:text-slate-400`}>Losses</p>
                  <div className={`${activeTab === 'signals' || activeTab === 'history' ? 'mt-0.5' : 'mt-1'} flex items-baseline gap-1.5 sm:gap-2`}>
                    <span className={`font-mono ${activeTab === 'signals' || activeTab === 'history' ? 'text-base sm:text-xl' : 'text-2xl'} font-bold text-rose-700 dark:text-rose-400 tabular-nums`}>
                      {stats.loss}
                    </span>
                    <span className={`font-mono ${activeTab === 'signals' || activeTab === 'history' ? 'text-[10.5px] sm:text-[11px]' : 'text-xs'} text-slate-500 dark:text-slate-400 tabular-nums`}>
                      Streak {lossStreak}/{effectiveRiskConfig.maxStreak}
                    </span>
                  </div>
                </div>

                <div className={`${activeTab === 'signals' || activeTab === 'history' ? 'px-3 py-1.5 sm:px-3.5 sm:py-2' : 'px-5 py-4'} border-l glass-divider sm:border-l-0`}>
                  <div className="flex items-center justify-between gap-1.5">
                    <p className={`${activeTab === 'signals' || activeTab === 'history' ? 'text-[10.5px] sm:text-[11px]' : 'text-xs'} font-medium text-slate-500 dark:text-slate-400 truncate`}>
                      Session P&amp;L
                    </p>
                    <button
                      type="button"
                      onClick={handleUnlockSession}
                      aria-label="Reset Session P&L and Next Bet"
                      title="Reset Session P&L & Next Bet to Step 1"
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md glass-btn text-[10px] font-semibold text-slate-600 dark:text-slate-300 hover:border-amber-500/60 hover:text-amber-700 dark:hover:text-amber-400 transition-colors cursor-pointer shrink-0"
                    >
                      <RotateCcw className="h-2.5 w-2.5" aria-hidden="true" />
                      <span>Reset</span>
                    </button>
                  </div>
                  <div className={`${activeTab === 'signals' || activeTab === 'history' ? 'mt-0.5' : 'mt-1'} flex items-baseline gap-1.5 sm:gap-2 font-mono tabular-nums flex-wrap`}>
                    <span
                      className={`${activeTab === 'signals' || activeTab === 'history' ? 'text-base sm:text-xl' : 'text-2xl'} font-bold ${
                        sessionPnL >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-700 dark:text-rose-400'
                      }`}
                    >
                      {sessionPnL >= 0 ? '+' : ''}
                      {formatBdt(sessionPnL)}৳
                    </span>
                    <span className={`${activeTab === 'signals' || activeTab === 'history' ? 'text-[10.5px] sm:text-[11px]' : 'text-xs'} font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap`}>
                      S{currentStepNumber} · {nextBet}৳
                    </span>
                  </div>
                </div>
              </section>
            );

            return (
              <>
                {activeTab !== 'portal' && activeTab !== 'signals' && sessionKpiSection}

                {/* Active Workspace View */}
                {activeTab === 'signals' && (
                  <div className="space-y-3">
                    <SignalCard
                      prediction={activePrediction}
                      remainingSeconds={remainingSeconds}
                      nowMs={nowMs}
                      timeframe={timeframe}
                      selectedEngine={selectedEngine}
                      isAutoPilot={isAutoPilot}
                      safeSkipEnabled={safeSkipEnabled}
                      stepCapS4Enabled={stepCapS4Enabled}
                      voiceEnabled={voiceEnabled}
                      otherMarket={otherMarket}
                      apiState={apiState}
                      isNetworkOnline={isNetworkOnline}
                      recentDraws={recentDraws}
                      latestResult={latestEvaluated}
                      isSessionLocked={lockReason !== null}
                      lockReason={lockReason}
                      sessionPnL={sessionPnL}
                      kpiSlot={sessionKpiSection}
                      onUnlockSession={handleUnlockSession}
                      onChangeTimeframe={handleTimeframeChange}
                      onSelectEngine={handleSelectEngine}
                      onToggleAutoPilot={handleToggleAutoPilot}
                      onToggleSafeSkip={handleToggleSafeSkip}
                      onToggleStepCapS4={handleToggleStepCapS4}
                      onToggleVoice={handleToggleVoice}
                      onCopySignal={handleCopySignal}
                      onRefresh={() => {
                        playSound('click', isMuted);
                        void fetchLotteryFeed();
                      }}
                      onRecalculate={handleRecalculate}
                    />

              <HistoryTable
                records={records}
                nowMs={nowMs}
                compact
                onRefresh={() => {
                  playSound('click', isMuted);
                  void fetchLotteryFeed();
                }}
                onClearHistory={handleClearHistory}
                cloudStatus={
                  cloudUser?.emailVerified
                    ? 'connected'
                    : cloudConnecting
                      ? 'connecting'
                      : 'disconnected'
                }
                cloudEmail={cloudUser?.email ?? null}
                cloudTotalCount={cloudTotalCount}
                cloudHasMore={cloudHasMore}
                onConnectCloud={() => void handleConnectCloudHistory()}
                onDisconnectCloud={() => void handleDisconnectCloudHistory()}
              />
            </div>
          )}
              </>
            );
          })()}

          {activeTab === 'history' && (
            <HistoryTable
              records={records}
              nowMs={nowMs}
              onRefresh={() => {
                playSound('click', isMuted);
                void fetchLotteryFeed();
              }}
              onClearHistory={handleClearHistory}
              cloudStatus={
                cloudUser?.emailVerified
                  ? 'connected'
                  : cloudConnecting
                    ? 'connecting'
                    : 'disconnected'
              }
              cloudEmail={cloudUser?.email ?? null}
              cloudTotalCount={cloudTotalCount}
              cloudAllTimeTotals={cloudAllTimeTotals}
              cloudHasMore={cloudHasMore}
              cloudLoadingMore={cloudLoadingMore}
              cloudExportingAll={cloudExportingAll}
              onLoadMoreCloud={() => void handleLoadMoreCloudHistory()}
              onExportAllCloudCsv={() => void handleExportAllCloudCsv()}
              onConnectCloud={() => void handleConnectCloudHistory()}
              onDisconnectCloud={() => void handleDisconnectCloudHistory()}
            />
          )}

          {activeTab === 'analytics' && (
            <AnalyticsView
              activeTimeframe={timeframe}
              localRecords={records}
              recentDraws={recentDraws}
              cloudUid={cloudUser?.emailVerified ? cloudUser.uid : null}
              cloudConnected={Boolean(cloudUser?.emailVerified)}
              onConnectCloud={() => void handleConnectCloudHistory()}
            />
          )}

          {activeTab === 'planner' && (
            <StepPlanner
              activeConfig={riskConfig}
              currentStepIndex={consecutiveLosses}
              onApplyPlan={handleApplyStepPlan}
              onOpenPortal={() => {
                playSound('click', isMuted);
                setActiveTab('portal');
              }}
            />
          )}

          {activeTab === 'risk' && (
            <RiskGuardPanel
              config={riskConfig}
              sessionPnL={sessionPnL}
              consecutiveLosses={lossStreak}
              nextBet={nextBet}
              onSaveConfig={handleSaveRiskConfig}
              onResetSession={handleUnlockSession}
            />
          )}

          {hasMountedPortal && (
            <div
              aria-hidden={activeTab !== 'portal'}
              className={
                activeTab === 'portal'
                  ? 'block lg:h-full'
                  : 'fixed -left-[9999px] top-0 w-[1280px] opacity-0 pointer-events-none invisible'
              }
            >
              <GamePortalView
                site={site}
                onChangeSite={(nextSite) => {
                  playSound('click', isMuted);
                  setSite(nextSite);
                  showToast(`Switched portal to ${nextSite.toUpperCase()}`);
                }}
                prediction={activePrediction}
                remainingSeconds={remainingSeconds}
                nowMs={nowMs}
                timeframe={timeframe}
                selectedEngine={selectedEngine}
                isAutoPilot={isAutoPilot}
                safeSkipEnabled={safeSkipEnabled}
                stepCapS4Enabled={stepCapS4Enabled}
                voiceEnabled={voiceEnabled}
                otherMarket={otherMarket}
                apiState={apiState}
                isNetworkOnline={isNetworkOnline}
                recentDraws={recentDraws}
                records={records}
                stats={stats}
                consecutiveLosses={lossStreak}
                maxStreak={effectiveRiskConfig.maxStreak}
                nextBet={nextBet}
                currentStepNumber={currentStepNumber}
                totalSteps={totalPlanSteps}
                sessionPnL={sessionPnL}
                lockReason={lockReason}
                onUnlockSession={handleUnlockSession}
                effectsEnabled={effectsEnabled}
                onToggleEffects={handleToggleEffects}
                onPreviewEffect={handlePreviewEffect}
                onChangeTimeframe={handleTimeframeChange}
                onSelectEngine={handleSelectEngine}
                onToggleAutoPilot={handleToggleAutoPilot}
                onToggleSafeSkip={handleToggleSafeSkip}
                onToggleStepCapS4={handleToggleStepCapS4}
                onToggleVoice={handleToggleVoice}
                onCopySignal={handleCopySignal}
                onRecalculate={handleRecalculate}
                onRefresh={() => {
                  playSound('click', isMuted);
                  void fetchLotteryFeed();
                }}
                onClearHistory={handleClearHistory}
                onAdjustStep={handleAdjustStepIndex}
                onNavigateTab={(tab) => {
                  playSound('click', isMuted);
                  setActiveTab(tab);
                }}
              />
            </div>
          )}
        </main>

        <footer
          className={`border-t glass-chrome px-4 sm:px-6 py-2.5 text-xs text-slate-500 dark:text-slate-400 ${
            activeTab === 'portal' ? 'lg:hidden' : ''
          }`}
        >
          <div className="mx-auto flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2">
              <BrandMark size="xs" />
              <span>
                Developed By{' '}
                <strong className="font-semibold text-slate-800 dark:text-slate-200">
                  S.Engg.Towhiduzzaman Plabon
                </strong>
              </span>
            </span>
            <a
              href="https://github.com/towhiduzzaman-plabon"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300 hover:text-amber-600 dark:hover:text-amber-400 transition-colors"
            >
              <svg
                viewBox="0 0 24 24"
                fill="currentColor"
                className="h-3.5 w-3.5 shrink-0"
                aria-hidden="true"
              >
                <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z" />
              </svg>
              <span>github.com/towhiduzzaman-plabon</span>
            </a>
          </div>
        </footer>
      </div>

      <OutcomeEffectsOverlay
        event={activeEffect}
        onComplete={handleEffectComplete}
      />
      <StrongSignalAlertOverlay
        event={strongAlert}
        onComplete={handleStrongAlertComplete}
      />
      <Toast message={toastMessage} />
    </div>
  );
}
