import type { ActivePrediction, Timeframe } from '../types/signal';
import { ENGINE_META, formatBdt } from './predictionEngine';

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

export function speakText(text: string): void {
  if (!isSpeechSupported()) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'en-US';
    utterance.rate = 1.04;
    utterance.pitch = 1.0;
    utterance.volume = 0.95;
    window.speechSynthesis.speak(utterance);
  } catch {
    // Ignore speech synthesis restrictions
  }
}

export function announceLiveSignal(
  pred: ActivePrediction,
  nextBet: number,
  timeframe: Timeframe
): void {
  if (!isSpeechSupported()) return;

  const shortDigits = pred.shortP.replace('#', '');
  const tfText = timeframe === '30S' ? '30 second' : '1 minute';

  if (pred.shouldSkip) {
    const marketName = pred.marketHealth.status === 'BAD' ? 'Bad market' : 'Caution market';
    speakText(`${marketName}. Period ${shortDigits}. No bet.`);
    return;
  }

  const colorText = pred.colorEngine.side === 'GREEN' ? 'Green' : 'Red';
  const comboPrefix = pred.colorEngine.comboLock.active
    ? 'Combo lock. '
    : pred.isStrongSignal
      ? 'Strong signal. '
      : '';

  const message = `${comboPrefix}${tfText} period ${shortDigits}. ${pred.bs}. Color ${colorText}. Numbers ${pred.mainNum} and ${pred.oppNum}. Bet ${nextBet} taka.`;
  speakText(message);
}

export function formatTelegramSignal(
  pred: ActivePrediction,
  timeframe: Timeframe,
  nextBet: number,
  currentStepNumber: number,
  winRate: number
): string {
  const tfLabel = timeframe === '30S' ? 'WinGo 30s' : 'WinGo 1m';

  if (pred.shouldSkip) {
    const pauseType =
      pred.marketHealth.status === 'BAD' ? 'Bad Market · NO BET' : 'Caution Market · NO BET';
    return [
      `TZ PLABON · ${tfLabel}`,
      `Period: ${pred.shortP}`,
      `Status: ${pauseType} (0৳)`,
      `Market Health: ${pred.marketHealth.label} (${pred.marketHealth.score}%)`,
      `Note: Waiting for Green Good Market signal.`,
    ].join('\n');
  }

  const lines = [
    `TZ PLABON · ${tfLabel}`,
    `Period: ${pred.shortP}`,
    `Signal: ${pred.bs} (${pred.confidence}% · ${ENGINE_META[pred.engineUsed].name})`,
    `Color: ${pred.colorEngine.side} (${pred.colorEngine.confidence}% · ${pred.colorEngine.patternLabel})`,
    `Jackpot Numbers: #${pred.mainNum} / #${pred.oppNum}`,
  ];

  if (pred.colorEngine.comboLock.active) {
    const digits = pred.colorEngine.comboLock.targetDigits.map((d) => `#${d}`).join(' ');
    lines.push(`Combo Lock: ${pred.colorEngine.comboLock.label} (${digits})`);
  }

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
