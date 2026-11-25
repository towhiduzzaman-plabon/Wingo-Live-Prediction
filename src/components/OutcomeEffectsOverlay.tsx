import { useEffect, useRef } from 'react';
import { Flame, ShieldAlert, Sparkles, Trophy, Zap } from 'lucide-react';
import type { RecordStatus } from '../types/signal';
import { formatBdt } from '../lib/predictionEngine';

export interface OutcomeEffectEvent {
  id: number;
  type: Exclude<RecordStatus, 'WAIT' | 'SKIP'>;
  period: string;
  drawNum?: number;
  pnlDelta?: number;
  nextBet?: number;
}

interface OutcomeEffectsOverlayProps {
  event: OutcomeEffectEvent | null;
  onComplete: () => void;
}

interface Rocket {
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  targetY: number;
  color: string;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  alpha: number;
  decay: number;
  size: number;
  color: string;
  gravity: number;
  shape: 'circle' | 'ribbon' | 'shard' | 'star';
  rotation: number;
  spin: number;
}

interface TrophyCupParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rotation: number;
  spin: number;
  alpha: number;
  gravity: number;
}

interface ShockRing {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  alpha: number;
  color: string;
  lineWidth: number;
}

interface LightningBolt {
  segments: { x1: number; y1: number; x2: number; y2: number; width: number }[];
  alpha: number;
  color: string;
  glow: string;
}

const EFFECT_DURATION_MS = 4000;

function swapRemove<T>(arr: T[], index: number): void {
  const last = arr.length - 1;
  if (index !== last) {
    arr[index] = arr[last];
  }
  arr.pop();
}

function buildLightningSegments(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  displace: number,
  depth: number,
  width: number,
  out: { x1: number; y1: number; x2: number; y2: number; width: number }[]
): void {
  if (depth <= 0) {
    out.push({ x1: startX, y1: startY, x2: endX, y2: endY, width });
    return;
  }
  const midX = (startX + endX) / 2 + (Math.random() - 0.5) * displace;
  const midY = (startY + endY) / 2 + (Math.random() - 0.5) * displace * 0.4;
  buildLightningSegments(startX, startY, midX, midY, displace * 0.55, depth - 1, width, out);
  buildLightningSegments(midX, midY, endX, endY, displace * 0.55, depth - 1, width, out);

  if (depth === 3 && Math.random() > 0.35) {
    const branchEndX = midX + (Math.random() - 0.5) * displace * 1.4;
    const branchEndY = midY + Math.abs(endY - startY) * 0.34;
    buildLightningSegments(
      midX,
      midY,
      branchEndX,
      branchEndY,
      displace * 0.42,
      2,
      Math.max(1, width * 0.55),
      out
    );
  }
}

/**
 * Pre-renders the golden trophy cup ONCE onto a small offscreen canvas sprite.
 * Blitting with drawImage is 100x faster than re-stroking gradients + shadowBlur every frame.
 */
let cachedTrophySprite: HTMLCanvasElement | null = null;

