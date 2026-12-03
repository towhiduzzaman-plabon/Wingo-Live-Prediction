import type { ActivePrediction, RecordStatus, Timeframe } from '../types/signal';
import { ENGINE_META, formatBdt } from './predictionEngine';
import { formatBdFullDateTime } from './bdTime';

let cachedFemaleVoice: SpeechSynthesisVoice | null = null;

const PREFERRED_FEMALE_NAMES = [
  'google uk english female',
  'google us english',
  'microsoft aria',
  'microsoft jenny',
  'microsoft zira',
  'microsoft sonia',
  'microsoft libby',
  'microsoft natasha',
  'samantha',
  'victoria',
  'karen',
  'moira',
  'tessa',
  'fiona',
  'ava',
  'allison',
  'susan',
  'serena',
  'kate',
  'veena',
  'female',
];

const MALE_VOICE_KEYWORDS = [
  'male',
  'david',
  'mark',
  'george',
  'daniel',
  'alex',
  'fred',
  'guy',
  'ryan',
  'andrew',
  'christopher',
  'eric',
  'roger',
  'steffan',
  'arthur',
  'oliver',
  'james',
  'thomas',
];

function resolveFemaleVoice(): SpeechSynthesisVoice | null {
  if (!isSpeechSupported()) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return cachedFemaleVoice;

  const englishVoices = voices.filter((v) => v.lang.toLowerCase().startsWith('en'));
  const pool = englishVoices.length > 0 ? englishVoices : voices;

  // 1. Exact priority match on known crisp female voices
  for (const preferred of PREFERRED_FEMALE_NAMES) {
    const found = pool.find((v) => {
      const lower = v.name.toLowerCase();
      if (lower.includes('male') && !lower.includes('female')) return false;
      return lower.includes(preferred);
    });
    if (found) {
      cachedFemaleVoice = found;
      return found;
    }
  }

  // 2. Fallback: first English voice that does NOT match any male voice keyword
  const nonMale = pool.find((v) => {
    const lower = v.name.toLowerCase();
    return !MALE_VOICE_KEYWORDS.some((kw) => lower.includes(kw));
  });
  if (nonMale) {
    cachedFemaleVoice = nonMale;
    return nonMale;
  }

  cachedFemaleVoice = pool[0] ?? null;
  return cachedFemaleVoice;
}

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  try {
    resolveFemaleVoice();
    window.speechSynthesis.addEventListener('voiceschanged', () => {
      cachedFemaleVoice = null;
      resolveFemaleVoice();
    });
  } catch {
    // Ignore listener errors in restricted WebViews
  }
}

export function isSpeechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function cancelVoiceSpeech(): void {
  if (!isSpeechSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore browser speech cancellation errors
  }
}

export function speakText(text: string, options?: { queue?: boolean }): void {
  if (!isSpeechSupported()) return;
  try {
    if (!options?.queue) {
      window.speechSynthesis.cancel();
    }
    const utterance = new SpeechSynthesisUtterance(text);
    const femaleVoice = resolveFemaleVoice();
    if (femaleVoice) {
      utterance.voice = femaleVoice;
      utterance.lang = femaleVoice.lang || 'en-US';
    } else {
      utterance.lang = 'en-US';
    }
    utterance.rate = 1.02;
    utterance.pitch = 1.12;
    utterance.volume = 0.95;
    window.speechSynthesis.speak(utterance);
  } catch {
    // Ignore speech synthesis restrictions
  }
}

export function announceOutcome(
  status: Exclude<RecordStatus, 'WAIT' | 'SKIP'>,
  shortP: string,
  drawNum: number,
  pnlDelta: number
): void {
  if (!isSpeechSupported()) return;
  const periodDigits = shortP.replace('#', '');
  const absPnl = Math.round(Math.abs(pnlDelta));

  if (status === 'WIN_JACK') {
    speakText(
      `Jackpot win! Period ${periodDigits}. Number ${drawNum}. Plus ${absPnl} taka.`
    );
  } else if (status === 'WIN') {
    speakText(`Win! Period ${periodDigits}. Number ${drawNum}. Plus ${absPnl} taka.`);
  } else if (status === 'LOSS_JACK') {
    speakText(`Jackpot number hit. Period ${periodDigits}. Number ${drawNum}.`);
  } else {
    speakText(`Loss. Period ${periodDigits}. Number ${drawNum}.`);
  }
}

export function announceLiveSignal(
  pred: ActivePrediction,
  nextBet: number,
  timeframe: Timeframe,
  options?: { queue?: boolean }
): void {
  if (!isSpeechSupported()) return;

  const shortDigits = pred.shortP.replace('#', '');
  const tfText = timeframe === '30S' ? '30 second' : '1 minute';

  if (pred.shouldSkip) {
    const marketName = pred.marketHealth.status === 'BAD' ? 'Bad market' : 'Caution market';
    speakText(`${marketName}. Period ${shortDigits}. No bet.`, options);
    return;
  }

  const colorText = pred.colorEngine.side === 'GREEN' ? 'Green' : 'Red';
  const strongPrefix = pred.isStrongSignal ? 'Strong signal. ' : '';

  const numberCallout = `Numbers ${pred.mainNum} and ${pred.oppNum}.`;

  const message = `${strongPrefix}${tfText} period ${shortDigits}. ${pred.bs}. Color ${colorText}. ${numberCallout} Bet ${nextBet} taka.`;
  speakText(message, options);
}

export function formatTelegramSignal(
  pred: ActivePrediction,
  timeframe: Timeframe,
  nextBet: number,
  currentStepNumber: number,
  winRate: number
): string {
  const tfLabel = timeframe === '30S' ? 'WinGo 30s' : 'WinGo 1m';
  const bdTimeLabel = formatBdFullDateTime(pred.period);

  if (pred.shouldSkip) {
    const pauseType =
      pred.marketHealth.status === 'BAD' ? 'Bad Market · NO BET' : 'Caution Market · NO BET';
    return [
      `TZ PLABON · ${tfLabel}`,
      `Period: ${pred.shortP}`,
      `BD Time: ${bdTimeLabel}`,
      `Status: ${pauseType} (0৳)`,
      `Market Health: ${pred.marketHealth.label} (${pred.marketHealth.score}%)`,
      `Note: Waiting for Green Good Market signal.`,
    ].join('\n');
  }

  const lines = [
    `TZ PLABON · ${tfLabel}`,
    `Period: ${pred.shortP}`,
    `BD Time: ${bdTimeLabel}`,
    `Signal: ${pred.bs} (${pred.confidence}% · ${ENGINE_META[pred.engineUsed].name})`,
    `Color: ${pred.colorLabel} (${pred.colorEngine.confidence}% · ${pred.colorEngine.patternLabel})`,
    `Jackpot Numbers: #${pred.mainNum} / #${pred.oppNum}${pred.jackpotFocus.active ? ` (★ ${pred.jackpotFocus.label})` : ''}`,
  ];

  if (pred.violetRadar.active) {
    lines.push(`Violet Radar: ${pred.violetRadar.label}`);
  }

  lines.push(`Market: ${pred.marketHealth.label} (${pred.marketHealth.score}%)`);
  lines.push(`Step: S${currentStepNumber} · Bet ${formatBdt(nextBet)}৳`);
  if (winRate > 0) {
    lines.push(`Session Win Rate: ${winRate}%`);
  }

  return lines.join('\n');
}
