import { isBigNum, runSubEngine } from './predictionEngine.ts';
import type {
  ActivePrediction,
  LotteryDrawItem,
  ServerEngine,
  SizeSide,
} from '../types/signal.ts';

type ExpertKey = 's1' | 's2' | 's3' | 'trend' | 'zigzag' | 'pair22';

const EXPERT_KEYS: readonly ExpertKey[] = ['s1', 's2', 's3', 'trend', 'zigzag', 'pair22'];
const MAX_PROCESSED_ISSUES = 400;
const MAX_PENDING_SNAPS = 60;
const MAX_MISTAKE_ENTRIES = 64;

interface PendingSignalSnapshot {
  period: string;
  ctx: string;
  finalSide: SizeSide;
  expertVotes: Record<ExpertKey, SizeSide>;
}

interface MistakeStats {
  wins: number;
  losses: number;
}

export interface AdaptiveMachineSummary {
  trailingMisses: number;
  trailingHits: number;
  recentHitRate: number;
  topExpert: string;
  mistakePatternsTracked: number;
}

function flipSide(side: SizeSide): SizeSide {
  return side === 'BIG' ? 'SMALL' : 'BIG';
}

function getContextKey(numsDesc: number[]): string {
  return numsDesc
    .slice(0, 3)
    .map((n) => (isBigNum(n) ? 'B' : 'S'))
    .join('');
}

function computeExpertVotes(numsDesc: number[]): Record<ExpertKey, SizeSide> {
  const top: SizeSide = isBigNum(numsDesc[0] ?? 5) ? 'BIG' : 'SMALL';
  const prev: SizeSide = isBigNum(numsDesc[1] ?? 5) ? 'BIG' : 'SMALL';
  return {
    s1: runSubEngine('S1', numsDesc),
    s2: runSubEngine('S2', numsDesc),
    s3: runSubEngine('S3', numsDesc),
    trend: top,
    zigzag: flipSide(top),
    pair22: top === prev ? flipSide(top) : top,
  };
}

/**
 * Selects top 3 digits strictly belonging to `targetSide` (BIG: 5-9, SMALL: 0-4)
 * using recent 20-draw frequency, fast-6 momentum, and Color AI / Violet alignment.
 */
function pickAlignedSideNumbers(
  targetSide: SizeSide,
  numsDesc: number[],
  colorSide: 'GREEN' | 'RED',
  violetDigit: 0 | 5,
  violetActive: boolean
): { mainNum: number; oppNum: number; thirdNum: number } {
  const pool = targetSide === 'BIG' ? [5, 6, 7, 8, 9] : [0, 1, 2, 3, 4];
  const last20 = numsDesc.slice(0, 20);
  const last6 = numsDesc.slice(0, 6);
  const topNum = numsDesc[0] ?? -1;
  const wantsGreen = colorSide === 'GREEN';
  const sideViolet: 0 | 5 = targetSide === 'BIG' ? 5 : 0;

  const scored = pool
    .map((n) => {
      let score = 0;
      const freq20 = last20.filter((d) => d === n).length;
      const freq6 = last6.filter((d) => d === n).length;
      score += freq20 * 3.0 + freq6 * 4.5;
      if (n === topNum) score += 2.0;
      if ((n % 2 === 1) === wantsGreen) score += 2.5;
      if (violetActive && n === sideViolet && violetDigit === sideViolet) {
        score += 6.0;
      }
      return { n, score };
    })
    .sort((a, b) => b.score - a.score || a.n - b.n);

  const mainNum = scored[0]?.n ?? pool[0];
  let oppNum = scored[1]?.n ?? pool[1];
  if (violetActive && violetDigit === sideViolet && mainNum !== sideViolet) {
    oppNum = sideViolet;
  }
  const thirdNum =
    scored.find((s) => s.n !== mainNum && s.n !== oppNum)?.n ??
    pool.find((n) => n !== mainNum && n !== oppNum) ??
    pool[2];

  return { mainNum, oppNum, thirdNum };
}

/**
 * Online Self-Learning Adaptive Machine (per timeframe):
 * 1) Live Trend Catcher: Multiplicative Weights Update over S1/S2/S3 + Trend/ZigZag/2-2 Pair
 *    with automatic Cold-Engine Mute on 3+ consecutive misses.
 * 2) Mistake Memory: Remembers per-context (last 3 draws + predicted side) win/loss history
 *    with recency decay so repeated traps are penalized automatically.
 * 3) Live Miss Tracker: Tracks real consecutive misses right from draw #1 so Market Health
 *    flags BAD Market immediately on 3+ misses without cold-start blind spots.
 */
export class AdaptiveSignalMachine {
  private weights: Record<ExpertKey, number> = {
    s1: 1.25,
    s2: 1.35,
    s3: 1.25,
    trend: 0.65,
    zigzag: 0.65,
    pair22: 0.65,
  };

  private expertMissStreak: Record<ExpertKey, number> = {
    s1: 0,
    s2: 0,
    s3: 0,
    trend: 0,
    zigzag: 0,
    pair22: 0,
  };

