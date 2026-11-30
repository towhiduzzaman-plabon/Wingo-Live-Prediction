import type { SizeSide } from '../types/signal.ts';

export type QuantExpertKey = 'autocorr' | 'runlen' | 'vmm1' | 'vmm2' | 'vmm3' | 'neutral';

export const QUANT_EXPERT_KEYS: readonly QuantExpertKey[] = [
  'autocorr',
  'runlen',
  'vmm1',
  'vmm2',
  'vmm3',
  'neutral',
];

export interface QuantVioletResult {
  pViolet: number;
  pZero: number;
  pFive: number;
  targetDigit: 0 | 5;
  altDigit: 0 | 5;
  targetColor: 'VIOLET+RED' | 'VIOLET+GREEN';
  violetGap: number;
  active: boolean;
  tier: 'NONE' | 'WATCH' | 'SNIPER' | 'LOCK';
  score: number;
  reasons: string[];
  summary: string;
}

export interface QuantModelOutput {
  bs: SizeSide;
  pBig: number;
  sideProb: number;
  confidence: number;
  rawPBig: number;
  hasStatEdge: boolean;
  isStrong: boolean;
  brierSkill: number;
  recentHitRate: number;
  sampleCount: number;
  topExpert: QuantExpertKey;
  expertWeights: Record<QuantExpertKey, number>;
  digitProbs: number[];
  top3: [number, number, number];
  sameSideTop3: [number, number, number];
  colorSide: 'GREEN' | 'RED';
  pGreen: number;
  colorConfidence: number;
  colorPatternLabel: string;
  violet: QuantVioletResult;
}

const SHARE_GAMMA = 0.04;
const LR_ETA = 2.2;

function clampProb(p: number): number {
  return Math.max(0.05, Math.min(0.95, p));
}

function logit(p: number): number {
  const c = clampProb(p);
  return Math.log(c / (1 - c));
}

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

function sideChar(n: number): 'B' | 'S' {
  return n >= 5 ? 'B' : 'S';
}

function baseColor(n: number): 'GREEN' | 'RED' {
  return n % 2 === 1 ? 'GREEN' : 'RED';
}

/**
 * Quant V2.1 Online Mathematical Engine:
 * - Pooled Lag-1 Autocorrelation + Side-Invariant Run-Length (1, 2, 3+) +
 *   Context-Local Decayed Bayesian VMM (k=1..3) + Neutral 0.50 Anchor
 * - Herbster-Warmuth Fixed-Share Log-Odds Ensemble (proper log-loss weighting)
 * - Rolling Out-of-Sample Brier/Z-Score Statistical Evidence Gate (suppresses RNG noise)
 * - Unified 10-Digit Dirichlet-Multinomial Posterior (alpha=4.5) + Lag-1 digit lift
 * - True 60/40 Size <-> Color Parity Coupling + Color VMM (k=1..2)
 * - Precision-Gated Beta-Binomial Violet Hazard (0 & 5)
 */
export class QuantV21Core {
  private stayCount = 0;
  private flipCount = 0;
  private runCtx = new Map<number, { stay: number; flip: number }>();
  private bsCtx = new Map<string, { b: number; s: number }>();
  private colCtx = new Map<string, { g: number; r: number }>();
  private digitCounts: number[] = Array(10).fill(0);
  private digitTrans: number[][] = Array.from({ length: 10 }, () => Array(10).fill(0));
  private violetGapStats = new Map<number, { hit: number; miss: number }>();

  private weights: number[] = [1 / 6, 1 / 6, 1 / 6, 1 / 6, 1 / 6, 1 / 6];
  private recentP: number[] = [];
  private recentY: number[] = [];
  private recentHit: boolean[] = [];

  private lastPredProbs: number[] | null = null;
  private lastFinalP = 0.5;
  private observedDraws = 0;

