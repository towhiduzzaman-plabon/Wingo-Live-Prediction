import React, { useState, useEffect } from 'react';
import { RotateCcw, Save, ShieldCheck } from 'lucide-react';
import type { RiskConfig } from '../types/signal';
import { formatBdt } from '../lib/predictionEngine';

interface RiskGuardPanelProps {
  config: RiskConfig;
  sessionPnL: number;
  consecutiveLosses: number;
  nextBet: number;
  onSaveConfig: (next: RiskConfig) => void;
  onResetSession: () => void;
}

const SAFE_GUARD_PRESETS: {
  id: string;
  label: string;
  detail: string;
  config: Omit<RiskConfig, 'stepPlan'>;
}[] = [
  {
    id: 'safe-3-short',
    label: 'Safe 3-Step Short',
    detail: 'Base 25৳ · TP +150৳ · SL -200৳ · 3 Steps · 2.0×',
    config: { baseBet: 25, takeProfit: 150, stopLoss: 200, maxStreak: 3, multiplier: 2.0 },
  },
  {
    id: 'micro-3-safe',
    label: 'Micro 3-Step Safe',
    detail: 'Base 10৳ · TP +100৳ · SL -100৳ · 3 Steps · 2.0×',
    config: { baseBet: 10, takeProfit: 100, stopLoss: 100, maxStreak: 3, multiplier: 2.0 },
  },
  {
    id: 'gentle-4-step',
    label: 'Gentle 4-Step (1.5×)',
    detail: 'Base 20৳ · TP +200৳ · SL -200৳ · 4 Steps · 1.5×',
    config: { baseBet: 20, takeProfit: 200, stopLoss: 200, maxStreak: 4, multiplier: 1.5 },
  },
];

