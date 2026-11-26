import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  Check,
  CheckCircle2,
  Copy,
  Globe,
  Minus,
  Plus,
  RotateCcw,
} from 'lucide-react';
import type { RiskConfig } from '../types/signal';

type CalcMode = 'capital' | 'baseBet';

interface StepRow {
  step: number;
  bet: number;
  cumulative: number;
  payout: number;
  netProfitIfWon: number;
}

export interface AppliedStepPlanPayload {
  stepBets: number[];
  multiplier: number;
  totalAllocated: number;
  startStepIndex?: number;
}

interface StepPlannerProps {
  activeConfig: RiskConfig;
  currentStepIndex: number;
  onApplyPlan: (payload: AppliedStepPlanPayload) => void;
  onOpenPortal: () => void;
}

const WINGO_PAYOUT = 1.96; // Standard 2% fee WinGo payout (0.96× net profit)
const CAPITAL_PRESETS = [500, 1000, 2000, 5000, 10000];
const BASE_BET_PRESETS = [1, 5, 10, 20, 50, 100];
const MULTIPLIER_PRESETS = [
  { value: '1.4', label: '1.4× (Ultra Gentle)' },
  { value: '1.5', label: '1.5× (Gentle Recovery)' },
  { value: '1.6', label: '1.6× (Soft)' },
  { value: '1.8', label: '1.8× (Balanced)' },
  { value: '2', label: '2.0× (Standard)' },
  { value: '2.1', label: '2.1× (Fee-Adjusted)' },
  { value: '2.2', label: '2.2× (Growth)' },
  { value: '2.5', label: '2.5× (Aggressive)' },
  { value: '3', label: '3.0× (High Recovery)' },
];

const STRATEGY_PRESETS: {
  id: string;
  label: string;
  detail: string;
  mode: CalcMode;
  baseBet: string;
  steps: string;
  multiplier: string;
  badge?: string;
}[] = [
  {
    id: 'safe-3-cap',
    label: 'Safe 3-Step Cap',
    detail: '25→50→100৳ (Max 175৳)',
    mode: 'baseBet',
    baseBet: '25',
    steps: '3',
    multiplier: '2',
    badge: 'Safe',
  },
  {
    id: 'micro-3-cap',
    label: 'Micro 3-Step',
    detail: '10→20→40৳ (Max 70৳)',
    mode: 'baseBet',
    baseBet: '10',
    steps: '3',
    multiplier: '2',
  },
  {
    id: 'gentle-4',
    label: 'Gentle 4-Step (1.5×)',
    detail: '20→30→45→68৳ (Max 163৳)',
    mode: 'baseBet',
    baseBet: '20',
    steps: '4',
    multiplier: '1.5',
  },
  {
    id: 'standard-6',
    label: 'Standard 6-Step',
    detail: '10৳ · 2.1× Recovery',
    mode: 'baseBet',
    baseBet: '10',
    steps: '6',
    multiplier: '2.1',
  },
];

function formatMoney(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded)
    ? rounded.toLocaleString()
    : rounded.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 2 });
}

function getActiveStepBets(cfg: RiskConfig): number[] {
  if (cfg.stepPlan && cfg.stepPlan.length > 0) {
    return cfg.stepPlan;
  }
  const count = Math.max(1, Math.min(15, cfg.maxStreak || 6));
  return Array.from({ length: count }, (_, idx) =>
    Math.max(1, Math.round(cfg.baseBet * Math.pow(cfg.multiplier, idx)))
  );
}

