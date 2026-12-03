export type Timeframe = '30S' | '1M';
export type ServerEngine = 'S1' | 'S2' | 'S3';
export type SiteKey = 'hgnice' | 'dkwin';
export type SizeSide = 'BIG' | 'SMALL';
export type ColorPrediction = 'GREEN' | 'RED' | 'VIOLET+GREEN' | 'VIOLET+RED';
export type RecordStatus = 'WAIT' | 'WIN' | 'WIN_JACK' | 'LOSS' | 'LOSS_JACK' | 'SKIP';
export type HistoryFilter = 'ALL' | 'WIN' | 'JACKPOT' | 'LOSS';
export type ApiConnectionState = 'online' | 'loading' | 'simulated';
export type NavTab = 'signals' | 'history' | 'analytics' | 'planner' | 'risk' | 'portal';

export interface MarketCompareSummary {
  tf: Timeframe;
  status: MarketHealthStatus;
  score: number;
  label: string;
  updatedAt: number;
}

export interface ColorEngineResult {
  side: 'GREEN' | 'RED';
  confidence: number;
  patternLabel: string;
  recentAccuracy: number;
  inverted: boolean;
  streakLength: number;
  comboLock: {
    active: boolean;
    label: string;
    targetDigits: number[];
  };
}

export interface LotteryDrawItem {
  issueNumber: string;
  number: string;
}

export interface NotebookEvaluation {
  pairKey: string;
  topNum: number;
  bottomNum: number;
  exactLetter: 'B' | 'S';
  exactSide: SizeSide;
  isCircledAnchor: boolean;
}

export interface PatternMatchResult {
  predBS: SizeSide;
  patId: number;
  patCat: string;
  matchLength: number;
  voteRatio: number;
}

export interface EngineBacktestScore {
  engine: ServerEngine;
  name: string;
  hits: number;
  total: number;
  accuracy: number;
  recentAccuracy: number;
  alignedAccuracy: number;
  inverted: boolean;
  effectiveSide: SizeSide;
  weight: number;
}

export interface FusionBreakdown {
  mode: 'FUSION' | 'MANUAL';
  khataSide: SizeSide;
  s1Side: SizeSide;
  s2Side: SizeSide;
  s3Side: SizeSide;
  patternSide: SizeSide;
  bigScore: number;
  smallScore: number;
  marginPct: number;
  analyzedDraws: number;
  panelRoundsUsed: number;
}

export interface VioletRadarInfo {
  active: boolean;
  level: 'NONE' | 'DUE' | 'WATCH' | 'SURGE';
  targetDigit: 0 | 5 | null;
  label: string;
  lockedInSlot2: boolean;
  violetGap?: number;
}

export interface VioletSniperInfo {
  active: boolean;
  tier: 'NONE' | 'WATCH' | 'SNIPER' | 'LOCK';
  score: number;
  targetDigit: 0 | 5;
  altDigit: 0 | 5;
  targetColor: 'VIOLET+RED' | 'VIOLET+GREEN';
  reasons: string[];
  summary: string;
  violetGap: number;
}

export type MarketHealthStatus = 'GOOD' | 'CAUTION' | 'BAD';

export interface MarketHealthInfo {
  status: MarketHealthStatus;
  score: number;
  label: string;
  reason: string;
}

export interface JackpotFocusInfo {
  active: boolean;
  label: string;
  reason: string;
  dominantColor: 'GREEN' | 'RED' | null;
  dominancePct: number;
}

export interface NumberPlayAdvice {
  action: 'PLAY' | 'SKIP';
  label: string;
  reason: string;
}

export interface ActivePrediction {
  period: string;
  shortP: string;
  bs: SizeSide;
  shouldSkip: boolean;
  skipReason: string | null;
  isRecoveryShot: boolean;
  isStrongSignal: boolean;
  violetRadar: VioletRadarInfo;
  violetSniper: VioletSniperInfo;
  marketHealth: MarketHealthInfo;
  jackpotFocus: JackpotFocusInfo;
  numberPlayAdvice: NumberPlayAdvice;
  colorEngine: ColorEngineResult;
  color: ColorPrediction;
  colorLabel: string;
  violet: boolean;
  mainNum: number;
  oppNum: number;
  thirdNum: number;
  confidence: number;
  agreementCount: number;
  engineUsed: ServerEngine;
  notebook: NotebookEvaluation;
  pattern: PatternMatchResult;
  engineScores: EngineBacktestScore[];
  fusion: FusionBreakdown;
}

export interface PredictionRecord {
  period: string;
  shortP: string;
  bs: SizeSide;
  isSkipped?: boolean;
  skipMarket?: 'BAD' | 'CAUTION';
  color: ColorPrediction;
  violet: boolean;
  mainNum: number;
  oppNum: number;
  thirdNum?: number;
  engineUsed: ServerEngine;
  stepNum?: number;
  betAmt: number;
  drawNum: number | null;
  drawBS: SizeSide | null;
  isJackpot: boolean;
  pnlDelta: number;
  status: RecordStatus;
  timestamp: number;
}

export interface RiskConfig {
  baseBet: number;
  takeProfit: number;
  stopLoss: number;
  maxStreak: number;
  multiplier: number;
  stepPlan?: number[];
}

export interface SessionStats {
  win: number;
  jack: number;
  loss: number;
}

export interface ServerHistoryEntry {
  period: string;
  shortP: string;
  bs: SizeSide;
  color: ColorPrediction;
  violet: boolean;
  mainNum: number;
  oppNum: number;
  thirdNum?: number;
  engineUsed: ServerEngine;
  marketStatus: MarketHealthStatus;
  confidence: number;
  drawNum: number;
  drawBS: SizeSide;
  timestamp: number;
}