function getTrophyCupSprite(): HTMLCanvasElement | null {
  if (cachedTrophySprite) return cachedTrophySprite;
  if (typeof document === 'undefined') return null;

  const sprite = document.createElement('canvas');
  sprite.width = 64;
  sprite.height = 64;
  const sctx = sprite.getContext('2d');
  if (!sctx) return null;

  sctx.save();
  sctx.translate(32, 32);

  // Soft warm halo baked directly into the sprite (zero runtime shadowBlur!)
  const halo = sctx.createRadialGradient(0, -1, 4, 0, -1, 27);
  halo.addColorStop(0, 'rgba(251, 191, 36, 0.45)');
  halo.addColorStop(1, 'rgba(251, 191, 36, 0)');
  sctx.fillStyle = halo;
  sctx.beginPath();
  sctx.arc(0, -1, 27, 0, Math.PI * 2);
  sctx.fill();

  sctx.scale(1.6, 1.6);

  // Left & Right Cup Handles
  sctx.strokeStyle = '#fde047';
  sctx.lineWidth = 2.1;
  sctx.beginPath();
  sctx.arc(-8, -3, 4.1, Math.PI * 0.55, Math.PI * 1.45);
  sctx.stroke();
  sctx.beginPath();
  sctx.arc(8, -3, 4.1, -Math.PI * 0.45, Math.PI * 0.45);
  sctx.stroke();

  // Main Chalice Body
  const cupGrad = sctx.createLinearGradient(-9, -10, 9, 6);
  cupGrad.addColorStop(0, '#fef08a');
  cupGrad.addColorStop(0.5, '#f59e0b');
  cupGrad.addColorStop(1, '#b45309');
  sctx.fillStyle = cupGrad;
  sctx.beginPath();
  sctx.moveTo(-8.5, -10);
  sctx.lineTo(8.5, -10);
  sctx.quadraticCurveTo(8, 2.5, 0, 4.5);
  sctx.quadraticCurveTo(-8, 2.5, -8.5, -10);
  sctx.closePath();
  sctx.fill();

  // Rim Highlight
  sctx.fillStyle = '#fef9c3';
  sctx.fillRect(-9, -11, 18, 2.2);

  // Stem & Base Pedestal
  sctx.fillStyle = '#fbbf24';
  sctx.fillRect(-2, 4, 4, 5.5);
  sctx.fillStyle = '#d97706';
  sctx.fillRect(-7, 9, 14, 3.2);

  // Specular Sparkle
  sctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  sctx.beginPath();
  sctx.arc(-2.5, -5.5, 1.7, 0, Math.PI * 2);
  sctx.fill();

  sctx.restore();
  cachedTrophySprite = sprite;
  return sprite;
}