  private computeExpertProbs(historyAsc: number[]): number[] {
    const len = historyAsc.length;
    if (len === 0) return [0.5, 0.5, 0.5, 0.5, 0.5, 0.5];

    const bs = historyAsc.map(sideChar);
    const last = bs[len - 1];

    // [0] Pooled Lag-1 Autocorrelation (100% sample efficiency for Streaky & Choppy)
    const pStayAuto = (this.stayCount + 2.5) / (this.stayCount + this.flipCount + 5.0);
    const pAuto = last === 'B' ? pStayAuto : 1 - pStayAuto;

    // [1] Run-Length Continuation (buckets 1, 2, 3+ — captures 2-2 pair rhythm & streak fatigue)
    let rl = 1;
    for (let i = len - 2; i >= 0 && bs[i] === last && rl < 3; i--) rl++;
    const rSt = this.runCtx.get(rl) ?? { stay: 0, flip: 0 };
    const pStayRun = (rSt.stay + 2.5) / (rSt.stay + rSt.flip + 5.0);
    const pRun = last === 'B' ? pStayRun : 1 - pStayRun;

    // [2..4] Bayesian Variable-Order Markov (k=1..3) with context-local decay
    const vmmProbs: number[] = [];
    for (let k = 1; k <= 3; k++) {
      if (len < k) {
        vmmProbs.push(0.5);
      } else {
        const key = `${k}:${bs.slice(len - k).join('')}`;
        const st = this.bsCtx.get(key) ?? { b: 0, s: 0 };
        const prior = 2.5 + (k - 1) * 1.0;
        vmmProbs.push((st.b + prior) / (st.b + st.s + 2 * prior));
      }
    }

    // [5] Neutral 0.50 Anchor (wins weight automatically during pure RNG windows)
    return [pAuto, pRun, vmmProbs[0], vmmProbs[1], vmmProbs[2], 0.5];
  }

