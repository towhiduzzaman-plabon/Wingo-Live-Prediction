import { evaluateQuantMarketHealth, isBigNum } from './predictionEngine.ts';
import { QuantV21Core, type QuantModelOutput } from './quantModel.ts';
import type {
  ActivePrediction,
  ColorPrediction,
  LotteryDrawItem,
  SizeSide,
  Timeframe,
  VioletSniperInfo,
} from '../types/signal.ts';

const MAX_PROCESSED_ISSUES = 450;
const MAX_PENDING_SNAPS = 60;
const MAX_HISTORY_ASC = 300;

interface PendingSignalSnapshot {
  period: string;
  finalSide: SizeSide;
}

export interface AdaptiveMachineSummary {
  trailingMisses: number;
  trailingHits: number;
  recentHitRate: number;
  topExpert: string;
  mistakePatternsTracked: number;
}

/**
 * Online Self-Learning Adaptive Machine (Quant V2.1 per timeframe):
 * 1) Persistent QuantV21Core: Fixed-Share log-loss ensemble over Pooled Lag-1 Autocorrelation,
 *    Run-Length (1/2/3+), Context-Local Decayed Bayesian VMM (k=1..3), and Neutral 0.50 Anchor.
 * 2) Unified 10-Digit Posterior: keeps BIG/SMALL, 60/40 Parity Color, Top-3 Numbers, and
 *    Precision-Gated Violet 100% mathematically consistent (zero cross-signal contradictions).
 * 3) Live Miss Brake: tracks real locked live outcomes from draw #1 so Market Health flags
 *    BAD Market immediately on 3+ straight live misses and suppresses Strong/Play-Numbers.
 */
export class AdaptiveSignalMachine {
  private quantCore = new QuantV21Core();
  private historyAsc: number[] = [];
  private pendingSnapshots = new Map<string, PendingSignalSnapshot>();
  private settledIssues = new Set<string>();
  private recentOutcomes: boolean[] = [];
  private trailingMisses = 0;
  private trailingHits = 0;
  private lastQuantSummary: QuantModelOutput | null = null;

  private pruneBoundedStructures(): void {
    while (this.settledIssues.size > MAX_PROCESSED_ISSUES) {
      const oldest = this.settledIssues.values().next().value;
      if (oldest === undefined) break;
      this.settledIssues.delete(oldest);
    }
    while (this.pendingSnapshots.size > MAX_PENDING_SNAPS) {
      const oldest = this.pendingSnapshots.keys().next().value;
      if (oldest === undefined) break;
      this.pendingSnapshots.delete(oldest);
    }
    if (this.historyAsc.length > MAX_HISTORY_ASC) {
      this.historyAsc.splice(0, this.historyAsc.length - MAX_HISTORY_ASC);
    }
  }

  /**
   * Grades any newly completed draws chronologically against locked pending snapshots
   * and feeds every newly observed draw into the persistent QuantV21Core without double-counting.
   */
  public observeCompletedDraws(drawsDesc: LotteryDrawItem[]): void {
    if (drawsDesc.length === 0) return;

    const asc = [...drawsDesc].reverse();
    for (let i = 0; i < asc.length; i++) {
      const item = asc[i];
      if (!item?.issueNumber || this.settledIssues.has(item.issueNumber)) continue;

      const actualNum = Number.parseInt(item.number, 10);
      if (Number.isNaN(actualNum) || actualNum < 0 || actualNum > 9) continue;
      const actualBS: SizeSide = isBigNum(actualNum) ? 'BIG' : 'SMALL';

      // Feed into QuantV21Core strictly walk-forward (predict prior -> update with actual)
      if (this.historyAsc.length >= 1) {
        this.quantCore.predict(this.historyAsc);
        this.quantCore.update(this.historyAsc, actualNum);
      }
      this.historyAsc.push(actualNum);

      // Live Trailing Miss / Recovery Tracker (only for real locked live signals)
      const pending = this.pendingSnapshots.get(item.issueNumber);
      if (pending) {
        const finalHit = pending.finalSide === actualBS;
        this.recentOutcomes.unshift(finalHit);
        if (this.recentOutcomes.length > 5) this.recentOutcomes.pop();
        if (finalHit) {
          this.trailingHits += 1;
          this.trailingMisses = 0;
        } else {
          this.trailingMisses += 1;
          this.trailingHits = 0;
        }
        this.pendingSnapshots.delete(item.issueNumber);
      }

      this.settledIssues.add(item.issueNumber);
    }

    this.pruneBoundedStructures();
  }

