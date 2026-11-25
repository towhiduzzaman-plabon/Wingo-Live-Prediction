import { useEffect, useState } from 'react';
import { BellRing, Sparkles, Zap } from 'lucide-react';
import type { SizeSide } from '../types/signal';
import { NumberBall } from './NumberBall';

export interface StrongSignalAlertEvent {
  id: number;
  period: string;
  bs: SizeSide;
  confidence: number;
  agreementCount: number;
  mainNum: number;
  stepNum: number;
  betAmt: number;
}

interface StrongSignalAlertOverlayProps {
  event: StrongSignalAlertEvent | null;
  onComplete: () => void;
}

const ALERT_DURATION_MS = 3500;

export function StrongSignalAlertOverlay({
  event,
  onComplete,
}: StrongSignalAlertOverlayProps) {
  const [exiting, setExiting] = useState(false);

  useEffect(() => {
    if (!event) return;
    setExiting(false);

    const fadeTimer = window.setTimeout(() => {
      setExiting(true);
    }, ALERT_DURATION_MS - 350);

    const endTimer = window.setTimeout(() => {
      onComplete();
    }, ALERT_DURATION_MS);

    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(endTimer);
    };
  }, [event, onComplete]);

  if (!event) return null;

  const isBig = event.bs === 'BIG';

  return (
    <div
      role="status"
      aria-live="assertive"
      className={`pointer-events-none fixed top-4 left-1/2 -translate-x-1/2 z-[65] w-[92vw] max-w-sm transition-all duration-300 ${
        exiting ? 'opacity-0 -translate-y-2 scale-95' : 'opacity-100 translate-y-0 scale-100'
      }`}
    >
      {/* Subtle radial glow pulse behind banner */}
      <div
        aria-hidden="true"
        className={`absolute -inset-2 rounded-2xl blur-xl opacity-55 animate-pulse ${
          isBig
            ? 'bg-gradient-to-r from-amber-500/45 via-yellow-400/35 to-orange-500/45'
            : 'bg-gradient-to-r from-sky-500/45 via-cyan-400/35 to-blue-500/45'
        }`}
      />

      <div
        className={`relative overflow-hidden rounded-2xl border px-3.5 py-2.5 shadow-2xl backdrop-blur-md ${
          isBig
            ? 'border-amber-400/70 bg-slate-950/92 text-white'
            : 'border-sky-400/70 bg-slate-950/92 text-white'
        }`}
      >
        {/* Top shimmer accent line */}
        <div
          aria-hidden="true"
          className={`absolute inset-x-0 top-0 h-0.5 ${
            isBig
              ? 'bg-gradient-to-r from-transparent via-amber-400 to-transparent'
              : 'bg-gradient-to-r from-transparent via-sky-400 to-transparent'
          }`}
        />

        <div className="flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`relative flex h-9 w-9 items-center justify-center rounded-xl shrink-0 ${
                isBig
                  ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/50'
                  : 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/50'
              }`}
            >
              <span
                aria-hidden="true"
                className={`absolute inset-0 rounded-xl animate-ping opacity-35 ${
                  isBig ? 'bg-amber-400' : 'bg-sky-400'
                }`}
              />
              <BellRing className="relative h-4 w-4" aria-hidden="true" />
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span
                  className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider ${
                    isBig ? 'text-amber-300' : 'text-sky-300'
                  }`}
                >
                  <Zap className="h-3 w-3 shrink-0" aria-hidden="true" />
                  Strong Signal
                </span>
                <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                  {event.period}
                </span>
              </div>

              <div className="mt-0.5 flex items-baseline gap-2">
                <span
                  className={`font-display text-xl font-extrabold leading-none ${
                    isBig ? 'text-amber-400' : 'text-sky-400'
                  }`}
                >
                  {event.bs}
                </span>
                <span className="font-mono text-xs font-bold text-emerald-400 tabular-nums">
                  {event.confidence}%
                </span>
                <span className="font-mono text-[11px] text-slate-300 tabular-nums">
                  S{event.stepNum} · {event.betAmt}৳
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-col items-end gap-1 shrink-0">
            <NumberBall num={event.mainNum} size="sm" />
            <span className="inline-flex items-center gap-0.5 font-mono text-[10px] text-slate-300 tabular-nums">
              <Sparkles
                className={`h-2.5 w-2.5 ${isBig ? 'text-amber-300' : 'text-sky-300'}`}
                aria-hidden="true"
              />
              {event.agreementCount}/3
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