  public predict(historyAsc: number[]): QuantModelOutput {
    const probs = this.computeExpertProbs(historyAsc);
    this.lastPredProbs = probs;

    // Herbster-Warmuth Fixed-Share Log-Odds Combination
    let combinedLogOdds = 0;
    for (let i = 0; i < probs.length; i++) {
      combinedLogOdds += this.weights[i] * logit(probs[i]);
    }
    const rawPBig = sigmoid(combinedLogOdds);

    // Rolling Out-of-Sample Statistical Evidence Gate + Cold-Start Honesty Guard
    const sampleCount = Math.max(this.observedDraws, historyAsc.length);
    let skillFactor = sampleCount < 18 ? 0.62 : 0.85;
    let hasStatEdge = false;
    let brierSkill = 0;
    let recentHitRate = 50;

    if (this.recentP.length >= 16) {
      const n = this.recentP.length;
      let brierSum = 0;
      let hits = 0;
      for (let i = 0; i < n; i++) {
        const diff = this.recentP[i] - this.recentY[i];
        brierSum += diff * diff;
        if (this.recentHit[i]) hits++;
      }
      const brierModel = brierSum / n;
      brierSkill = (0.25 - brierModel) / 0.25;
      recentHitRate = Math.round((hits / n) * 100);
      const zHit = (hits - n * 0.5) / Math.sqrt(n * 0.25);

      if (n >= 22 && (brierSkill > 0.015 || zHit > 1.35)) {
        skillFactor = 1.0;
        hasStatEdge = true;
      } else if (brierSkill < -0.008) {
        skillFactor = 0.4;
      } else {
        skillFactor = 0.72;
      }
    }

    const pBig = 0.5 + (rawPBig - 0.5) * skillFactor;
    this.lastFinalP = pBig;

    const bs: SizeSide = pBig >= 0.5 ? 'BIG' : 'SMALL';
    const sideProb = bs === 'BIG' ? pBig : 1 - pBig;
    // Honest calibrated confidence (never claims 96% on thin or random data)
    const confidence = Math.max(50, Math.min(86, Math.round(sideProb * 100)));
    const isStrong = sampleCount >= 20 && hasStatEdge && sideProb >= 0.565;

    // Unified 10-Digit Dirichlet-Multinomial Posterior (alpha=4.5 prevents noise overrides)
    const lastDig = historyAsc.length > 0 ? historyAsc[historyAsc.length - 1] : -1;
    const alphaDig = 4.5;
    const digitWeights = new Array<number>(10);
    for (let d = 0; d < 10; d++) {
      const baseW = this.digitCounts[d] + alphaDig;
      const transW = lastDig >= 0 ? this.digitTrans[lastDig][d] * 0.2 : 0;
      digitWeights[d] = baseW + transW;
    }

    const bigSum =
      digitWeights[5] + digitWeights[6] + digitWeights[7] + digitWeights[8] + digitWeights[9];
    const smallSum =
      digitWeights[0] + digitWeights[1] + digitWeights[2] + digitWeights[3] + digitWeights[4];

    const digitProbs = digitWeights.map((w, d) =>
      d >= 5 ? pBig * (w / bigSum) : (1 - pBig) * (w / smallSum)
    );

    const sidePool = bs === 'BIG' ? [5, 6, 7, 8, 9] : [0, 1, 2, 3, 4];
    const sideRanked = [...sidePool].sort((a, b) => digitProbs[b] - digitProbs[a] || a - b);
    const sameSideTop3: [number, number, number] = [
      sideRanked[0],
      sideRanked[1],
      sideRanked[2],
    ];

    const remainingRanked = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
      .filter((d) => d !== sideRanked[0] && d !== sideRanked[1])
      .sort((a, b) => digitProbs[b] - digitProbs[a] || a - b);
    const top3: [number, number, number] = [
      sideRanked[0],
      sideRanked[1],
      remainingRanked[0],
    ];

    // True 60/40 Size <-> Color Parity Geometry + Color VMM (k=1..2)
    const pGreenFromDigits =
      digitProbs[1] + digitProbs[3] + digitProbs[5] + digitProbs[7] + digitProbs[9];

    let pGreenColVmm = 0.5;
    if (historyAsc.length >= 2) {
      const c1 = baseColor(historyAsc[historyAsc.length - 1])[0];
      const c2 = baseColor(historyAsc[historyAsc.length - 2])[0] + c1;
      const s1 = this.colCtx.get(`1:${c1}`) ?? { g: 0, r: 0 };
      const s2 = this.colCtx.get(`2:${c2}`) ?? { g: 0, r: 0 };
      const p1 = (s1.g + 3.0) / (s1.g + s1.r + 6.0);
      const p2 = (s2.g + 4.0) / (s2.g + s2.r + 8.0);
      pGreenColVmm = 0.55 * p1 + 0.45 * p2;
    }

    const pGreen = sigmoid(0.78 * logit(pGreenFromDigits) + 0.22 * logit(pGreenColVmm));
    const colorSide: 'GREEN' | 'RED' = pGreen >= 0.5 ? 'GREEN' : 'RED';
    const colorProb = colorSide === 'GREEN' ? pGreen : 1 - pGreen;
    const colorConfidence = Math.max(50, Math.min(84, Math.round(colorProb * 100)));

    // Precision-Gated Beta-Binomial Violet Posterior (0 & 5)
    let violetGap = 0;
    for (let i = historyAsc.length - 1; i >= 0; i--) {
      if (historyAsc[i] === 0 || historyAsc[i] === 5) break;
      violetGap++;
    }
    const gapBucket = Math.min(violetGap, 8);
    const vSt = this.violetGapStats.get(gapBucket) ?? { hit: 0, miss: 0 };
    const pVioletGap = (vSt.hit + 2.5) / (vSt.hit + vSt.miss + 12.5);
    const pZero = digitProbs[0];
    const pFive = digitProbs[5];
    const pVioletDigit = pZero + pFive;
    const pViolet = 0.5 * pVioletGap + 0.5 * pVioletDigit;

    const targetDigit: 0 | 5 = pZero >= pFive ? 0 : 5;
    const altDigit: 0 | 5 = targetDigit === 0 ? 5 : 0;
    const targetColor: 'VIOLET+RED' | 'VIOLET+GREEN' =
      targetDigit === 0 ? 'VIOLET+RED' : 'VIOLET+GREEN';

    const violetTier: QuantVioletResult['tier'] =
      sampleCount >= 18 && pViolet >= 0.305
        ? 'LOCK'
        : sampleCount >= 18 && pViolet >= 0.268
          ? 'SNIPER'
          : pViolet >= 0.235
            ? 'WATCH'
            : 'NONE';

    const violetReasons: string[] = [];
    if (pVioletDigit >= 0.22) {
      violetReasons.push(`Digit Posterior ${Math.round(pVioletDigit * 100)}%`);
    }
    if (pVioletGap >= 0.23) {
      violetReasons.push(`Gap-${violetGap} Hazard ${Math.round(pVioletGap * 100)}%`);
    }
    if (violetReasons.length === 0) {
      violetReasons.push(`Baseline Gap ${violetGap}`);
    }

    const violetScore = Math.max(15, Math.min(92, Math.round(pViolet * 100)));

    // Expert telemetry
    const expertWeights: Record<QuantExpertKey, number> = {
      autocorr: Math.round(this.weights[0] * 1000) / 1000,
      runlen: Math.round(this.weights[1] * 1000) / 1000,
      vmm1: Math.round(this.weights[2] * 1000) / 1000,
      vmm2: Math.round(this.weights[3] * 1000) / 1000,
      vmm3: Math.round(this.weights[4] * 1000) / 1000,
      neutral: Math.round(this.weights[5] * 1000) / 1000,
    };

    let bestIdx = 0;
    for (let i = 1; i < this.weights.length; i++) {
      if (this.weights[i] > this.weights[bestIdx]) bestIdx = i;
    }
    const topExpert = QUANT_EXPERT_KEYS[bestIdx];

    const colorPatternLabel =
      Math.abs(pGreenFromDigits - 0.5) >= Math.abs(pGreenColVmm - 0.5)
        ? `60/40 Parity Bayes (${bs})`
        : 'Color Markov Flow';

    return {
      bs,
      pBig,
      sideProb,
      confidence,
      rawPBig,
      hasStatEdge,
      isStrong,
      brierSkill,
      recentHitRate,
      sampleCount,
      topExpert,
      expertWeights,
      digitProbs,
      top3,
      sameSideTop3,
      colorSide,
      pGreen,
      colorConfidence,
      colorPatternLabel,
      violet: {
        pViolet,
        pZero,
        pFive,
        targetDigit,
        altDigit,
        targetColor,
        violetGap,
        active: violetTier === 'SNIPER' || violetTier === 'LOCK',
        tier: violetTier,
        score: violetScore,
        reasons: violetReasons,
        summary: violetReasons.slice(0, 2).join(' · '),
      },
    };
  }

