import React, { useState, useRef, useEffect } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Eye,
  EyeOff,
  Lock,
  Moon,
  Send,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import { BrandMark } from './BrandMark';
import { playSound } from '../lib/sound';

interface LoginScreenProps {
  onSuccess: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
  isMuted: boolean;
}

type NavInfoKey = 'overview' | 'matrix' | 'engines' | 'risk';

interface NavInfoItem {
  key: NavInfoKey;
  navLabel: string;
  eyebrow: string;
  title: string;
  metric: string;
  description: string;
  highlights: { label: string; value: string }[];
}

const NAV_INFO_ITEMS: NavInfoItem[] = [
  {
    key: 'overview',
    navLabel: 'Overview',
    eyebrow: 'VIP Signal Analytics Workspace',
    title: 'Clear WinGo signals, structured for faster decisions.',
    metric: '30s & 1m',
    description:
      'Redesigned for high contrast, keyboard accessibility, and transparent logic. Evaluate every round with the exact 100-cell Notebook Matrix, 300-pattern matching, and live rolling engine backtesting.',
    highlights: [
      { label: 'Core Logic', value: '100-Cell Matrix + 300 Patterns' },
      { label: 'Execution', value: 'Live Rolling Engine Backtest' },
    ],
  },
  {
    key: 'matrix',
    navLabel: '100-Cell Matrix',
    eyebrow: '01. Core Lookup Architecture',
    title: '01. Verified 100-Cell Notebook Matrix',
    metric: '10×10',
    description:
      'Direct top/bottom pair lookup with circled anchor detection and interactive matrix inspection.',
    highlights: [
      { label: 'Structure', value: 'Exact 10×10 Top/Bottom Grid' },
      { label: 'Anchors', value: '10 Verified Circled Anchors' },
    ],
  },
  {
    key: 'engines',
    navLabel: '300-Pattern Engine',
    eyebrow: '02. Multi-Engine Fusion',
    title: '02. Rolling Auto-Pilot Engine Selection',
    metric: '3 Engines',
    description:
      'Continuously backtests Plabon S1, Dragon S2, and Sniper S3 over recent live rounds with 300-pattern sequence matching to pick the active leader.',
    highlights: [
      { label: 'Sub-Engines', value: 'Plabon S1 · Dragon S2 · Sniper S3' },
      { label: 'Pattern Bank', value: '300 Verified WinGo Sequences' },
    ],
  },
  {
    key: 'risk',
    navLabel: 'Risk Guardrails',
    eyebrow: '03. Capital Discipline',
    title: '03. Automated Risk Guard & Step Planner',
    metric: 'Step Plan',
    description:
      'Built-in take-profit, stop-loss, and max streak step management paired with a cumulative Martingale capital calculator and live market health radar.',
    highlights: [
      { label: 'Capital Tools', value: 'Take-Profit · Stop-Loss · Step Plan' },
      { label: 'Live Radar', value: 'Good / Caution / Bad Market Alerts' },
    ],
  },
];

const VIP_PASSWORD = 'plabon18';