export function RiskGuardPanel({
  config,
  sessionPnL,
  consecutiveLosses,
  nextBet,
  onSaveConfig,
  onResetSession,
}: RiskGuardPanelProps) {
  const [draft, setDraft] = useState<RiskConfig>(config);

  useEffect(() => {
    setDraft(config);
  }, [config]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveConfig({
      baseBet: Math.max(1, draft.baseBet || 10),
      takeProfit: Math.max(10, draft.takeProfit || 500),
      stopLoss: Math.max(10, draft.stopLoss || 500),
      maxStreak: Math.max(1, Math.min(15, Math.floor(draft.maxStreak || 6))),
      multiplier: Math.max(1.1, Math.min(5.0, draft.multiplier || 2.1)),
      stepPlan: undefined,
    });
  };

  return (
    <section
      aria-labelledby="risk-guard-heading"
      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] overflow-hidden"
    >
      <div className="px-5 sm:px-6 py-5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 flex items-center justify-center">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 id="risk-guard-heading" className="font-display text-lg font-bold text-slate-950 dark:text-white">
              Risk Guard & Session Limits
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Automatically pauses live predictions when your target profit, stop-loss, or loss streak ceiling is reached
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onResetSession}
          className="inline-flex items-center gap-2 h-10 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:border-amber-500/60 transition-colors cursor-pointer whitespace-nowrap"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Reset Session Counters</span>
        </button>
      </div>

      {/* Live Guard Status Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0C1019]">
        <div className="px-5 py-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Current Session P&L</p>
          <p
            className={`mt-1 font-mono text-xl font-bold tabular-nums ${
              sessionPnL >= 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-rose-700 dark:text-rose-400'
            }`}
          >
            {sessionPnL >= 0 ? '+' : ''}
            {formatBdt(sessionPnL)}৳
          </p>
        </div>

        <div className="px-5 py-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Next Step Bet</p>
          <p className="mt-1 font-mono text-xl font-bold text-amber-700 dark:text-amber-400 tabular-nums">
            {nextBet}৳
          </p>
        </div>

        <div className="px-5 py-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Consecutive Losses</p>
          <p className="mt-1 font-mono text-xl font-bold text-slate-950 dark:text-white tabular-nums">
            {consecutiveLosses} / {config.maxStreak}
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-6">
        {/* Quick Safe Limit Presets */}
        <div className="space-y-2">
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Quick Safe Session Presets (Hard Auto-Lock on Target / Stop-Loss)
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {SAFE_GUARD_PRESETS.map((preset) => {
              const isSelected =
                draft.baseBet === preset.config.baseBet &&
                draft.takeProfit === preset.config.takeProfit &&
                draft.stopLoss === preset.config.stopLoss &&
                draft.maxStreak === preset.config.maxStreak &&
                draft.multiplier === preset.config.multiplier;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setDraft({ ...preset.config })}
                  className={`px-3.5 py-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                    isSelected
                      ? 'border-emerald-500 bg-emerald-500/12 text-emerald-900 dark:text-emerald-200'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] text-slate-800 dark:text-slate-200 hover:border-amber-500/60'
                  }`}
                >
                  <p className="text-xs font-bold leading-tight">{preset.label}</p>
                  <p className="font-mono text-[10.5px] text-slate-500 dark:text-slate-400 mt-1">
                    {preset.detail}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          <div>
            <label
              htmlFor="risk-base-bet"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Base Bet (৳)
            </label>
            <input
              id="risk-base-bet"
              type="number"
              min={1}
              value={draft.baseBet}
              onChange={(e) => setDraft({ ...draft, baseBet: parseFloat(e.target.value) || 0 })}
              className="w-full h-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3.5 font-mono text-sm font-semibold text-slate-950 dark:text-white tabular-nums"
            />
          </div>

          <div>
            <label
              htmlFor="risk-take-profit"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Take-Profit Target (৳)
            </label>
            <input
              id="risk-take-profit"
              type="number"
              min={10}
              value={draft.takeProfit}
              onChange={(e) => setDraft({ ...draft, takeProfit: parseFloat(e.target.value) || 0 })}
              className="w-full h-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3.5 font-mono text-sm font-semibold text-slate-950 dark:text-white tabular-nums"
            />
          </div>

          <div>
            <label
              htmlFor="risk-stop-loss"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Stop-Loss Limit (৳)
            </label>
            <input
              id="risk-stop-loss"
              type="number"
              min={10}
              value={draft.stopLoss}
              onChange={(e) => setDraft({ ...draft, stopLoss: parseFloat(e.target.value) || 0 })}
              className="w-full h-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3.5 font-mono text-sm font-semibold text-slate-950 dark:text-white tabular-nums"
            />
          </div>

          <div>
            <label
              htmlFor="risk-max-streak"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Max Loss Streak (1–10)
            </label>
            <input
              id="risk-max-streak"
              type="number"
              min={1}
              max={10}
              value={draft.maxStreak}
              onChange={(e) => setDraft({ ...draft, maxStreak: parseInt(e.target.value, 10) || 1 })}
              className="w-full h-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3.5 font-mono text-sm font-semibold text-slate-950 dark:text-white tabular-nums"
            />
          </div>

          <div>
            <label
              htmlFor="risk-multiplier"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Recovery Multiplier
            </label>
            <select
              id="risk-multiplier"
              value={draft.multiplier}
              onChange={(e) => setDraft({ ...draft, multiplier: parseFloat(e.target.value) })}
              className="w-full h-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3.5 font-mono text-sm font-semibold text-slate-950 dark:text-white"
            >
              <option value={1.4}>1.4× (Ultra Gentle)</option>
              <option value={1.5}>1.5× (Gentle)</option>
              <option value={1.6}>1.6× (Soft)</option>
              <option value={1.8}>1.8× (Balanced)</option>
              <option value={2.0}>2.0× (Standard)</option>
              <option value={2.1}>2.1× (Fee-Adjusted)</option>
              <option value={2.2}>2.2× (Growth)</option>
              <option value={2.5}>2.5× (Aggressive)</option>
            </select>
          </div>
        </div>

        <div className="pt-2 flex items-center justify-end">
          <button
            type="submit"
            className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-display text-sm font-bold transition-colors cursor-pointer"
          >
            <Save className="h-4 w-4" aria-hidden="true" />
            <span>Save Limits & Reset Session</span>
          </button>
        </div>
      </form>
    </section>
  );
}