  private mistakeMemory = new Map<string, MistakeStats>();
  private pendingSnapshots = new Map<string, PendingSignalSnapshot>();
  private settledIssues = new Set<string>();
  private recentOutcomes: boolean[] = [];
  private trailingMisses = 0;
  private trailingHits = 0;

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
    while (this.mistakeMemory.size > MAX_MISTAKE_ENTRIES) {
      const oldest = this.mistakeMemory.keys().next().value;
      if (oldest === undefined) break;
      this.mistakeMemory.delete(oldest);
    }
  }

  /**
   * Grades any newly completed draws against locked pending snapshots (and warms up expert
   * weights on freshly discovered historical draws without ever double-counting an issue).
   */
  public observeCompletedDraws(drawsDesc: LotteryDrawItem[]): void {
    if (drawsDesc.length < 2) return;

    // Walk chronologically (oldest -> newest) so learning order matches live table flow
    const asc = [...drawsDesc].reverse();
    for (let i = 1; i < asc.length; i++) {
      const item = asc[i];
      if (!item?.issueNumber || this.settledIssues.has(item.issueNumber)) continue;

      const actualNum = Number.parseInt(item.number, 10);
      if (Number.isNaN(actualNum) || actualNum < 0 || actualNum > 9) continue;
      const actualBS: SizeSide = isBigNum(actualNum) ? 'BIG' : 'SMALL';

      const pending = this.pendingSnapshots.get(item.issueNumber);
      if (pending) {
        this.applyLearningUpdate(pending.ctx, pending.finalSide, pending.expertVotes, actualBS, true);
        this.pendingSnapshots.delete(item.issueNumber);
      } else if (i >= 4) {
        // Warm-up expert weights & context memory from prior draws (without affecting live miss brake)
        const priorNumsDesc = asc
          .slice(0, i)
          .reverse()
          .map((d) => Number.parseInt(d.number, 10))
          .filter((n) => !Number.isNaN(n));
        if (priorNumsDesc.length >= 4) {
          const votes = computeExpertVotes(priorNumsDesc);
          const ctx = getContextKey(priorNumsDesc);
          const inferredSide = this.scoreConsensus(votes, ctx).side;
          this.applyLearningUpdate(ctx, inferredSide, votes, actualBS, false);
        }
      }

      this.settledIssues.add(item.issueNumber);
    }

    this.pruneBoundedStructures();
  }

  private applyLearningUpdate(
    ctx: string,
    predictedSide: SizeSide,
    expertVotes: Record<ExpertKey, SizeSide>,
    actualBS: SizeSide,
    isLiveEvaluated: boolean
  ): void {
    // 1) Multiplicative Weights Update + mean reversion + cold streak tracking
    for (const key of EXPERT_KEYS) {
      const hit = expertVotes[key] === actualBS;
      const anchor = key === 's2' ? 1.35 : key.startsWith('s') ? 1.25 : 0.65;
      this.weights[key] = this.weights[key] * (hit ? 1.24 : 0.8);
      this.weights[key] = this.weights[key] * 0.9 + anchor * 0.1;
      this.weights[key] = Math.max(0.2, Math.min(3.6, this.weights[key]));
      this.expertMissStreak[key] = hit ? 0 : this.expertMissStreak[key] + 1;
    }

    // 2) Mistake Memory update (exponentially decayed per-context accuracy)
    const memKey = `${ctx}|${predictedSide}`;
    const prev = this.mistakeMemory.get(memKey) ?? { wins: 0, losses: 0 };
    const finalHit = predictedSide === actualBS;
    this.mistakeMemory.set(memKey, {
      wins: prev.wins * 0.88 + (finalHit ? 1 : 0),
      losses: prev.losses * 0.88 + (finalHit ? 0 : 1),
    });

    // 3) Live Trailing Miss / Recovery Tracker (only for real locked live signals)
    if (isLiveEvaluated) {
      this.recentOutcomes.unshift(finalHit);
      if (this.recentOutcomes.length > 5) this.recentOutcomes.pop();
      if (finalHit) {
        this.trailingHits += 1;
        this.trailingMisses = 0;
      } else {
        this.trailingMisses += 1;
        this.trailingHits = 0;
      }
    }
  }

  private scoreConsensus(
    votes: Record<ExpertKey, SizeSide>,
    ctx: string
  ): {
    side: SizeSide;
    margin: number;
    mistakeAvoided: boolean;
    topEngine: ServerEngine;
  } {
    let scoreB = 0;
    let scoreS = 0;

    for (const key of EXPERT_KEYS) {
      // Hard cold-engine dampener when an expert misses 3+ straight rounds
      const coldMultiplier =
        this.expertMissStreak[key] >= 3
          ? 0.35
          : this.expertMissStreak[key] === 2
            ? 0.72
            : 1.0;
      const effWeight = this.weights[key] * coldMultiplier;
      if (votes[key] === 'BIG') scoreB += effWeight;
      else scoreS += effWeight;
    }

    // Apply Mistake Memory penalty when this exact 3-draw pattern has repeated recent losses
    let mistakeAvoided = false;
    const memB = this.mistakeMemory.get(`${ctx}|BIG`);
    const memS = this.mistakeMemory.get(`${ctx}|SMALL`);
    if (memB && memB.losses >= 2.0 && memB.losses > memB.wins + 0.8) {
      scoreB *= 0.72;
      mistakeAvoided = true;
    }
    if (memS && memS.losses >= 2.0 && memS.losses > memS.wins + 0.8) {
      scoreS *= 0.72;
      mistakeAvoided = true;
    }

    const total = Math.max(0.001, scoreB + scoreS);
    const side: SizeSide = scoreB >= scoreS ? 'BIG' : 'SMALL';
    const margin = Math.abs(scoreB - scoreS) / total;

    const coreRanked = (['s1', 's2', 's3'] as const)
      .map((k) => ({
        eng: k.toUpperCase() as ServerEngine,
        w: this.weights[k] * (this.expertMissStreak[k] >= 3 ? 0.35 : 1),
        side: votes[k],
      }))
      .sort((a, b) => b.w - a.w);
    const topEngine = coreRanked.find((e) => e.side === side)?.eng ?? coreRanked[0].eng;

    return { side, margin, mistakeAvoided, topEngine };
  }

  /**
   * Refines the base Auto-Pilot ActivePrediction using live expert weights, Mistake Memory,
   * and server-side live miss tracking, and snapshots the call so it is graded automatically
   * as soon as the next draw settles.
   */
  public refineAutoPilotPrediction(
    basePred: ActivePrediction,
    drawsDesc: LotteryDrawItem[]
  ): ActivePrediction {
    const numsDesc = drawsDesc
      .map((d) => Number.parseInt(d.number, 10))
      .filter((n) => !Number.isNaN(n) && n >= 0 && n <= 9);

    if (numsDesc.length < 4) {
      return basePred;
    }

    const votes = computeExpertVotes(numsDesc);
    const ctx = getContextKey(numsDesc);
    const consensus = this.scoreConsensus(votes, ctx);

    // Override base BIG/SMALL only when adaptive consensus has clear margin (>= 8%) or base side is penalized
    const baseMem = this.mistakeMemory.get(`${ctx}|${basePred.bs}`);
    const baseSidePenalized =
      Boolean(baseMem) && baseMem!.losses >= 2.0 && baseMem!.losses > baseMem!.wins + 0.8;
    const shouldOverrideSide =
      consensus.side !== basePred.bs && (consensus.margin >= 0.08 || baseSidePenalized);

    const finalSide: SizeSide = shouldOverrideSide ? consensus.side : basePred.bs;

    // Snapshot for automatic online learning once this period draws
    this.pendingSnapshots.set(basePred.period, {
      period: basePred.period,
      ctx,
      finalSide,
      expertVotes: votes,
    });
    this.pruneBoundedStructures();

    // Update Market Health with real live server miss tracking (eliminates cold-start blind spots)
    let nextMarketHealth = basePred.marketHealth;
    const recentCount = this.recentOutcomes.length;
    const recentHits = this.recentOutcomes.filter(Boolean).length;
    const severeLiveCold =
      (this.trailingMisses >= 3 || (recentCount >= 5 && recentHits <= 1)) &&
      this.trailingHits < 2;

    if (severeLiveCold && basePred.marketHealth.status !== 'BAD') {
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

    if (!shouldOverrideSide) {
      return nextMarketHealth === basePred.marketHealth
        ? basePred
        : { ...basePred, marketHealth: nextMarketHealth };
    }

    // Re-align the 3 predicted numbers cleanly to the refined BIG/SMALL side
    const alignedNums = pickAlignedSideNumbers(
      finalSide,
      numsDesc,
      basePred.colorEngine.side,
      basePred.violetSniper.targetDigit,
      basePred.violetSniper.active
    );

    const refinedConf = Math.max(
      54,
      Math.min(89, Math.round(56 + consensus.margin * 42))
    );

    return {
      ...basePred,
      bs: finalSide,
      mainNum: alignedNums.mainNum,
      oppNum: alignedNums.oppNum,
      thirdNum: alignedNums.thirdNum,
      engineUsed: consensus.topEngine,
      confidence: refinedConf,
      marketHealth: nextMarketHealth,
    };
  }

  public getSummary(): AdaptiveMachineSummary {
    const recentCount = this.recentOutcomes.length;
    const recentHits = this.recentOutcomes.filter(Boolean).length;
    const bestEntry = EXPERT_KEYS.map((k) => ({ k, w: this.weights[k] })).sort(
      (a, b) => b.w - a.w
    )[0];
    return {
      trailingMisses: this.trailingMisses,
      trailingHits: this.trailingHits,
      recentHitRate: recentCount > 0 ? Math.round((recentHits / recentCount) * 100) : 50,
      topExpert: bestEntry?.k ?? 's2',
      mistakePatternsTracked: this.mistakeMemory.size,
    };
  }
}