export function OutcomeEffectsOverlay({ event, onComplete }: OutcomeEffectsOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const eventId = event?.id ?? null;
  const eventType = event?.type ?? null;

  // Strictly keyed on eventId so parent 1s countdown re-renders NEVER reset the 4s timer!
  useEffect(() => {
    if (eventId === null || eventType === null) return;

    const dismissTimer = window.setTimeout(() => {
      onCompleteRef.current();
    }, EFFECT_DURATION_MS);

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      return () => {
        window.clearTimeout(dismissTimer);
      };
    }

    const canvas = canvasRef.current;
    if (!canvas) {
      return () => {
        window.clearTimeout(dismissTimer);
      };
    }

    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) {
      return () => {
        window.clearTimeout(dismissTimer);
      };
    }

    const isJackpot = eventType === 'WIN_JACK';
    const isWin = eventType === 'WIN';
    const isLossJack = eventType === 'LOSS_JACK';

    let width = window.innerWidth;
    let height = window.innerHeight;
    const isMobile = width < 768;
    // Keep DPR at 1 on mobile (4x fewer pixels vs 2x DPR) and capped at 1.5 on desktop for zero frame drops
    const dpr = isMobile ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
    const maxSparks = isMobile ? 140 : 240;
    const maxCups = isMobile ? 22 : 34;

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const trophySprite = isJackpot ? getTrophyCupSprite() : null;

    const rockets: Rocket[] = [];
    const sparks: Spark[] = [];
    const cups: TrophyCupParticle[] = [];
    const rings: ShockRing[] = [];
    const bolts: LightningBolt[] = [];

    const winPalette = ['#10b981', '#22c55e', '#34d399', '#86efac', '#fde047', '#ffffff'];
    const jackpotPalette = ['#fbbf24', '#fde047', '#fef08a', '#22d3ee', '#f59e0b', '#ffffff'];
    const lossPalette = ['#ef4444', '#f43f5e', '#dc2626', '#fb7185'];

    const pushSpark = (spark: Spark) => {
      if (sparks.length >= maxSparks) return;
      sparks.push(spark);
    };

    const pushCup = (cup: TrophyCupParticle) => {
      if (cups.length >= maxCups) return;
      cups.push(cup);
    };

    // =========================================================================
    // EFFECT 1 — WIN: Smooth Fireworks + Green Light Glow
    // =========================================================================
    const spawnWinRocket = () => {
      const startX = width * (0.1 + Math.random() * 0.8);
      const targetY = height * (0.14 + Math.random() * 0.38);
      rockets.push({
        x: startX,
        y: height + 8,
        prevX: startX,
        prevY: height + 16,
        vx: (Math.random() - 0.5) * 2.4,
        vy: -(12.5 + Math.random() * 4.5),
        targetY,
        color: winPalette[Math.floor(Math.random() * winPalette.length)],
      });
    };

    const explodeWinFirework = (rx: number, ry: number) => {
      const outerCount = isMobile ? 22 : 34;
      for (let i = 0; i < outerCount; i++) {
        const angle = (Math.PI * 2 * i) / outerCount + (Math.random() - 0.5) * 0.2;
        const speed = 2.6 + Math.random() * 6.2;
        pushSpark({
          x: rx,
          y: ry,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          alpha: 1,
          decay: 0.015 + Math.random() * 0.012,
          size: 2.2 + Math.random() * 2.4,
          color: winPalette[Math.floor(Math.random() * winPalette.length)],
          gravity: 0.075,
          shape: i % 5 === 0 ? 'ribbon' : i % 7 === 0 ? 'star' : 'circle',
          rotation: Math.random() * Math.PI * 2,
          spin: (Math.random() - 0.5) * 0.2,
        });
      }
      const innerCount = isMobile ? 8 : 12;
      for (let i = 0; i < innerCount; i++) {
        const angle = (Math.PI * 2 * i) / innerCount;
        const speed = 1.4 + Math.random() * 2.4;
        pushSpark({
          x: rx,
          y: ry,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          alpha: 1,
          decay: 0.02,
          size: 2.3,
          color: '#86efac',
          gravity: 0.04,
          shape: 'circle',
          rotation: 0,
          spin: 0,
        });
      }
      rings.push({
        x: rx,
        y: ry,
        radius: 10,
        maxRadius: isMobile ? 95 : 125,
        alpha: 0.8,
        color: '#22c55e',
        lineWidth: 2.2,
      });
    };

    // =========================================================================
    // EFFECT 2 — JACKPOT: Pre-rendered Golden Trophy Cups + Lightning + Supernova
    // =========================================================================
    const spawnTrophyCupWave = (count: number, fromBottom: boolean) => {
      for (let i = 0; i < count; i++) {
        if (fromBottom) {
          pushCup({
            x: width * (0.1 + Math.random() * 0.8),
            y: height + 18 + Math.random() * 35,
            vx: (Math.random() - 0.5) * 4.8,
            vy: -(11.5 + Math.random() * 6),
            size: isMobile ? 28 + Math.random() * 14 : 32 + Math.random() * 18,
            rotation: (Math.random() - 0.5) * 0.55,
            spin: (Math.random() - 0.5) * 0.065,
            alpha: 1,
            gravity: 0.19,
          });
        } else {
          pushCup({
            x: width * (0.06 + Math.random() * 0.88),
            y: -28 - Math.random() * 120,
            vx: (Math.random() - 0.5) * 2,
            vy: 3.2 + Math.random() * 3.6,
            size: isMobile ? 26 + Math.random() * 14 : 30 + Math.random() * 16,
            rotation: (Math.random() - 0.5) * 0.45,
            spin: (Math.random() - 0.5) * 0.05,
            alpha: 1,
            gravity: 0.055,
          });
        }
      }
    };

    const spawnJackpotLightning = () => {
      const startX = width * (0.14 + Math.random() * 0.72);
      const endX = startX + (Math.random() - 0.5) * (width * 0.24);
      const endY = height * (0.42 + Math.random() * 0.34);
      const segments: { x1: number; y1: number; x2: number; y2: number; width: number }[] = [];
      buildLightningSegments(startX, 0, endX, endY, 90, isMobile ? 3 : 4, 2.8, segments);
      bolts.push({
        segments,
        alpha: 1,
        color: '#fef08a',
        glow: '#f59e0b',
      });
      rings.push({
        x: endX,
        y: endY,
        radius: 12,
        maxRadius: isMobile ? 115 : 155,
        alpha: 0.85,
        color: '#fbbf24',
        lineWidth: 2.6,
      });
    };

    const spawnJackpotRocket = () => {
      const startX = width * (0.15 + Math.random() * 0.7);
      const targetY = height * (0.16 + Math.random() * 0.3);
      rockets.push({
        x: startX,
        y: height + 8,
        prevX: startX,
        prevY: height + 16,
        vx: (Math.random() - 0.5) * 2.2,
        vy: -(13 + Math.random() * 4.2),
        targetY,
        color: '#fde047',
      });
    };

    const explodeJackpotSupernova = (rx: number, ry: number) => {
      rings.push({
        x: rx,
        y: ry,
        radius: 12,
        maxRadius: isMobile ? 115 : 145,
        alpha: 0.85,
        color: '#fbbf24',
        lineWidth: 2.4,
      });
      const sparkCount = isMobile ? 24 : 36;
      for (let i = 0; i < sparkCount; i++) {
        const angle = (Math.PI * 2 * i) / sparkCount + (Math.random() - 0.5) * 0.16;
        const speed = 2.5 + Math.random() * 7;
        pushSpark({
          x: rx,
          y: ry,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          alpha: 1,
          decay: 0.015 + Math.random() * 0.011,
          size: 2.2 + Math.random() * 2.5,
          color: jackpotPalette[Math.floor(Math.random() * jackpotPalette.length)],
          gravity: 0.08,
          shape: i % 4 === 0 ? 'star' : 'circle',
          rotation: Math.random() * Math.PI * 2,
          spin: (Math.random() - 0.5) * 0.16,
        });
      }
      const miniCups = isMobile ? 2 : 3;
      for (let c = 0; c < miniCups; c++) {
        pushCup({
          x: rx,
          y: ry,
          vx: (Math.random() - 0.5) * 5.5,
          vy: -(3 + Math.random() * 4),
          size: 26 + Math.random() * 10,
          rotation: (Math.random() - 0.5) * 0.5,
          spin: (Math.random() - 0.5) * 0.08,
          alpha: 1,
          gravity: 0.15,
        });
      }
    };

    // =========================================================================
    // EFFECT 3 — LOSS: Red Alert Beacon + Crimson Lightning + Shards
    // =========================================================================
    const spawnRedAlertWave = () => {
      const startX = width * (0.2 + Math.random() * 0.6);
      const endX = startX + (Math.random() - 0.5) * 130;
      const endY = height * (0.48 + Math.random() * 0.34);
      const segments: { x1: number; y1: number; x2: number; y2: number; width: number }[] = [];
      buildLightningSegments(startX, 0, endX, endY, 75, isMobile ? 3 : 4, 2.5, segments);
      bolts.push({
        segments,
        alpha: 0.92,
        color: isLossJack ? '#fdba74' : '#fca5a5',
        glow: isLossJack ? '#ea580c' : '#dc2626',
      });

      const shardCount = isMobile ? 16 : 24;
      for (let i = 0; i < shardCount; i++) {
        pushSpark({
          x: Math.random() * width,
          y: -12 - Math.random() * 55,
          vx: (Math.random() - 0.5) * 2,
          vy: 3.4 + Math.random() * 4.4,
          alpha: 0.9,
          decay: 0.011 + Math.random() * 0.009,
          size: 3 + Math.random() * 3.4,
          color: lossPalette[Math.floor(Math.random() * lossPalette.length)],
          gravity: 0.11,
          shape: 'shard',
          rotation: Math.random() * Math.PI * 2,
          spin: (Math.random() - 0.5) * 0.15,
        });
      }

      rings.push({
        x: width / 2,
        y: height * 0.22,
        radius: 18,
        maxRadius: isMobile ? 170 : 220,
        alpha: 0.62,
        color: '#ef4444',
        lineWidth: 2.4,
      });
    };

    const waveTimers: number[] = [];

    if (isJackpot) {
      spawnTrophyCupWave(isMobile ? 7 : 10, true);
      spawnTrophyCupWave(isMobile ? 6 : 9, false);
      spawnJackpotLightning();
      spawnJackpotRocket();
      if (!isMobile) spawnJackpotRocket();

      waveTimers.push(
        window.setTimeout(() => {
          spawnTrophyCupWave(isMobile ? 6 : 8, false);
          spawnJackpotLightning();
          spawnJackpotRocket();
        }, 850),
        window.setTimeout(() => {
          spawnTrophyCupWave(isMobile ? 5 : 7, true);
          spawnJackpotLightning();
          spawnJackpotRocket();
        }, 1750),
        window.setTimeout(() => {
          spawnTrophyCupWave(isMobile ? 5 : 7, false);
          spawnJackpotRocket();
        }, 2550)
      );
    } else if (isWin) {
      const firstWave = isMobile ? 3 : 4;
      for (let i = 0; i < firstWave; i++) spawnWinRocket();

      waveTimers.push(
        window.setTimeout(() => {
          for (let i = 0; i < (isMobile ? 3 : 4); i++) spawnWinRocket();
        }, 650),
        window.setTimeout(() => {
          for (let i = 0; i < (isMobile ? 2 : 4); i++) spawnWinRocket();
        }, 1400),
        window.setTimeout(() => {
          for (let i = 0; i < (isMobile ? 2 : 3); i++) spawnWinRocket();
        }, 2200)
      );
    } else {
      spawnRedAlertWave();
      waveTimers.push(
        window.setTimeout(() => {
          spawnRedAlertWave();
        }, 950),
        window.setTimeout(() => {
          spawnRedAlertWave();
        }, 1900),
        window.setTimeout(() => {
          spawnRedAlertWave();
        }, 2800)
      );
    }

    let rafId = 0;
    const startTs = performance.now();
    let lastTs = startTs;

    const renderFrame = (now: number) => {
      const elapsed = now - startTs;
      if (elapsed >= EFFECT_DURATION_MS) {
        ctx.clearRect(0, 0, width, height);
        return;
      }

      rafId = window.requestAnimationFrame(renderFrame);

      if (document.hidden) {
        lastTs = now;
        return;
      }

      const dtScale = Math.min(Math.max(now - lastTs, 8), 34) / 16.667;
      lastTs = now;

      const remaining = EFFECT_DURATION_MS - elapsed;
      const globalFade = remaining < 450 ? Math.max(0, remaining / 450) : 1;

      ctx.clearRect(0, 0, width, height);

      // 1. Expanding shockwave rings (no save/restore overhead)
      for (let i = rings.length - 1; i >= 0; i--) {
        const ring = rings[i];
        ring.radius += ((ring.maxRadius - ring.radius) * 0.11 + 1.8) * dtScale;
        ring.alpha -= 0.024 * dtScale;
        if (ring.alpha <= 0 || ring.radius >= ring.maxRadius) {
          swapRemove(rings, i);
          continue;
        }
        ctx.globalAlpha = Math.max(0, ring.alpha * globalFade);
        ctx.strokeStyle = ring.color;
        ctx.lineWidth = ring.lineWidth;
        ctx.beginPath();
        ctx.arc(ring.x, ring.y, ring.radius, 0, Math.PI * 2);
        ctx.stroke();
      }

      // 2. Rising firework rockets (crisp streak line instead of 10-arc trail allocations)
      ctx.lineCap = 'round';
      for (let i = rockets.length - 1; i >= 0; i--) {
        const r = rockets[i];
        r.prevX = r.x;
        r.prevY = r.y;
        r.x += r.vx * dtScale;
        r.y += r.vy * dtScale;
        r.vy *= Math.pow(0.985, dtScale);

        ctx.globalAlpha = 0.8 * globalFade;
        ctx.strokeStyle = r.color;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(r.prevX - r.vx * 2.5, r.prevY - r.vy * 2.5);
        ctx.lineTo(r.x, r.y);
        ctx.stroke();

        ctx.globalAlpha = globalFade;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(r.x, r.y, 3.2, 0, Math.PI * 2);
        ctx.fill();

        if (r.y <= r.targetY || r.vy >= -2.4) {
          if (isJackpot) explodeJackpotSupernova(r.x, r.y);
          else explodeWinFirework(r.x, r.y);
          swapRemove(rockets, i);
        }
      }

      // 3. Sparks, ribbons, stars & red alert shards (fast path for circles without save/restore)
      const drag = Math.pow(0.982, dtScale);
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.x += s.vx * dtScale;
        s.y += s.vy * dtScale;
        s.vx *= drag;
        s.vy = s.vy * drag + s.gravity * dtScale;
        s.alpha -= s.decay * dtScale;
        s.rotation += s.spin * dtScale;

        if (s.alpha <= 0 || s.y > height + 30) {
          swapRemove(sparks, i);
          continue;
        }

        const a = Math.max(0, s.alpha * globalFade);
        ctx.globalAlpha = a;
        ctx.fillStyle = s.color;

        if (s.shape === 'circle') {
          ctx.beginPath();
          ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.save();
          ctx.translate(s.x, s.y);
          ctx.rotate(s.rotation);
          if (s.shape === 'ribbon') {
            ctx.fillRect(-s.size * 1.4, -s.size * 0.45, s.size * 2.8, s.size * 0.9);
          } else if (s.shape === 'shard') {
            ctx.beginPath();
            ctx.moveTo(0, -s.size * 1.4);
            ctx.lineTo(s.size * 0.85, s.size);
            ctx.lineTo(-s.size * 0.85, s.size * 0.6);
            ctx.closePath();
            ctx.fill();
          } else {
            ctx.beginPath();
            ctx.moveTo(0, -s.size * 1.5);
            ctx.lineTo(s.size * 0.42, -s.size * 0.42);
            ctx.lineTo(s.size * 1.5, 0);
            ctx.lineTo(s.size * 0.42, s.size * 0.42);
            ctx.lineTo(0, s.size * 1.5);
            ctx.lineTo(-s.size * 0.42, s.size * 0.42);
            ctx.lineTo(-s.size * 1.5, 0);
            ctx.lineTo(-s.size * 0.42, -s.size * 0.42);
            ctx.closePath();
            ctx.fill();
          }
          ctx.restore();
        }
      }

      // 4. Pre-rendered Golden Trophy Cups (zero shadowBlur, pure GPU drawImage blit!)
      if (trophySprite && cups.length > 0) {
        for (let i = cups.length - 1; i >= 0; i--) {
          const cup = cups[i];
          cup.x += cup.vx * dtScale;
          cup.y += cup.vy * dtScale;
          cup.vy += cup.gravity * dtScale;
          cup.rotation += cup.spin * dtScale;

          if (cup.y > height + 70 && cup.vy > 0) {
            swapRemove(cups, i);
            continue;
          }

          ctx.save();
          ctx.globalAlpha = Math.max(0, cup.alpha * globalFade);
          ctx.translate(cup.x, cup.y);
          ctx.rotate(cup.rotation);
          const half = cup.size * 0.5;
          ctx.drawImage(trophySprite, -half, -half, cup.size, cup.size);
          ctx.restore();
        }
      }

      // 5. Batched 2-pass Lightning Bolts (ZERO shadowBlur — crisp glow + bright core in 2 strokes)
      for (let i = bolts.length - 1; i >= 0; i--) {
        const bolt = bolts[i];
        bolt.alpha -= 0.03 * dtScale;
        if (bolt.alpha <= 0) {
          swapRemove(bolts, i);
          continue;
        }

        const baseAlpha = Math.max(0, bolt.alpha * globalFade);
        ctx.beginPath();
        for (let s = 0; s < bolt.segments.length; s++) {
          const seg = bolt.segments[s];
          ctx.moveTo(seg.x1, seg.y1);
          ctx.lineTo(seg.x2, seg.y2);
        }

        // Pass 1: Soft colored glow stroke
        ctx.globalAlpha = baseAlpha * 0.36;
        ctx.strokeStyle = bolt.glow;
        ctx.lineWidth = 7;
        ctx.stroke();

        // Pass 2: Sharp bright core stroke
        ctx.globalAlpha = baseAlpha;
        ctx.strokeStyle = bolt.color;
        ctx.lineWidth = 2.4;
        ctx.stroke();
      }

      ctx.globalAlpha = 1;
    };

    rafId = window.requestAnimationFrame(renderFrame);

    return () => {
      window.clearTimeout(dismissTimer);
      waveTimers.forEach((t) => window.clearTimeout(t));
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      // Release canvas backing buffer memory immediately after the 4s effect ends
      canvas.width = 0;
      canvas.height = 0;
    };
  }, [eventId, eventType]);

  if (!event) return null;

  const isJackpot = event.type === 'WIN_JACK';
  const isWin = event.type === 'WIN';
  const isLossJack = event.type === 'LOSS_JACK';

  // Pure GPU-composited ambient edge glow & border halo (replaces per-frame canvas radialGradient!)
  const ambientOverlayClass = isJackpot
    ? 'bg-[radial-gradient(ellipse_at_center,rgba(254,240,138,0.08)_15%,rgba(245,158,11,0.18)_70%,rgba(217,119,6,0.34)_100%)] ring-4 ring-inset ring-amber-400/55'
    : isWin
      ? 'bg-[radial-gradient(ellipse_at_center,rgba(34,197,94,0.08)_15%,rgba(16,185,129,0.2)_68%,rgba(5,150,105,0.34)_100%)] ring-4 ring-inset ring-emerald-400/60'
      : 'bg-[radial-gradient(ellipse_at_center,rgba(220,38,38,0.03)_20%,rgba(220,38,38,0.2)_68%,rgba(185,28,28,0.42)_100%)] ring-4 ring-inset ring-rose-500/70';

  const cardTheme = isJackpot
    ? 'border-amber-400 bg-slate-950/96 text-white shadow-[0_10px_32px_rgba(251,191,36,0.35)]'
    : isWin
      ? 'border-emerald-400 bg-slate-950/96 text-white shadow-[0_10px_30px_rgba(34,197,94,0.35)]'
      : isLossJack
        ? 'border-orange-500 bg-slate-950/96 text-white shadow-[0_10px_28px_rgba(249,115,22,0.32)]'
        : 'border-rose-500 bg-rose-950/96 text-white shadow-[0_10px_32px_rgba(239,68,68,0.4)]';

  const titleText = isJackpot
    ? 'JACKPOT WIN!'
    : isWin
      ? 'ROUND WIN!'
      : isLossJack
        ? 'JACKPOT NUMBER HIT'
        : 'RED ALERT · ROUND LOSS';

  const subtitleText = isJackpot
    ? `Exact number #${event.drawNum ?? '-'} hit with size win`
    : isWin
      ? `Period ${event.period} cleared cleanly`
      : isLossJack
        ? `Exact #${event.drawNum ?? '-'} matched · Size missed`
        : `Step up calmly · Next recommended bet ${event.nextBet ?? 10}৳`;

  return (
    <div
      className="pointer-events-none fixed inset-0 z-50 flex items-start justify-center pt-3 sm:pt-4 px-3"
      role="status"
      aria-live="assertive"
    >
      {/* Zero-CPU GPU-composited ambient edge glow */}
      <div
        key={`glow-${event.id}`}
        aria-hidden="true"
        className={`fixed inset-0 pointer-events-none will-change-[opacity] animate-effect-ambient ${ambientOverlayClass}`}
      />

      <canvas ref={canvasRef} className="fixed inset-0 h-full w-full pointer-events-none" />

      <div
        key={event.id}
        className={`relative z-10 max-w-[270px] w-auto rounded-xl border px-3 py-2 flex items-center gap-2.5 ${cardTheme} ${
          isJackpot || isWin ? 'animate-outcome-pop' : 'animate-loss-shake'
        }`}
      >
        <div
          className={`h-7 w-7 shrink-0 rounded-lg flex items-center justify-center ${
            isJackpot
              ? 'bg-amber-400 text-slate-950'
              : isWin
                ? 'bg-emerald-500 text-slate-950'
                : isLossJack
                  ? 'bg-orange-500 text-slate-950'
                  : 'bg-rose-600 text-white'
          }`}
        >
          {isJackpot ? (
            <Trophy className="h-4 w-4" aria-hidden="true" />
          ) : isWin ? (
            <Sparkles className="h-4 w-4" aria-hidden="true" />
          ) : isLossJack ? (
            <Zap className="h-4 w-4" aria-hidden="true" />
          ) : (
            <ShieldAlert className="h-4 w-4" aria-hidden="true" />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-xs font-extrabold tracking-tight leading-tight flex items-center gap-1 truncate">
              <span className="truncate">{titleText}</span>
              {isJackpot && (
                <span className="inline-flex items-center gap-0.5 text-amber-400 shrink-0" aria-hidden="true">
                  <Trophy className="h-3 w-3" />
                  <Flame className="h-3 w-3" />
                </span>
              )}
            </h3>
            {typeof event.pnlDelta === 'number' && (
              <span
                className={`font-mono text-xs font-bold tabular-nums shrink-0 ${
                  event.pnlDelta >= 0 ? 'text-emerald-400' : 'text-rose-300'
                }`}
              >
                {event.pnlDelta >= 0 ? '+' : ''}
                {formatBdt(event.pnlDelta)}৳
              </span>
            )}
          </div>
          <p className="text-[10px] text-slate-200 mt-0.5 leading-tight truncate">{subtitleText}</p>
        </div>
      </div>
    </div>
  );
}