export function LoginScreen({
  onSuccess,
  isDark,
  onToggleTheme,
  isMuted,
}: LoginScreenProps) {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorState, setErrorState] = useState<'none' | 'empty' | 'invalid'>('none');
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [hoveredNav, setHoveredNav] = useState<NavInfoKey | null>(null);
  const [pinnedNav, setPinnedNav] = useState<NavInfoKey | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const navAreaRef = useRef<HTMLDivElement>(null);
  const closeHoverTimerRef = useRef<number | null>(null);

  const activeNavKey = pinnedNav ?? hoveredNav;
  const activeNavItem = NAV_INFO_ITEMS.find((item) => item.key === activeNavKey) ?? null;

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (navAreaRef.current && !navAreaRef.current.contains(e.target as Node)) {
        setPinnedNav(null);
        setHoveredNav(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinnedNav(null);
        setHoveredNav(null);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
      if (closeHoverTimerRef.current) window.clearTimeout(closeHoverTimerRef.current);
    };
  }, []);

  const openNavHover = (key: NavInfoKey) => {
    if (closeHoverTimerRef.current) {
      window.clearTimeout(closeHoverTimerRef.current);
      closeHoverTimerRef.current = null;
    }
    setHoveredNav(key);
  };

  const scheduleCloseNavHover = () => {
    if (closeHoverTimerRef.current) window.clearTimeout(closeHoverTimerRef.current);
    closeHoverTimerRef.current = window.setTimeout(() => {
      setHoveredNav(null);
    }, 140);
  };

  const toggleNavPin = (key: NavInfoKey) => {
    playSound('click', isMuted);
    setPinnedNav((prev) => (prev === key ? null : key));
    setHoveredNav(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    playSound('click', isMuted);

    const trimmed = password.trim();
    if (!trimmed) {
      setErrorState('empty');
      playSound('loss', isMuted);
      inputRef.current?.focus();
      return;
    }

    if (trimmed !== VIP_PASSWORD) {
      setErrorState('invalid');
      playSound('loss', isMuted);
      inputRef.current?.select();
      return;
    }

    setErrorState('none');
    setIsUnlocking(true);
    playSound('grant', isMuted);

    window.setTimeout(() => {
      onSuccess();
    }, 450);
  };

  return (
    <div className="relative min-h-screen w-full bg-slate-50 text-slate-900 dark:bg-[#070A10] dark:text-slate-100 flex flex-col overflow-x-hidden">
      {/* Architectural Precision Grid & Subtle Ambient Depth */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 opacity-[0.55] dark:opacity-[0.35] bg-[linear-gradient(to_right,rgba(148,163,184,0.14)_1px,transparent_1px),linear-gradient(to_bottom,rgba(148,163,184,0.14)_1px,transparent_1px)] dark:bg-[linear-gradient(to_right,rgba(148,163,184,0.08)_1px,transparent_1px),linear-gradient(to_bottom,rgba(148,163,184,0.08)_1px,transparent_1px)] bg-[size:48px_48px]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 bg-[radial-gradient(ellipse_60%_45%_at_50%_40%,rgba(245,158,11,0.09),transparent_70%)] dark:bg-[radial-gradient(ellipse_55%_42%_at_50%_42%,rgba(245,158,11,0.11),transparent_72%)]"
      />

      {/* Clean 3-Zone Top Bar with Interactive Hover/Click Detail Popovers */}
      <header
        ref={navAreaRef}
        className="relative z-30 w-full border-b border-slate-200/90 dark:border-slate-800/80 bg-white/85 dark:bg-[#090D15]/85 backdrop-blur-md"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 h-16 flex items-center justify-between gap-4 sm:gap-8">
          {/* Zone 1: Brand Wordmark */}
          <div className="flex items-center gap-3 shrink-0">
            <BrandMark size="sm" />
            <span className="font-display text-base font-bold tracking-tight text-slate-950 dark:text-white whitespace-nowrap">
              TZ Plabon
            </span>
          </div>

          {/* Zone 2: 4 Interactive Single-Line Nav Items (Hover or Click to reveal full info) */}
          <nav
            aria-label="Workspace features overview"
            className="hidden md:flex items-center gap-6"
          >
            {NAV_INFO_ITEMS.map((item) => {
              const isOpen = activeNavKey === item.key;
              return (
                <div
                  key={item.key}
                  className="relative"
                  onMouseEnter={() => openNavHover(item.key)}
                  onMouseLeave={scheduleCloseNavHover}
                >
                  <button
                    type="button"
                    onClick={() => toggleNavPin(item.key)}
                    aria-expanded={isOpen}
                    aria-haspopup="dialog"
                    className={`inline-flex items-center gap-1.5 py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                      isOpen
                        ? 'text-amber-700 dark:text-amber-400 border-amber-500'
                        : 'text-slate-600 dark:text-slate-300 border-transparent hover:text-slate-950 dark:hover:text-white'
                    }`}
                  >
                    <span>{item.navLabel}</span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform duration-150 ${
                        isOpen ? 'rotate-180 text-amber-600 dark:text-amber-400' : 'opacity-65'
                      }`}
                      aria-hidden="true"
                    />
                  </button>
                </div>
              );
            })}
          </nav>

          {/* Zone 3: Theme Toggle + Primary Action */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                playSound('click', isMuted);
                onToggleTheme();
              }}
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101521] text-slate-700 dark:text-slate-300 hover:border-amber-500/60 hover:text-slate-950 dark:hover:text-white transition-colors cursor-pointer"
            >
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <a
              href="https://t.me/TZPLABON"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 h-10 px-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101521] text-sm font-medium text-slate-800 dark:text-slate-200 hover:border-amber-500/60 transition-colors whitespace-nowrap shrink-0"
            >
              <Send className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              <span>@TZPLABON</span>
            </a>
          </div>
        </div>

        {/* Mobile Compact Feature Tabs (Tap to open exact feature detail popover) */}
        <div className="md:hidden border-t border-slate-200/80 dark:border-slate-800/80 px-4 py-2 flex items-center gap-4 overflow-x-auto">
          {NAV_INFO_ITEMS.map((item) => {
            const isOpen = activeNavKey === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => toggleNavPin(item.key)}
                aria-expanded={isOpen}
                className={`inline-flex items-center gap-1 py-1 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  isOpen
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white'
                }`}
              >
                <span>{item.navLabel}</span>
                <ChevronDown
                  className={`h-3 w-3 transition-transform duration-150 ${isOpen ? 'rotate-180' : 'opacity-60'}`}
                  aria-hidden="true"
                />
              </button>
            );
          })}
        </div>

        {/* Interactive Feature Detail Popover Panel (Triggered on Navbar Hover or Click) */}
        {activeNavItem && (
          <div
            role="region"
            aria-label={activeNavItem.title}
            onMouseEnter={() => openNavHover(activeNavItem.key)}
            onMouseLeave={scheduleCloseNavHover}
            className="absolute left-0 right-0 top-full z-40 px-4 sm:px-6 pt-2.5"
          >
            <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/98 dark:bg-[#0F1420]/98 backdrop-blur-xl shadow-xl shadow-slate-900/10 dark:shadow-black/50 p-5 sm:p-6">
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center gap-2.5 text-xs">
                    <span className="font-semibold text-amber-700 dark:text-amber-400">
                      {activeNavItem.eyebrow}
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                      ·
                    </span>
                    <span className="font-mono font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                      {activeNavItem.metric}
                    </span>
                  </div>
                  <h2 className="font-display text-lg sm:text-xl font-bold tracking-tight text-slate-950 dark:text-white text-balance">
                    {activeNavItem.title}
                  </h2>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setPinnedNav(null);
                    setHoveredNav(null);
                  }}
                  aria-label="Close feature details"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors shrink-0 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <p className="mt-2.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                {activeNavItem.description}
              </p>

              <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-4">
                {activeNavItem.highlights.map((hl) => (
                  <div key={hl.label} className="space-y-0.5">
                    <p className="text-xs text-slate-500 dark:text-slate-400">{hl.label}</p>
                    <p className="font-mono text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {hl.value}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </header>

      {/* Main Centered Executive Login Vault */}
      <main className="relative z-10 flex-1 w-full flex flex-col items-center justify-center px-4 sm:px-6 py-7 sm:py-10">
        <div className="w-full max-w-[440px] space-y-5">
          {/* Developer Portrait Logo & Attribution + Minimal Editorial Context Header */}
          <div className="text-center space-y-2">
            <div className="flex flex-col items-center gap-2.5 pb-1.5">
              <div className="p-[2.5px] rounded-full bg-gradient-to-tr from-amber-500 via-amber-300 to-amber-600 shadow-lg shadow-slate-900/15 dark:shadow-black/60">
                <div className="h-24 w-24 sm:h-28 sm:w-28 rounded-full overflow-hidden ring-2 ring-white dark:ring-[#0B0F19] bg-[#1a0507]">
                  <img
                    src="/assets/aistudio/Gemini_Generated_Image_azyipjazyipjazyi_01edc84b.png"
                    alt="S.Engg.Towhiduzzaman Plabon"
                    className="h-full w-full object-cover object-top scale-105"
                  />
                </div>
              </div>

              <p className="font-display text-xs sm:text-[13px] font-semibold tracking-wide text-slate-700 dark:text-slate-200">
                Developed By{' '}
                <span className="font-bold text-slate-950 dark:text-white">
                  S.Engg.Towhiduzzaman Plabon
                </span>
              </p>

              <div
                aria-hidden="true"
                className="h-px w-24 bg-gradient-to-r from-transparent via-amber-500/60 to-transparent"
              />
            </div>

            <p className="text-xs font-semibold tracking-wide text-amber-700 dark:text-amber-400">
              VIP Signal Analytics Workspace
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-950 dark:text-white text-balance">
              Unlock Your Live Workspace
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Hover or select any menu item above to inspect system architecture.
            </p>
          </div>

          {/* Centered Architectural VIP Login Card */}
          <section
            aria-label="VIP Access Login"
            className="relative rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0E131E] shadow-xl shadow-slate-900/[0.05] dark:shadow-black/50 overflow-hidden"
          >
            {/* Subtle Metallic Top Hairline Accent */}
            <div
              aria-hidden="true"
              className="h-[2px] w-full bg-gradient-to-r from-transparent via-amber-500 to-transparent opacity-90"
            />

            <div className="p-6 sm:p-8">
              <div className="flex items-center gap-3.5 pb-6 border-b border-slate-200/80 dark:border-slate-800/90">
                <BrandMark size="md" />
                <div className="min-w-0">
                  <h2 className="font-display text-xl font-bold tracking-tight text-slate-950 dark:text-white">
                    VIP Workspace Access
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    Enter your access password to unlock live signals
                  </p>
                </div>
              </div>

              <form onSubmit={handleSubmit} className="mt-6 space-y-5" noValidate>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <label
                      htmlFor="vip-password"
                      className="block text-sm font-semibold text-slate-800 dark:text-slate-200"
                    >
                      VIP Password
                    </label>
                    <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                      WinGo 30s · 1m
                    </span>
                  </div>

                  <div className="relative">
                    <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-slate-400 dark:text-slate-500">
                      <Lock className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <input
                      ref={inputRef}
                      id="vip-password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (errorState !== 'none') setErrorState('none');
                      }}
                      autoComplete="current-password"
                      placeholder="Enter VIP password"
                      aria-invalid={errorState !== 'none'}
                      aria-describedby={errorState !== 'none' ? 'login-error-alert' : 'login-helper'}
                      disabled={isUnlocking}
                      className={`block w-full h-12 rounded-xl border bg-slate-50 dark:bg-[#080B12] pl-10 pr-12 font-mono text-sm text-slate-950 dark:text-white placeholder:font-sans placeholder:text-slate-400 dark:placeholder:text-slate-500 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40 ${
                        errorState !== 'none'
                          ? 'border-rose-500 dark:border-rose-500 focus:border-rose-500'
                          : 'border-slate-300 dark:border-slate-700/90 focus:border-amber-500 dark:focus:border-amber-400'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        playSound('click', isMuted);
                        setShowPassword((prev) => !prev);
                      }}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      aria-pressed={showPassword}
                      className="absolute inset-y-0 right-0 flex items-center justify-center w-11 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>

                  <p id="login-helper" className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                    Press Enter or select Unlock once you have typed your VIP password.
                  </p>
                </div>

                {/* Accessible Error Alert (Zero auto-redirect trap) */}
                {errorState !== 'none' && (
                  <div
                    id="login-error-alert"
                    role="alert"
                    className="rounded-xl border border-rose-300 dark:border-rose-800/80 bg-rose-50 dark:bg-rose-950/40 p-4 text-sm text-rose-900 dark:text-rose-200 space-y-2"
                  >
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle
                        className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <div className="space-y-1">
                        <p className="font-semibold">
                          {errorState === 'empty'
                            ? 'Password required'
                            : 'Access Denied — সতর্কবার্তা'}
                        </p>
                        <p className="text-xs leading-relaxed text-rose-800 dark:text-rose-300">
                          {errorState === 'empty'
                            ? 'Please enter your VIP password to continue.'
                            : 'ভুল পাসওয়ার্ড দিয়েছেন! আসিফ ভাইয়ের সাথে কথা বলুন — Incorrect password. Please try again or reach out on Telegram.'}
                        </p>
                      </div>
                    </div>

                    {errorState === 'invalid' && (
                      <div className="pt-1 pl-6">
                        <a
                          href="https://t.me/TZPLABON"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-800 dark:text-amber-400 underline underline-offset-4 hover:opacity-80"
                        >
                          <Send className="h-3.5 w-3.5" />
                          <span>Contact @TZPLABON on Telegram</span>
                        </a>
                      </div>
                    )}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isUnlocking}
                  className={`w-full min-h-[48px] px-5 py-3 rounded-xl font-display text-sm font-bold transition-all duration-150 flex items-center justify-center gap-2 cursor-pointer ${
                    isUnlocking
                      ? 'bg-emerald-600 text-white'
                      : 'bg-amber-500 hover:bg-amber-400 active:scale-[0.99] text-slate-950 shadow-sm shadow-amber-500/20'
                  }`}
                >
                  {isUnlocking ? (
                    <>
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      <span>Access Verified — Opening Workspace</span>
                    </>
                  ) : (
                    <>
                      <span>Unlock Signal Workspace</span>
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </>
                  )}
                </button>
              </form>

              <div className="mt-6 pt-5 border-t border-slate-200/80 dark:border-slate-800/90 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-400">
                <div className="inline-flex items-center gap-1.5">
                  <ShieldCheck
                    className="h-4 w-4 text-emerald-600 dark:text-emerald-400"
                    aria-hidden="true"
                  />
                  <span>Client-side session protection</span>
                </div>
                <a
                  href="https://t.me/TZPLABON"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-amber-700 dark:text-amber-400 hover:underline underline-offset-4"
                >
                  Join @TZPLABON
                </a>
              </div>
            </div>
          </section>

          {/* Quiet Unboxed System Spec Line Below Vault (Zero Pills) */}
          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            <span>10×10 Matrix</span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
              ·
            </span>
            <span>300 Patterns</span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
              ·
            </span>
            <span>S1 / S2 / S3 Fusion</span>
          </div>
        </div>
      </main>

      <footer className="relative z-10 w-full border-t border-slate-200/90 dark:border-slate-800/80 bg-white/75 dark:bg-[#090D15]/80 backdrop-blur-sm px-6 py-3 text-xs text-slate-500 dark:text-slate-400">
        <div className="mx-auto max-w-6xl flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2">
            <BrandMark size="xs" />
            <span>
              Developed By{' '}
              <strong className="font-semibold text-slate-800 dark:text-slate-200">
                S.Engg.Towhiduzzaman Plabon
              </strong>
            </span>
          </span>
          <a
            href="https://github.com/towhiduzzaman-plabon"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300 hover:text-amber-600 dark:hover:text-amber-400 transition-colors"
          >
            <svg
              viewBox="0 0 24 24"
              fill="currentColor"
              className="h-3.5 w-3.5 shrink-0"
              aria-hidden="true"
            >
              <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z" />
            </svg>
            <span>github.com/towhiduzzaman-plabon</span>
          </a>
        </div>
      </footer>
    </div>
  );
}
