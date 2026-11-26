type SoundId =
  | 'click'
  | 'grant'
  | 'win'
  | 'jackpot'
  | 'loss'
  | 'warn'
  | 'strong'
  | 'market_bad'
  | 'market_good'
  | 'jackpot_focus'
  | 'violet_alert';

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctor) {
      audioCtx = new Ctor();
    }
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function triggerTone(
  freq: number,
  type: OscillatorType,
  duration: number,
  volume: number,
  delay = 0
): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(volume, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.015);
}

export function playSound(id: SoundId, isMuted: boolean): void {
  if (isMuted) return;
  try {
    if (id === 'click') {
      triggerTone(1200, 'sine', 0.04, 0.035);
    } else if (id === 'grant') {
      triggerTone(880, 'sine', 0.08, 0.055, 0);
      triggerTone(1320, 'sine', 0.14, 0.06, 0.075);
    } else if (id === 'win') {
      triggerTone(1046, 'triangle', 0.08, 0.055, 0);
      triggerTone(1568, 'sine', 0.14, 0.06, 0.07);
    } else if (id === 'jackpot') {
      triggerTone(880, 'triangle', 0.08, 0.06, 0);
      triggerTone(1174, 'triangle', 0.09, 0.06, 0.07);
      triggerTone(1568, 'sine', 0.11, 0.065, 0.14);
      triggerTone(2093, 'sine', 0.22, 0.07, 0.22);
    } else if (id === 'loss') {
      triggerTone(240, 'sawtooth', 0.11, 0.045, 0);
      triggerTone(175, 'sawtooth', 0.15, 0.045, 0.095);
    } else if (id === 'warn') {
      triggerTone(520, 'triangle', 0.09, 0.045, 0);
      triggerTone(420, 'triangle', 0.12, 0.045, 0.09);
    } else if (id === 'strong') {
      triggerTone(1046, 'sine', 0.09, 0.06, 0);
      triggerTone(1318, 'sine', 0.1, 0.065, 0.085);
      triggerTone(1760, 'triangle', 0.18, 0.065, 0.175);
    } else if (id === 'market_bad') {
      // Distinct 3-beep descending radar alert (delayed 350ms so it never overlaps win/loss tone)
      triggerTone(660, 'triangle', 0.11, 0.085, 0.35);
      triggerTone(520, 'triangle', 0.11, 0.085, 0.5);
      triggerTone(390, 'sawtooth', 0.2, 0.075, 0.65);
    } else if (id === 'market_good') {
      // Distinct 3-note bright ascending all-clear chime (delayed 350ms after draw result)
      triggerTone(784, 'sine', 0.1, 0.08, 0.35);
      triggerTone(1046, 'sine', 0.11, 0.085, 0.48);
      triggerTone(1568, 'triangle', 0.22, 0.085, 0.61);
    } else if (id === 'jackpot_focus') {
      // Crisp 2-note golden sparkle chime (delayed 260ms so it never overlaps win/loss tone)
      triggerTone(1174, 'sine', 0.09, 0.065, 0.26);
      triggerTone(1760, 'triangle', 0.16, 0.07, 0.36);
    } else if (id === 'violet_alert') {
      // Distinct 2-note violet shimmer pulse (delayed 280ms so it never overlaps win/loss tone)
      triggerTone(932, 'triangle', 0.1, 0.065, 0.28);
      triggerTone(1396, 'sine', 0.18, 0.07, 0.4);
    }
  } catch {
    // Ignore audio context restrictions gracefully
  }
}