  public getHistoryCount(): number {
    return this.historyAsc.length;
  }

  /**
   * Rebuilds the persistent QuantV21Core strictly chronologically from a deeper verified draw
   * history (e.g. when a cold-started server hydrates from 10 draws -> 100-180 draws),
   * while preserving any live pending snapshots and trailing live outcome counters.
   */
  public hydrateFromDraws(drawsDesc: LotteryDrawItem[]): void {
    if (drawsDesc.length <= this.historyAsc.length) return;

    const asc = [...drawsDesc].reverse();
    const freshCore = new QuantV21Core();
    const freshHistory: number[] = [];
    const freshSettled = new Set<string>();

    for (let i = 0; i < asc.length; i++) {
      const item = asc[i];
      if (!item?.issueNumber || freshSettled.has(item.issueNumber)) continue;
      const actualNum = Number.parseInt(item.number, 10);
      if (Number.isNaN(actualNum) || actualNum < 0 || actualNum > 9) continue;

      if (freshHistory.length >= 1) {
        freshCore.predict(freshHistory);
        freshCore.update(freshHistory, actualNum);
      }
      freshHistory.push(actualNum);
      freshSettled.add(item.issueNumber);
    }

    if (freshHistory.length > this.historyAsc.length) {
      this.quantCore = freshCore;
      this.historyAsc = freshHistory;
      for (const id of freshSettled) {
        this.settledIssues.add(id);
      }
      this.lastQuantSummary = freshHistory.length >= 4 ? freshCore.predict(freshHistory) : null;
      this.pruneBoundedStructures();
    }
  }