  public update(historyBeforeAsc: number[], actualNum: number): void {
    const actualIsBig = actualNum >= 5;
    const y = actualIsBig ? 1 : 0;
    const len = historyBeforeAsc.length;
    this.observedDraws++;

    // 1) Fixed-Share online log-loss update
    if (this.lastPredProbs) {
      const unnorm = this.weights.map((w, i) => {
        const p = clampProb(this.lastPredProbs![i]);
        const pTrue = actualIsBig ? p : 1 - p;
        const loss = -Math.log(pTrue);
        return w * Math.exp(-LR_ETA * loss);
      });
      const sumW = unnorm.reduce((a, b) => a + b, 0) || 1;
      const norm = unnorm.map((w) => w / sumW);
      const K = norm.length;
      this.weights = norm.map((w) => (1 - SHARE_GAMMA) * w + SHARE_GAMMA / K);

      this.recentP.push(this.lastFinalP);
      this.recentY.push(y);
      this.recentHit.push((this.lastFinalP >= 0.5) === actualIsBig);
      if (this.recentP.length > 40) {
        this.recentP.shift();
        this.recentY.shift();
        this.recentHit.shift();
      }
    }

    const bs = historyBeforeAsc.map(sideChar);

    if (len >= 1) {
      const last = bs[len - 1];
      const stayed = (actualIsBig ? 'B' : 'S') === last;

      // Pooled Lag-1 update (decay 0.96 -> fast regime adaptation)
      this.stayCount = this.stayCount * 0.96 + (stayed ? 1 : 0);
      this.flipCount = this.flipCount * 0.96 + (stayed ? 0 : 1);

      // Run-length update (context-local decay 0.93)
      let rl = 1;
      for (let i = len - 2; i >= 0 && bs[i] === last && rl < 3; i--) rl++;
      const st = this.runCtx.get(rl) ?? { stay: 0, flip: 0 };
      st.stay = st.stay * 0.93 + (stayed ? 1 : 0);
      st.flip = st.flip * 0.93 + (stayed ? 0 : 1);
      this.runCtx.set(rl, st);
    }

    // VMM k=1..3 with context-local decay
    for (let k = 1; k <= 3; k++) {
      if (len >= k) {
        const key = `${k}:${bs.slice(len - k).join('')}`;
        const st = this.bsCtx.get(key) ?? { b: 0, s: 0 };
        const decay = k === 1 ? 0.94 : k === 2 ? 0.92 : 0.9;
        st.b = st.b * decay + (actualIsBig ? 1 : 0);
        st.s = st.s * decay + (actualIsBig ? 0 : 1);
        this.bsCtx.set(key, st);
      }
    }

    // Color VMM k=1..2 (context-local decay)
    const actualCol = baseColor(actualNum);
    if (len >= 1) {
      const c1 = baseColor(historyBeforeAsc[len - 1])[0];
      const s1 = this.colCtx.get(`1:${c1}`) ?? { g: 0, r: 0 };
      s1.g = s1.g * 0.95 + (actualCol === 'GREEN' ? 1 : 0);
      s1.r = s1.r * 0.95 + (actualCol === 'RED' ? 1 : 0);
      this.colCtx.set(`1:${c1}`, s1);
    }
    if (len >= 2) {
      const c2 =
        baseColor(historyBeforeAsc[len - 2])[0] +
        baseColor(historyBeforeAsc[len - 1])[0];
      const s2 = this.colCtx.get(`2:${c2}`) ?? { g: 0, r: 0 };
      s2.g = s2.g * 0.93 + (actualCol === 'GREEN' ? 1 : 0);
      s2.r = s2.r * 0.93 + (actualCol === 'RED' ? 1 : 0);
      this.colCtx.set(`2:${c2}`, s2);
    }

    // 10-Digit Dirichlet-Multinomial & Lag-1 transition update
    for (let d = 0; d < 10; d++) {
      this.digitCounts[d] *= 0.985;
      for (let d2 = 0; d2 < 10; d2++) {
        this.digitTrans[d][d2] *= 0.985;
      }
    }
    this.digitCounts[actualNum] += 1;
    if (len >= 1) {
      this.digitTrans[historyBeforeAsc[len - 1]][actualNum] += 1;
    }

    // Violet gap hazard update
    let gap = 0;
    for (let i = len - 1; i >= 0; i--) {
      if (historyBeforeAsc[i] === 0 || historyBeforeAsc[i] === 5) break;
      gap++;
    }
    const bucket = Math.min(gap, 8);
    const vSt = this.violetGapStats.get(bucket) ?? { hit: 0, miss: 0 };
    vSt.hit = vSt.hit * 0.97 + (actualNum === 0 || actualNum === 5 ? 1 : 0);
    vSt.miss = vSt.miss * 0.97 + (actualNum === 0 || actualNum === 5 ? 0 : 1);
    this.violetGapStats.set(bucket, vSt);
  }

  public getObservedCount(): number {
    return this.observedDraws;
  }
}

/**
 * Pure, 100% deterministic walk-forward evaluation of QuantV21Core over `numsDesc`
 * (newest-first array). Guarantees identical outputs across all devices/servers.
 */
export function evaluateQuantV21(numsDesc: number[]): QuantModelOutput {
  const asc = [...numsDesc].reverse();
  const core = new QuantV21Core();
  for (let i = 1; i < asc.length; i++) {
    const prior = asc.slice(0, i);
    core.predict(prior);
    core.update(prior, asc[i]);
  }
  return core.predict(asc);
}
