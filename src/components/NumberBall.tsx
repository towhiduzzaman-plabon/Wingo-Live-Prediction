import { useId } from 'react';
import { getNumberColorMeta } from '../lib/predictionEngine';

interface NumberBallProps {
  num: number;
  size?: 'sm' | 'md' | 'lg';
}

export function NumberBall({ num, size = 'md' }: NumberBallProps) {
  const uid = useId().replace(/:/g, '');
  const { label } = getNumberColorMeta(num);

  const sizeClass =
    size === 'sm'
      ? 'h-7 w-7'
      : size === 'lg'
        ? 'h-14 w-14'
        : 'h-10 w-10';

  const isZero = num === 0;
  const isFive = num === 5;
  const isGreen = !isZero && !isFive && num % 2 === 1;

  const rimId = `rim-${uid}`;
  const innerId = `inner-${uid}`;
  const textId = `txt-${uid}`;
  const clipId = `clip-${uid}`;
  const glossId = `gloss-${uid}`;

  // Palette matching authentic 3D WinGo chip-style balls:
  // 1,3,7,9 = Emerald Green | 2,4,6,8 = Vivid Red | 0 = Red+Violet Split | 5 = Green+Violet Split
  const solidTextColor = isGreen ? '#1b9956' : '#e03131';

  return (
    <span
      role="img"
      aria-label={`Number ${num}, ${label}`}
      className={`${sizeClass} inline-flex shrink-0 items-center justify-center rounded-full drop-shadow-sm select-none`}
    >
      <svg viewBox="0 0 64 64" className="h-full w-full block" aria-hidden="true">
        <defs>
          <clipPath id={clipId}>
            <circle cx="32" cy="32" r="31" />
          </clipPath>

          {/* Outer 3D Ring Gradient */}
          {isZero ? (
            <linearGradient id={rimId} x1="12%" y1="12%" x2="88%" y2="88%">
              <stop offset="0%" stopColor="#ff7878" />
              <stop offset="48.5%" stopColor="#e83232" />
              <stop offset="51.5%" stopColor="#b955ff" />
              <stop offset="100%" stopColor="#8e2de2" />
            </linearGradient>
          ) : isFive ? (
            <linearGradient id={rimId} x1="12%" y1="12%" x2="88%" y2="88%">
              <stop offset="0%" stopColor="#58ea99" />
              <stop offset="48.5%" stopColor="#1cb060" />
              <stop offset="51.5%" stopColor="#b955ff" />
              <stop offset="100%" stopColor="#8e2de2" />
            </linearGradient>
          ) : isGreen ? (
            <linearGradient id={rimId} x1="15%" y1="10%" x2="85%" y2="90%">
              <stop offset="0%" stopColor="#65ef9f" />
              <stop offset="52%" stopColor="#22b966" />
              <stop offset="100%" stopColor="#128044" />
            </linearGradient>
          ) : (
            <linearGradient id={rimId} x1="15%" y1="10%" x2="85%" y2="90%">
              <stop offset="0%" stopColor="#ff8585" />
              <stop offset="52%" stopColor="#f03737" />
              <stop offset="100%" stopColor="#c51d1d" />
            </linearGradient>
          )}

          {/* Inner Luminous Frosted Circle */}
          {isZero ? (
            <linearGradient id={innerId} x1="14%" y1="14%" x2="86%" y2="86%">
              <stop offset="0%" stopColor="#fffafa" />
              <stop offset="47%" stopColor="#ffdede" />
              <stop offset="53%" stopColor="#efe0ff" />
              <stop offset="100%" stopColor="#d9b4ff" />
            </linearGradient>
          ) : isFive ? (
            <linearGradient id={innerId} x1="14%" y1="14%" x2="86%" y2="86%">
              <stop offset="0%" stopColor="#f9fffb" />
              <stop offset="47%" stopColor="#d4f7e3" />
              <stop offset="53%" stopColor="#efe0ff" />
              <stop offset="100%" stopColor="#d9b4ff" />
            </linearGradient>
          ) : isGreen ? (
            <radialGradient id={innerId} cx="42%" cy="35%" r="68%">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="58%" stopColor="#e3faec" />
              <stop offset="100%" stopColor="#a7ebbf" />
            </radialGradient>
          ) : (
            <radialGradient id={innerId} cx="42%" cy="35%" r="68%">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="58%" stopColor="#ffe7e7" />
              <stop offset="100%" stopColor="#ffbdbd" />
            </radialGradient>
          )}

          {/* Diagonal Split Digit Gradient for 0 & 5 */}
          {(isZero || isFive) && (
            <linearGradient id={textId} x1="20%" y1="15%" x2="80%" y2="85%">
              <stop offset="0%" stopColor={isZero ? '#e03131' : '#1b9956'} />
              <stop offset="46%" stopColor={isZero ? '#e03131' : '#1b9956'} />
              <stop offset="54%" stopColor="#9333ea" />
              <stop offset="100%" stopColor="#7e22ce" />
            </linearGradient>
          )}

          {/* Top Gloss Specular Highlight */}
          <linearGradient id={glossId} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.65" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
        </defs>

        <g clipPath={`url(#${clipId})`}>
          {/* Outer Rim Base */}
          <circle cx="32" cy="32" r="31" fill={`url(#${rimId})`} />

          {/* 4 Characteristic White Casino-Chip Edge Notches */}
          <ellipse cx="32" cy="2.2" rx="9" ry="4.5" fill="#ffffff" fillOpacity="0.72" />
          <ellipse cx="32" cy="61.8" rx="9" ry="4.5" fill="#ffffff" fillOpacity="0.45" />
          <ellipse cx="2.2" cy="32" rx="4.5" ry="9" fill="#ffffff" fillOpacity="0.68" />
          <ellipse cx="61.8" cy="32" rx="4.5" ry="9" fill="#ffffff" fillOpacity="0.52" />

          {/* Subtle Inner Bevel Shadow */}
          <circle cx="32" cy="32.8" r="22.8" fill="#000000" fillOpacity="0.14" />

          {/* Inner Luminous Circle */}
          <circle
            cx="32"
            cy="32"
            r="22.2"
            fill={`url(#${innerId})`}
            stroke="#ffffff"
            strokeOpacity="0.85"
            strokeWidth="1.2"
          />

          {/* Top Soft Glass Reflection */}
          <ellipse cx="32" cy="21" rx="15" ry="8.5" fill={`url(#${glossId})`} />

          {/* Crisp Centered Digit */}
          <text
            x="32"
            y="34.2"
            textAnchor="middle"
            dominantBaseline="central"
            fill={isZero || isFive ? `url(#${textId})` : solidTextColor}
            fontSize="29"
            fontWeight="800"
            fontFamily="ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif"
          >
            {num}
          </text>
        </g>
      </svg>
    </span>
  );
}