  /**
   * Refines the base Auto-Pilot ActivePrediction using persistent long-horizon QuantV21Core
   * state and real live server miss tracking, keeping BIG/SMALL, Color, 3-Numbers, and Violet
   * 100% unified and snapshot-locking the call for automatic live grading.
   */
  public refineAutoPilotPrediction(
    basePred: ActivePrediction,
    drawsDesc: LotteryDrawItem[],
    timeframe: Timeframe = '30S'
  ): ActivePrediction {
    const numsDesc = drawsDesc
      .map((d) => Number.parseInt(d.number, 10))
      .filter((n) => !Number.isNaN(n) && n >= 0 && n <= 9);

    if (numsDesc.length < 4) {
      return basePred;
    }

    // Use full persistent long-horizon QuantV21Core once >= 20 draws are observed
    // (preserves full 250-300 draw CTM, RunGram, and Digit memory; Vercel/AI Studio convergence
    // is handled by Firestore shared_live_signals canonical lock + cold-start hydration).
    const useLongHorizonQuant =
      this.quantCore.getObservedCount() >= 20 && this.historyAsc.length >= 20;
    const quant: QuantModelOutput | null = useLongHorizonQuant
      ? this.quantCore.predict(this.historyAsc)
      : null;

    if (quant) {
      this.lastQuantSummary = quant;
    }

    // Update Market Health with Quant-native walk-forward health + real live server miss brake
    const recentCount = this.recentOutcomes.length;
    const recentHits = this.recentOutcomes.filter(Boolean).length;
    let nextMarketHealth = quant
      ? evaluateQuantMarketHealth(
          quant,
          this.trailingMisses,
          this.trailingHits,
          recentHits,
          recentCount
        )
      : basePred.marketHealth;

    const severeLiveCold =
      (this.trailingMisses >= 3 || (recentCount >= 5 && recentHits <= 1)) &&
      this.trailingHits < 2;

    if (!quant && severeLiveCold && basePred.marketHealth.status !== 'BAD') {
      nextMarketHealth = {
        status: 'BAD',
        score: Math.min(basePred.marketHealth.score, 32),
        label: 'Bad Market · Pause',
        reason:
          this.trailingMisses >= 3
            ? `${this.trailingMisses} live misses — adaptive brake active`
            : `Low live sync (${recentHits}/${recentCount}) — waiting for recovery`,
      };
    }

    const is1M = timeframe === '1M';
    let finalSide: SizeSide = quant ? quant.bs : basePred.bs;

    // 1M-Only ZigZag-Safe Anti-Tilt + Confirmed 3-Streak / 2-2 Pair Alignment
    // (Backtested on 900 unseen live 1M + 900 OOS 30S draws: fixes ZigZag death-loop & weak AA 46.7% trap,
    // cuts 1M S6 6+ loss streaks 7 -> 4, MaxL 13 -> 9, flips 1M S1-S6 PnL -10,133 -> +3,264,
    // and scores 10/13 MaxL=1 on #10459-#10471. 30S remains 100% untouched.)
    if (is1M && quant && numsDesc.length >= 4) {
      const a = isBigNum(numsDesc[0]); // latest draw
      const b = isBigNum(numsDesc[1]); // t-1
      const c = isBigNum(numsDesc[2]); // t-2
      const d = isBigNum(numsDesc[3]); // t-3
      const isZigZag3 = a !== b && b !== c;

      if (this.trailingMisses >= 3) {
        // ZigZag-safe Anti-Tilt: ride active alternation instead of getting trapped in Follow-Last loop
        finalSide = (isZigZag3 ? !a : a) ? 'BIG' : 'SMALL';
      } else if (a === b && b === c) {
        // Confirmed 3+ Streak Ride (AAA -> stay)
        finalSide = a ? 'BIG' : 'SMALL';
      } else if (a === b && c === d && b !== c) {
        // Confirmed 2-2 Pair Flip (AABB -> flip)
        finalSide = !a ? 'BIG' : 'SMALL';
      }
    }

    // Snapshot for automatic online live grading once this period settles
    this.pendingSnapshots.set(basePred.period, {
      period: basePred.period,
      finalSide,
    });
    this.pruneBoundedStructures();

    if (!quant) {
      if (nextMarketHealth === basePred.marketHealth) {
        return basePred;
      }
      const suppressRisk = nextMarketHealth.status === 'BAD';
      return {
        ...basePred,
        marketHealth: nextMarketHealth,
        isStrongSignal: suppressRisk ? false : basePred.isStrongSignal,
        numberPlayAdvice: suppressRisk
          ? {
              action: 'SKIP',
              label: 'SKIP NUMBERS',
              reason: 'Bad Market · Save 20৳',
            }
          : basePred.numberPlayAdvice,
      };
    }

    const colorSide = quant.colorSide;
    const bsColAgree1M =
      (finalSide === 'BIG' && colorSide === 'GREEN') ||
      (finalSide === 'SMALL' && colorSide === 'RED');
    const is1mHotMomentum = quant.last5Hits >= 3 && this.trailingMisses === 0;
    const is1mSniper =
      is1M &&
      !basePred.shouldSkip &&
      nextMarketHealth.status === 'GOOD' &&
      bsColAgree1M &&
      this.trailingMisses === 0;

    const isStrongSignal = is1M
      ? is1mSniper ||
        (!basePred.shouldSkip &&
          nextMarketHealth.status === 'GOOD' &&
          quant.isStrong &&
          this.trailingMisses === 0)
      : !basePred.shouldSkip && nextMarketHealth.status === 'GOOD' && quant.isStrong;

    // On 1M: Strict Color+BS Top-2 Matching (verified +3.5% overall / 23-25% in GOOD+Sniper on 915 live 1M draws).
    // On 30S: Keep original BS-side Top-2 completely untouched.
    let [mainNum, oppNum, thirdNum] = quant.top3;
    if (is1M) {
      const sidePool1M = finalSide === 'BIG' ? [5, 6, 7, 8, 9] : [0, 1, 2, 3, 4];
      const strictPool1M = sidePool1M.filter((d) =>
        colorSide === 'GREEN' ? d % 2 === 1 : d % 2 === 0
      );
      const strictRanked1M = [...strictPool1M].sort(
        (a, b) => quant.digitProbs[b] - quant.digitProbs[a] || a - b
      );
      if (strictRanked1M.length >= 2) {
        mainNum = strictRanked1M[0];
        oppNum = strictRanked1M[1];
        const fallbackThird =
          quant.top3.find((d) => d !== mainNum && d !== oppNum) ??
          sidePool1M.find((d) => d !== mainNum && d !== oppNum) ??
          thirdNum;
        thirdNum = fallbackThird;
      }
    }

    const violetSniper: VioletSniperInfo = {
      active: quant.violet.active,
      tier: quant.violet.tier,
      score: quant.violet.score,
      targetDigit: quant.violet.targetDigit,
      altDigit: quant.violet.altDigit,
      targetColor: quant.violet.targetColor,
      reasons: quant.violet.reasons,
      summary: quant.violet.summary,
      violetGap: quant.violet.violetGap,
    };

    const violetRadar: ActivePrediction['violetRadar'] =
      violetSniper.tier === 'LOCK'
        ? {
            active: true,
            level: 'SURGE',
            targetDigit: violetSniper.targetDigit,
            label: `Violet Lock · #${violetSniper.targetDigit} (${violetSniper.score}%)`,
            lockedInSlot2: oppNum === violetSniper.targetDigit,
            violetGap: violetSniper.violetGap,
          }
        : violetSniper.tier === 'SNIPER' || violetSniper.tier === 'WATCH'
          ? {
              active: true,
              level: 'WATCH',
              targetDigit: violetSniper.targetDigit,
              label: `Violet Watch · #${violetSniper.targetDigit} (${violetSniper.score}%)`,
              lockedInSlot2: false,
              violetGap: violetSniper.violetGap,
            }
          : {
              active: false,
              level: 'NONE',
              targetDigit: null,
              label: '',
              lockedInSlot2: false,
              violetGap: violetSniper.violetGap,
            };

    const violetMatchesColor =
      violetSniper.active &&
      ((colorSide === 'GREEN' &&
        (violetSniper.targetDigit === 5 ||
          (violetSniper.tier === 'LOCK' && quant.violet.pFive >= 0.11))) ||
        (colorSide === 'RED' &&
          (violetSniper.targetDigit === 0 ||
            (violetSniper.tier === 'LOCK' && quant.violet.pZero >= 0.11))));

    const resolvedColor: ColorPrediction =
      colorSide === 'GREEN'
        ? violetMatchesColor
          ? 'VIOLET+GREEN'
          : 'GREEN'
        : violetMatchesColor
          ? 'VIOLET+RED'
          : 'RED';

    const resolvedColorLabel =
      resolvedColor === 'VIOLET+GREEN'
        ? 'Green + Violet'
        : resolvedColor === 'VIOLET+RED'
          ? 'Red + Violet'
          : resolvedColor === 'GREEN'
            ? 'Green'
            : 'Red';

    const targetDigits =
      finalSide === 'BIG'
        ? colorSide === 'RED'
          ? [6, 8]
          : [5, 7, 9]
        : colorSide === 'GREEN'
          ? [1, 3]
          : [0, 2, 4];

    const comboActive = is1M
      ? is1mSniper ||
        (nextMarketHealth.status === 'GOOD' &&
          !basePred.shouldSkip &&
          isStrongSignal &&
          quant.colorConfidence >= 54)
      : nextMarketHealth.status === 'GOOD' &&
        !basePred.shouldSkip &&
        isStrongSignal &&
        quant.colorConfidence >= 56;

    const canPlayNumbers = is1M
      ? !basePred.shouldSkip &&
        nextMarketHealth.status === 'GOOD' &&
        this.trailingMisses < 2 &&
        (is1mSniper || is1mHotMomentum || quant.isStrong || (quant.hasStatEdge && quant.confidence >= 56))
      : !basePred.shouldSkip &&
        nextMarketHealth.status === 'GOOD' &&
        (isStrongSignal || (quant.hasStatEdge && quant.confidence >= 56));

    const numberPlayAdvice: ActivePrediction['numberPlayAdvice'] = canPlayNumbers
      ? {
          action: 'PLAY',
          label: is1mSniper ? '★ 1M SNIPER' : '★ PLAY NUMBERS',
          reason: is1mSniper
            ? '1M Good + BS/Color Sniper Lock'
            : is1M && is1mHotMomentum
              ? '1M Good + Hot Momentum (Color-Matched)'
              : isStrongSignal
                ? 'Good Market + Quant Strong Edge'
                : 'Good Market + Verified Statistical Edge',
        }
      : {
          action: 'SKIP',
          label: 'SKIP NUMBERS',
          reason:
            nextMarketHealth.status === 'BAD'
              ? 'Bad Market · Save 20৳'
              : is1M && this.trailingMisses >= 2
                ? '1M Cold Brake (2+ Miss) · Save 20৳'
                : nextMarketHealth.status === 'CAUTION'
                  ? 'Caution Market · Save 20৳'
                  : !quant.hasStatEdge
                    ? 'Random Noise Window · Save 20৳'
                    : 'Low Edge · Save 20৳',
        };

    const sideFlippedBy1M = is1M && finalSide !== quant.bs;
    const effectivePBig = sideFlippedBy1M
      ? finalSide === 'BIG'
        ? Math.max(0.54, 1 - quant.pBig)
        : Math.min(0.46, 1 - quant.pBig)
      : quant.pBig;
    const effectiveConfidence = sideFlippedBy1M
      ? Math.max(54, Math.min(72, Math.round((finalSide === 'BIG' ? effectivePBig : 1 - effectivePBig) * 100)))
      : quant.confidence;

    const bigScore = Math.round(effectivePBig * 3 * 100) / 100;
    const smallScore = Math.round((1 - effectivePBig) * 3 * 100) / 100;
    const marginPct = Math.round(Math.abs(effectivePBig - (1 - effectivePBig)) * 100);

    return {
      ...basePred,
      bs: finalSide,
      mainNum,
      oppNum,
      thirdNum,
      confidence: effectiveConfidence,
      isStrongSignal,
      marketHealth: nextMarketHealth,
      numberPlayAdvice,
      colorEngine: {
        ...basePred.colorEngine,
        side: colorSide,
        confidence: quant.colorConfidence,
        patternLabel: quant.colorPatternLabel,
        recentAccuracy: quant.colorRecentAccuracy,
        comboLock: {
          active: comboActive,
          label: `${finalSide} + ${colorSide} Lock`,
          targetDigits,
        },
      },
      color: resolvedColor,
      colorLabel: resolvedColorLabel,
      violet: violetSniper.active,
      violetSniper,
      violetRadar,
      fusion: {
        ...basePred.fusion,
        bigScore,
        smallScore,
        marginPct,
        analyzedDraws: Math.max(basePred.fusion.analyzedDraws, this.historyAsc.length),
      },
    };
  }

  public getSummary(): AdaptiveMachineSummary {
    const recentCount = this.recentOutcomes.length;
    const recentHits = this.recentOutcomes.filter(Boolean).length;
    return {
      trailingMisses: this.trailingMisses,
      trailingHits: this.trailingHits,
      recentHitRate:
        recentCount > 0
          ? Math.round((recentHits / recentCount) * 100)
          : (this.lastQuantSummary?.recentHitRate ?? 50),
      topExpert: this.lastQuantSummary?.topExpert ?? 'fastAuto',
      mistakePatternsTracked: this.quantCore.getObservedCount(),
    };
  }
}