export function StepPlanner({
  activeConfig,
  currentStepIndex,
  onApplyPlan,
  onOpenPortal,
}: StepPlannerProps) {
  const initialActiveBets = useMemo(() => getActiveStepBets(activeConfig), [activeConfig]);
  const initialTotalCapital = useMemo(
    () => initialActiveBets.reduce((acc, b) => acc + b, 0),
    [initialActiveBets]
  );

  const [mode, setMode] = useState<CalcMode>(
    activeConfig.stepPlan && activeConfig.stepPlan.length > 0 ? 'capital' : 'baseBet'
  );
  const [capitalStr, setCapitalStr] = useState<string>(
    String(Math.max(100, Math.round(initialTotalCapital)))
  );
  const [baseBetStr, setBaseBetStr] = useState<string>(String(activeConfig.baseBet || 10));
  const [stepsStr, setStepsStr] = useState<string>(String(initialActiveBets.length || 6));
  const [multiplierStr, setMultiplierStr] = useState<string>(
    String(activeConfig.multiplier || 2.1)
  );
  const [selectedStartStep, setSelectedStartStep] = useState<number>(
    Math.min(Math.max(1, currentStepIndex + 1), initialActiveBets.length || 1)
  );
  const [copied, setCopied] = useState<boolean>(false);

  const parsedCapital = useMemo(() => {
    const n = parseFloat(capitalStr);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }, [capitalStr]);

  const parsedBaseBet = useMemo(() => {
    const n = parseFloat(baseBetStr);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }, [baseBetStr]);

  const parsedSteps = useMemo(() => {
    const n = parseInt(stepsStr, 10);
    if (!Number.isFinite(n) || n < 1) return 0;
    return Math.min(15, n);
  }, [stepsStr]);

  const parsedMult = useMemo(() => {
    const n = parseFloat(multiplierStr);
    if (!Number.isFinite(n) || n < 1.1) return 0;
    return Math.min(5, n);
  }, [multiplierStr]);

  const calculation = useMemo(() => {
    if (parsedSteps <= 0 || parsedMult <= 0) {
      return {
        rows: [] as StepRow[],
        totalAllocated: 0,
        remainingBuffer: 0,
        minCapitalNeeded: 0,
        maxAffordableSteps: 0,
        isCapitalInsufficient: false,
        hasNegativeProfit: false,
      };
    }

    let minCapitalNeeded = 0;
    let maxAffordableSteps = 0;
    let runningMin = 0;
    for (let i = 0; i < parsedSteps; i++) {
      const minStake = Math.max(1, Math.round(Math.pow(parsedMult, i)));
      runningMin += minStake;
      if (mode === 'capital' && runningMin <= parsedCapital) {
        maxAffordableSteps = i + 1;
      }
    }
    minCapitalNeeded = runningMin;

    const rows: StepRow[] = [];

    if (mode === 'capital') {
      if (parsedCapital <= 0) {
        return {
          rows: [],
          totalAllocated: 0,
          remainingBuffer: 0,
          minCapitalNeeded,
          maxAffordableSteps: 0,
          isCapitalInsufficient: false,
          hasNegativeProfit: false,
        };
      }

      const sumFactor =
        parsedMult === 1
          ? parsedSteps
          : (Math.pow(parsedMult, parsedSteps) - 1) / (parsedMult - 1);
      const exactBase = parsedCapital / sumFactor;

      let cumulative = 0;
      for (let i = 0; i < parsedSteps; i++) {
        const rawBet = exactBase * Math.pow(parsedMult, i);
        const bet = Math.max(1, Math.floor(rawBet));
        cumulative += bet;
        const payout = Math.round(bet * WINGO_PAYOUT * 100) / 100;
        const netProfitIfWon = Math.round((payout - cumulative) * 100) / 100;
        rows.push({
          step: i + 1,
          bet,
          cumulative,
          payout,
          netProfitIfWon,
        });
      }

      const totalAllocated = rows.length > 0 ? rows[rows.length - 1].cumulative : 0;
      const remainingBuffer = Math.round((parsedCapital - totalAllocated) * 100) / 100;
      const isCapitalInsufficient = totalAllocated > parsedCapital || exactBase < 1;
      const hasNegativeProfit = rows.some((r) => r.netProfitIfWon < 0);

      return {
        rows,
        totalAllocated,
        remainingBuffer,
        minCapitalNeeded,
        maxAffordableSteps,
        isCapitalInsufficient,
        hasNegativeProfit,
      };
    }

    // Mode: 'baseBet'
    if (parsedBaseBet <= 0) {
      return {
        rows: [],
        totalAllocated: 0,
        remainingBuffer: 0,
        minCapitalNeeded: 0,
        maxAffordableSteps: parsedSteps,
        isCapitalInsufficient: false,
        hasNegativeProfit: false,
      };
    }

    let cumulative = 0;
    for (let i = 0; i < parsedSteps; i++) {
      const bet = Math.max(1, Math.round(parsedBaseBet * Math.pow(parsedMult, i)));
      cumulative += bet;
      const payout = Math.round(bet * WINGO_PAYOUT * 100) / 100;
      const netProfitIfWon = Math.round((payout - cumulative) * 100) / 100;
      rows.push({
        step: i + 1,
        bet,
        cumulative,
        payout,
        netProfitIfWon,
      });
    }

    const totalAllocated = rows.length > 0 ? rows[rows.length - 1].cumulative : 0;
    const hasNegativeProfit = rows.some((r) => r.netProfitIfWon < 0);

    return {
      rows,
      totalAllocated,
      remainingBuffer: 0,
      minCapitalNeeded: totalAllocated,
      maxAffordableSteps: parsedSteps,
      isCapitalInsufficient: false,
      hasNegativeProfit,
    };
  }, [mode, parsedCapital, parsedBaseBet, parsedSteps, parsedMult]);

  const effectiveStartStep = useMemo(() => {
    if (calculation.rows.length === 0) return 1;
    return Math.min(Math.max(1, selectedStartStep), calculation.rows.length);
  }, [calculation.rows.length, selectedStartStep]);

  const isPlanSyncedWithLive = useMemo(() => {
    if (calculation.rows.length === 0) return false;
    if (calculation.rows.length !== initialActiveBets.length) return false;
    const betsMatch = calculation.rows.every((r, idx) => r.bet === initialActiveBets[idx]);
    const stepMatches = effectiveStartStep - 1 === Math.min(currentStepIndex, initialActiveBets.length - 1);
    return betsMatch && stepMatches;
  }, [calculation.rows, initialActiveBets, effectiveStartStep, currentStepIndex]);

  const liveStepIdx = Math.min(Math.max(0, currentStepIndex), Math.max(0, initialActiveBets.length - 1));
  const liveCurrentBet = initialActiveBets[liveStepIdx] ?? activeConfig.baseBet;

  const adjustSteps = (delta: number) => {
    const current = parsedSteps || 1;
    const next = Math.max(1, Math.min(15, current + delta));
    setStepsStr(String(next));
    if (selectedStartStep > next) setSelectedStartStep(next);
  };

  const handleReset = () => {
    setMode('capital');
    setCapitalStr('1000');
    setBaseBetStr('10');
    setStepsStr('7');
    setMultiplierStr('2.1');
    setSelectedStartStep(1);
  };

  const handleApplyToLive = (overrideStartStep?: number) => {
    if (calculation.rows.length === 0 || parsedMult <= 0) return;
    const stepBets = calculation.rows.map((r) => r.bet);
    const startIdx = Math.min(
      Math.max(0, (overrideStartStep ?? effectiveStartStep) - 1),
      stepBets.length - 1
    );
    onApplyPlan({
      stepBets,
      multiplier: parsedMult,
      totalAllocated: calculation.totalAllocated,
      startStepIndex: startIdx,
    });
  };

  const handleCopyPlan = async () => {
    if (calculation.rows.length === 0) return;
    const header =
      mode === 'capital'
        ? `WinGo Step Plan | Capital: ${formatMoney(parsedCapital)}৳ | ${parsedSteps} Steps | ${parsedMult}×`
        : `WinGo Step Plan | Base Bet: ${formatMoney(parsedBaseBet)}৳ | ${parsedSteps} Steps | ${parsedMult}× | Total Needed: ${formatMoney(calculation.totalAllocated)}৳`;
    const lines = calculation.rows.map(
      (r) =>
        `Step ${r.step}: Bet ${formatMoney(r.bet)}৳ | Total ${formatMoney(r.cumulative)}৳ | Net ${
          r.netProfitIfWon >= 0 ? '+' : ''
        }${formatMoney(r.netProfitIfWon)}৳`
    );
    try {
      await navigator.clipboard.writeText(`${header}\n${lines.join('\n')}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  const isPresetMultiplier = MULTIPLIER_PRESETS.some(
    (p) => parseFloat(p.value) === parsedMult
  );

  const startStepBet = calculation.rows[effectiveStartStep - 1]?.bet ?? 0;

  return (
    <section
      aria-labelledby="step-planner-heading"
      className="rounded-xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] overflow-hidden"
    >
      {/* Compact Responsive Header */}
      <div className="px-3.5 sm:px-5 py-2.5 sm:py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-8 w-8 sm:h-9 sm:w-9 rounded-lg sm:rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
            <Calculator className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2
              id="step-planner-heading"
              className="font-display text-sm sm:text-base font-bold text-slate-950 dark:text-white leading-tight truncate"
            >
              Capital &amp; Step Calculator
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              Build your step plan &amp; sync with Live Signals / Game Portal
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void handleCopyPlan()}
            disabled={calculation.rows.length === 0}
            aria-label="Copy step plan"
            className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] text-[11px] sm:text-xs font-semibold text-slate-700 dark:text-slate-300 hover:border-amber-500/60 disabled:opacity-40 cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span className="hidden xs:inline sm:inline">Copy</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={handleReset}
            aria-label="Reset calculator"
            className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] text-[11px] sm:text-xs font-semibold text-slate-700 dark:text-slate-300 hover:border-amber-500/60 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset</span>
          </button>
        </div>
      </div>

      {/* Live Active Sync Banner */}
      <div className="px-3.5 sm:px-5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0C1019] flex flex-col md:flex-row md:items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] sm:text-xs min-w-0">
          <span className="inline-flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>Active Plan:</span>
          </span>
          <span className="font-mono font-bold text-amber-700 dark:text-amber-400 tabular-nums whitespace-nowrap">
            S{liveStepIdx + 1}/{initialActiveBets.length} · {formatMoney(liveCurrentBet)}৳
          </span>
          <span className="font-mono text-[10.5px] sm:text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
            ({initialActiveBets.slice(0, 4).join(' → ')}
            {initialActiveBets.length > 4 ? ` → … → ${initialActiveBets[initialActiveBets.length - 1]}` : ''}
            ৳)
          </span>
        </div>

        <div className="grid grid-cols-[1fr_auto] md:flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            disabled={calculation.rows.length === 0}
            onClick={() => handleApplyToLive()}
            className={`inline-flex items-center justify-center gap-1.5 h-8 sm:h-9 px-3 sm:px-3.5 rounded-lg text-[11px] sm:text-xs font-display font-bold transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap ${
              isPlanSyncedWithLive
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
            }`}
          >
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              {isPlanSyncedWithLive
                ? 'Synced with Portal'
                : `Apply (S${effectiveStartStep}: ${formatMoney(startStepBet)}৳)`}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenPortal}
            className="inline-flex items-center justify-center gap-1.5 h-8 sm:h-9 px-2.5 sm:px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] sm:text-xs font-semibold text-slate-800 dark:text-slate-200 hover:border-amber-500/60 cursor-pointer whitespace-nowrap"
          >
            <Globe className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>Portal</span>
          </button>
        </div>
      </div>

      <div className="p-3 sm:p-5 space-y-3.5 sm:space-y-4">
        {/* Calculation Mode Toggle + Quick Safe Presets */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div
            role="group"
            aria-label="Calculation mode"
            className="grid grid-cols-2 sm:inline-grid p-0.5 sm:p-1 rounded-lg sm:rounded-xl bg-slate-100 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800 w-full sm:w-auto shrink-0"
          >
            <button
              type="button"
              onClick={() => setMode('capital')}
              aria-pressed={mode === 'capital'}
              className={`px-3 sm:px-4 py-1.5 rounded-md sm:rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'capital'
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              By Total Capital
            </button>
            <button
              type="button"
              onClick={() => setMode('baseBet')}
              aria-pressed={mode === 'baseBet'}
              className={`px-3 sm:px-4 py-1.5 rounded-md sm:rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'baseBet'
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              By Starting Bet
            </button>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5">
            {STRATEGY_PRESETS.map((preset) => {
              const isSelected =
                mode === preset.mode &&
                baseBetStr === preset.baseBet &&
                stepsStr === preset.steps &&
                parseFloat(multiplierStr) === parseFloat(preset.multiplier);
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setMode(preset.mode);
                    setBaseBetStr(preset.baseBet);
                    setStepsStr(preset.steps);
                    setMultiplierStr(preset.multiplier);
                    setSelectedStartStep(1);
                  }}
                  title={preset.detail}
                  className={`px-2.5 py-1.5 rounded-lg border text-left transition-colors cursor-pointer ${
                    isSelected
                      ? 'border-emerald-500 bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] text-slate-700 dark:text-slate-300 hover:border-amber-500/60'
                  }`}
                >
                  <div className="flex items-center gap-1 text-[11px] font-bold leading-tight">
                    <span>{preset.label}</span>
                    {preset.badge && (
                      <span className="px-1 py-0.5 rounded bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-[9px] font-bold uppercase leading-none">
                        {preset.badge}
                      </span>
                    )}
                  </div>
                  <div className="font-mono text-[9.5px] text-slate-500 dark:text-slate-400 leading-tight mt-0.5">
                    {preset.detail}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Compact Responsive Inputs: Mobile stacks Capital full-width + Steps/Multiplier side-by-side; PC 3-col */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-4">
          {mode === 'capital' ? (
            <div className="col-span-2 sm:col-span-1">
              <label
                htmlFor="planner-capital"
                className="block text-[11px] sm:text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Total Capital (৳)
              </label>
              <input
                id="planner-capital"
                type="text"
                inputMode="decimal"
                value={capitalStr}
                onChange={(e) => {
                  const cleaned = e.target.value.replace(/[^0-9.]/g, '');
                  if ((cleaned.match(/\./g) || []).length <= 1) {
                    setCapitalStr(cleaned);
                  }
                }}
                placeholder="e.g. 1000"
                className="w-full h-9 sm:h-10 rounded-lg sm:rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3 font-mono text-sm font-semibold text-slate-950 dark:text-white tabular-nums focus:outline-none focus:border-amber-500"
              />
              <div className="mt-1.5 flex flex-wrap gap-1">
                {CAPITAL_PRESETS.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setCapitalStr(String(amt))}
                    className={`px-2 py-0.5 rounded-md text-[10.5px] sm:text-[11px] font-mono font-semibold border cursor-pointer transition-colors ${
                      parsedCapital === amt
                        ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-amber-500/50'
                    }`}
                  >
                    {amt >= 1000 ? `${amt / 1000}k` : amt}৳
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="col-span-2 sm:col-span-1">
              <label
                htmlFor="planner-base-bet"
                className="block text-[11px] sm:text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Step 1 Starting Bet (৳)
              </label>
              <input
                id="planner-base-bet"
                type="text"
                inputMode="decimal"
                value={baseBetStr}
                onChange={(e) => {
                  const cleaned = e.target.value.replace(/[^0-9.]/g, '');
                  if ((cleaned.match(/\./g) || []).length <= 1) {
                    setBaseBetStr(cleaned);
                  }
                }}
                placeholder="e.g. 10"
                className="w-full h-9 sm:h-10 rounded-lg sm:rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3 font-mono text-sm font-semibold text-slate-950 dark:text-white tabular-nums focus:outline-none focus:border-amber-500"
              />
              <div className="mt-1.5 flex flex-wrap gap-1">
                {BASE_BET_PRESETS.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setBaseBetStr(String(amt))}
                    className={`px-2 py-0.5 rounded-md text-[10.5px] sm:text-[11px] font-mono font-semibold border cursor-pointer transition-colors ${
                      parsedBaseBet === amt
                        ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-amber-500/50'
                    }`}
                  >
                    {amt}৳
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Steps with - / + Stepper */}
          <div className="col-span-1">
            <label
              htmlFor="planner-steps"
              className="block text-[11px] sm:text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
            >
              Steps (1–15)
            </label>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => adjustSteps(-1)}
                aria-label="Decrease steps"
                className="inline-flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-lg sm:rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] text-slate-700 dark:text-slate-300 hover:border-amber-500/60 cursor-pointer"
              >
                <Minus className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              </button>
              <input
                id="planner-steps"
                type="text"
                inputMode="numeric"
                value={stepsStr}
                onChange={(e) => {
                  const cleaned = e.target.value.replace(/[^0-9]/g, '');
                  if (cleaned === '') {
                    setStepsStr('');
                  } else {
                    const num = Math.min(15, parseInt(cleaned, 10));
                    setStepsStr(String(num));
                  }
                }}
                onBlur={() => {
                  if (!parsedSteps) setStepsStr('1');
                }}
                placeholder="7"
                className="w-full min-w-0 h-9 sm:h-10 rounded-lg sm:rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-1.5 text-center font-mono text-sm font-semibold text-slate-950 dark:text-white tabular-nums focus:outline-none focus:border-amber-500"
              />
              <button
                type="button"
                onClick={() => adjustSteps(1)}
                aria-label="Increase steps"
                className="inline-flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-lg sm:rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] text-slate-700 dark:text-slate-300 hover:border-amber-500/60 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              </button>
            </div>
            <p className="mt-1 text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 leading-tight">
              Tap row below for start step
            </p>
          </div>

          {/* Multiplier */}
          <div className="col-span-1">
            <label
              htmlFor="planner-multiplier"
              className="block text-[11px] sm:text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
            >
              Multiplier (1.1–5×)
            </label>
            <div className="flex items-center gap-1">
              <select
                id="planner-multiplier"
                value={isPresetMultiplier ? String(parsedMult) : 'custom'}
                onChange={(e) => {
                  if (e.target.value !== 'custom') {
                    setMultiplierStr(e.target.value);
                  }
                }}
                className="flex-1 min-w-0 h-9 sm:h-10 rounded-lg sm:rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-1.5 sm:px-2.5 font-mono text-xs font-semibold text-slate-950 dark:text-white focus:outline-none focus:border-amber-500"
              >
                {MULTIPLIER_PRESETS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
                {!isPresetMultiplier && <option value="custom">Custom ({multiplierStr || '—'}×)</option>}
              </select>
              <input
                type="text"
                inputMode="decimal"
                aria-label="Custom multiplier"
                value={multiplierStr}
                onChange={(e) => {
                  const cleaned = e.target.value.replace(/[^0-9.]/g, '');
                  if ((cleaned.match(/\./g) || []).length <= 1) {
                    setMultiplierStr(cleaned);
                  }
                }}
                placeholder="2.1"
                className="w-12 sm:w-14 shrink-0 h-9 sm:h-10 rounded-lg sm:rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-1 text-center font-mono text-xs sm:text-sm font-semibold text-slate-950 dark:text-white tabular-nums focus:outline-none focus:border-amber-500"
              />
            </div>
            <p className="mt-1 text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 leading-tight">
              1.5×–1.8× gentle · 2.1× covers 2% fee
            </p>
          </div>
        </div>

        {/* Warning Banners */}
        {mode === 'capital' && calculation.isCapitalInsufficient && (
          <div
            role="alert"
            className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <span>
                <strong>{formatMoney(parsedCapital)}৳</strong> is too small for{' '}
                <strong>{parsedSteps} steps</strong> at <strong>{parsedMult}×</strong>. Min:{' '}
                <strong>{formatMoney(calculation.minCapitalNeeded)}৳</strong>.
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCapitalStr(String(calculation.minCapitalNeeded))}
                className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold cursor-pointer"
              >
                Set {formatMoney(calculation.minCapitalNeeded)}৳
              </button>
              {calculation.maxAffordableSteps >= 1 &&
                calculation.maxAffordableSteps < parsedSteps && (
                  <button
                    type="button"
                    onClick={() => setStepsStr(String(calculation.maxAffordableSteps))}
                    className="px-2.5 py-1 rounded-lg border border-amber-500/50 hover:bg-amber-500/15 font-semibold cursor-pointer"
                  >
                    Use {calculation.maxAffordableSteps} Steps
                  </button>
                )}
            </div>
          </div>
        )}

        {calculation.hasNegativeProfit && !calculation.isCapitalInsufficient && (
          <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-800 dark:text-rose-200">
            <span>
              At <strong>{parsedMult}×</strong>, deeper steps have negative net profit (2% fee).
            </span>
            <button
              type="button"
              onClick={() => setMultiplierStr('2.1')}
              className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-semibold cursor-pointer"
            >
              Switch to 2.1×
            </button>
          </div>
        )}

        {/* Compact Summary Metadata Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
          <div className="py-2 px-2.5 sm:py-2.5 sm:px-3.5 rounded-lg sm:rounded-xl bg-slate-50 dark:bg-[#0C1019] border border-slate-200 dark:border-slate-800">
            <span className="block text-[10.5px] sm:text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {mode === 'capital' ? 'Total Allocated' : 'Capital Needed'}
            </span>
            <span className="font-mono text-sm sm:text-base font-bold text-slate-950 dark:text-white tabular-nums">
              {formatMoney(calculation.totalAllocated)}৳
            </span>
          </div>

          <div className="py-2 px-2.5 sm:py-2.5 sm:px-3.5 rounded-lg sm:rounded-xl bg-slate-50 dark:bg-[#0C1019] border border-slate-200 dark:border-slate-800">
            <span className="block text-[10.5px] sm:text-[11px] text-slate-500 dark:text-slate-400 truncate">
              Base Step 1
            </span>
            <span className="font-mono text-sm sm:text-base font-bold text-amber-700 dark:text-amber-400 tabular-nums">
              {formatMoney(calculation.rows[0]?.bet ?? 0)}৳
            </span>
          </div>

          <div className="py-2 px-2.5 sm:py-2.5 sm:px-3.5 rounded-lg sm:rounded-xl bg-slate-50 dark:bg-[#0C1019] border border-slate-200 dark:border-slate-800">
            <span className="block text-[10.5px] sm:text-[11px] text-slate-500 dark:text-slate-400 truncate">
              Final Step ({parsedSteps || 0})
            </span>
            <span className="font-mono text-sm sm:text-base font-bold text-sky-700 dark:text-sky-400 tabular-nums">
              {formatMoney(
                calculation.rows.length > 0
                  ? calculation.rows[calculation.rows.length - 1].bet
                  : 0
              )}
              ৳
            </span>
          </div>

          <div className="py-2 px-2.5 sm:py-2.5 sm:px-3.5 rounded-lg sm:rounded-xl bg-slate-50 dark:bg-[#0C1019] border border-slate-200 dark:border-slate-800">
            <span className="block text-[10.5px] sm:text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {mode === 'capital' ? 'Safety Reserve' : 'Step 1 Profit'}
            </span>
            {mode === 'capital' ? (
              <span
                className={`font-mono text-sm sm:text-base font-bold tabular-nums ${
                  calculation.remainingBuffer >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-700 dark:text-rose-400'
                }`}
              >
                {calculation.remainingBuffer >= 0 ? '' : '-'}
                {formatMoney(Math.abs(calculation.remainingBuffer))}৳
              </span>
            ) : (
              <span className="font-mono text-sm sm:text-base font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                +{formatMoney(calculation.rows[0]?.netProfitIfWon ?? 0)}৳
              </span>
            )}
          </div>
        </div>

        {/* Zero-Scroll Responsive Step Breakdown Table (Fits 100% on mobile & PC cleanly) */}
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {calculation.rows.length === 0 ? (
            <div className="py-8 px-4 text-center text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              Enter a valid {mode === 'capital' ? 'total capital' : 'starting bet'}, step count
              (1–15), and multiplier (1.1×–5.0×) to generate your plan.
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D111A] text-[10.5px] sm:text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <th scope="col" className="py-2 pl-2.5 sm:pl-4 pr-1.5 sm:pr-3 whitespace-nowrap">
                    Step
                  </th>
                  <th scope="col" className="py-2 px-1.5 sm:px-3 text-right whitespace-nowrap">
                    Stake
                  </th>
                  <th scope="col" className="py-2 px-1.5 sm:px-3 text-right whitespace-nowrap">
                    <span className="sm:hidden">Total</span>
                    <span className="hidden sm:inline">Total Invested</span>
                  </th>
                  <th scope="col" className="py-2 px-3 text-right hidden sm:table-cell whitespace-nowrap">
                    Win Payout
                  </th>
                  <th scope="col" className="py-2 pl-1.5 sm:pl-3 pr-2.5 sm:pr-4 text-right whitespace-nowrap">
                    <span className="sm:hidden">Net Win</span>
                    <span className="hidden sm:inline">Net Profit if Won</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/80 font-mono text-xs sm:text-sm tabular-nums">
                {calculation.rows.map((row) => {
                  const isSelected = effectiveStartStep === row.step;
                  return (
                    <tr
                      key={row.step}
                      onClick={() => setSelectedStartStep(row.step)}
                      className={`cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-amber-500/12 dark:bg-amber-500/15'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/35'
                      }`}
                    >
                      <td className="py-2 sm:py-2.5 pl-2.5 sm:pl-4 pr-1.5 sm:pr-3 font-sans text-[11px] sm:text-xs font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className={`inline-block h-1.5 w-1.5 sm:h-2 sm:w-2 rounded-full shrink-0 ${
                              isSelected ? 'bg-amber-500' : 'bg-slate-300 dark:bg-slate-700'
                            }`}
                          />
                          <span className="sm:hidden">S{row.step}</span>
                          <span className="hidden sm:inline">Step {row.step}</span>
                          {isSelected && (
                            <span className="text-[9.5px] sm:text-[10px] font-bold text-amber-700 dark:text-amber-400">
                              Start
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="py-2 sm:py-2.5 px-1.5 sm:px-3 text-right font-bold text-amber-700 dark:text-amber-400 whitespace-nowrap">
                        {formatMoney(row.bet)}৳
                      </td>
                      <td className="py-2 sm:py-2.5 px-1.5 sm:px-3 text-right text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {formatMoney(row.cumulative)}৳
                      </td>
                      <td className="py-2 sm:py-2.5 px-3 text-right text-slate-600 dark:text-slate-400 hidden sm:table-cell whitespace-nowrap">
                        {formatMoney(row.payout)}৳
                      </td>
                      <td
                        className={`py-2 sm:py-2.5 pl-1.5 sm:pl-3 pr-2.5 sm:pr-4 text-right font-semibold whitespace-nowrap ${
                          row.netProfitIfWon >= 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-700 dark:text-rose-400'
                        }`}
                      >
                        {row.netProfitIfWon >= 0 ? '+' : ''}
                        {formatMoney(row.netProfitIfWon)}৳
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Bottom Apply CTA (Full-width thumb-friendly on mobile, sleek inline on PC) */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-0.5">
          <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
            Applying updates active bet, P&amp;L &amp; auto step progression across Live Signals &amp;
            Game Portal.
          </p>
          <button
            type="button"
            disabled={calculation.rows.length === 0}
            onClick={() => handleApplyToLive()}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 h-10 px-4 sm:px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-display text-xs font-bold transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>
              Apply {parsedSteps}-Step Plan (S{effectiveStartStep}: {formatMoney(startStepBet)}৳)
            </span>
          </button>
        </div>
      </div>
    </section>
  );
}
