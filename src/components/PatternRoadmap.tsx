import { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Grid3X3 } from 'lucide-react';
import type { LotteryDrawItem } from '../types/signal';
import { isBigNum } from '../lib/predictionEngine';

interface PatternRoadmapProps {
  recentDraws: LotteryDrawItem[];
}

type RoadMode = 'SPLIT' | 'BS' | 'COLOR' | 'NUMBERS';

interface RoadCell {
  issueNumber: string;
  num: number;
  key: 'A' | 'B';
  label: string;
  isViolet: boolean;
}

interface RoadColumn {
  key: 'A' | 'B';
  items: RoadCell[];
}

function buildBigRoadColumns(
  drawsChronological: { issueNumber: string; num: number }[],
  classifier: (num: number) => { key: 'A' | 'B'; label: string }
): RoadColumn[] {
  const cols: RoadColumn[] = [];
  for (const d of drawsChronological) {
    const { key, label } = classifier(d.num);
    const cell: RoadCell = {
      issueNumber: d.issueNumber,
      num: d.num,
      key,
      label,
      isViolet: d.num === 0 || d.num === 5,
    };
    const lastCol = cols[cols.length - 1];
    if (lastCol && lastCol.key === key && lastCol.items.length < 6) {
      lastCol.items.push(cell);
    } else {
      cols.push({ key, items: [cell] });
    }
  }
  return cols.slice(-16);
}

function RoadGrid({
  title,
  columns,
  legendA,
  legendB,
  colorA,
  colorB,
}: {
  title: string;
  columns: RoadColumn[];
  legendA: string;
  legendB: string;
  colorA: string;
  colorB: string;
}) {
  const maxRows = 6;
  const paddedCols = Math.max(12, columns.length);

  return (
    <div className="space-y-1.5 min-w-0">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="font-semibold text-slate-800 dark:text-slate-200">{title}</span>
        <div className="flex items-center gap-2.5 text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1">
            <span className={`h-2 w-2 rounded-full ${colorA}`} aria-hidden="true" />
            <span>{legendA}</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className={`h-2 w-2 rounded-full ${colorB}`} aria-hidden="true" />
            <span>{legendB}</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              className="h-2 w-2 rounded-full ring-2 ring-violet-500 bg-transparent"
              aria-hidden="true"
            />
            <span>0/5 Violet</span>
          </span>
        </div>
      </div>

      <div className="overflow-x-auto pb-0.5">
        <div
          className="inline-grid gap-1 p-1.5 rounded-lg bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800"
          style={{
            gridTemplateColumns: `repeat(${paddedCols}, minmax(24px, 26px))`,
          }}
        >
          {Array.from({ length: paddedCols }).map((_, colIdx) => {
            const col = columns[colIdx];
            return (
              <div key={colIdx} className="flex flex-col gap-1">
                {Array.from({ length: maxRows }).map((__, rowIdx) => {
                  const cell = col?.items[rowIdx];
                  if (!cell) {
                    return (
                      <div
                        key={rowIdx}
                        className="h-6 w-6 rounded-md bg-white/60 dark:bg-slate-900/50 border border-slate-200/60 dark:border-slate-800/50"
                      />
                    );
                  }
                  const bgClass = cell.key === 'A' ? colorA : colorB;
                  return (
                    <div
                      key={cell.issueNumber}
                      title={`#${cell.issueNumber.slice(-5)} · #${cell.num} (${cell.label})`}
                      className={`h-6 w-6 rounded-md flex items-center justify-center font-mono text-[10px] font-bold text-white tabular-nums select-none ${bgClass} ${
                        cell.isViolet ? 'ring-2 ring-violet-500 ring-offset-1 ring-offset-white dark:ring-offset-[#0B0F19]' : ''
                      }`}
                    >
                      {cell.num}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function PatternRoadmap({ recentDraws }: PatternRoadmapProps) {
  const [expanded, setExpanded] = useState(true);
  const [mode, setMode] = useState<RoadMode>('SPLIT');

  const { bsColumns, colorColumns, latest30, currentBsStreak, currentColorStreak, violetGap } =
    useMemo(() => {
      const valid = recentDraws
        .slice(0, 50)
        .map((d) => ({
          issueNumber: d.issueNumber,
          num: parseInt(d.number, 10),
        }))
        .filter((d) => !Number.isNaN(d.num));

      const chronological = [...valid].reverse();

      const bsCols = buildBigRoadColumns(chronological, (num) => ({
        key: isBigNum(num) ? 'A' : 'B',
        label: isBigNum(num) ? 'BIG' : 'SMALL',
      }));

      const colCols = buildBigRoadColumns(chronological, (num) => ({
        key: num % 2 === 1 ? 'A' : 'B',
        label: num % 2 === 1 ? 'GREEN' : 'RED',
      }));

      let bsStreakCount = 0;
      let bsStreakSide = '';
      if (valid.length > 0) {
        const firstBig = isBigNum(valid[0].num);
        bsStreakSide = firstBig ? 'BIG' : 'SMALL';
        for (const d of valid) {
          if (isBigNum(d.num) === firstBig) bsStreakCount += 1;
          else break;
        }
      }

      let colStreakCount = 0;
      let colStreakSide = '';
      if (valid.length > 0) {
        const firstGreen = valid[0].num % 2 === 1;
        colStreakSide = firstGreen ? 'GREEN' : 'RED';
        for (const d of valid) {
          if ((d.num % 2 === 1) === firstGreen) colStreakCount += 1;
          else break;
        }
      }

      const vIdx = valid.findIndex((d) => d.num === 0 || d.num === 5);

      return {
        bsColumns: bsCols,
        colorColumns: colCols,
        latest30: valid.slice(0, 30),
        currentBsStreak: bsStreakCount > 0 ? `${bsStreakSide} ×${bsStreakCount}` : '--',
        currentColorStreak: colStreakCount > 0 ? `${colStreakSide} ×${colStreakCount}` : '--',
        violetGap: vIdx === -1 ? valid.length : vIdx,
      };
    }, [recentDraws]);

  if (recentDraws.length === 0) return null;

  return (
    <section
      aria-labelledby="pattern-roadmap-heading"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] overflow-hidden"
    >
      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            className="inline-flex items-center gap-1.5 font-display text-sm font-bold text-slate-950 dark:text-white hover:text-amber-600 dark:hover:text-amber-400 transition-colors cursor-pointer"
          >
            <Grid3X3 className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            <span id="pattern-roadmap-heading">Pattern Roadmap</span>
            {expanded ? (
              <ChevronUp className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            )}
          </button>

          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
            ·
          </span>
          <span className="font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums">
            BS Streak:{' '}
            <strong className="text-slate-900 dark:text-slate-100">{currentBsStreak}</strong>
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
            ·
          </span>
          <span className="font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums">
            Color Streak:{' '}
            <strong className="text-slate-900 dark:text-slate-100">{currentColorStreak}</strong>
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
            ·
          </span>
          <span className="font-mono text-xs text-violet-700 dark:text-violet-300 tabular-nums">
            Violet Gap: <strong>{violetGap}</strong>
          </span>
        </div>

        {expanded && (
          <div
            role="group"
            aria-label="Roadmap view mode"
            className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800"
          >
            {(
              [
                { id: 'SPLIT', label: 'Dual Road' },
                { id: 'BS', label: 'Big/Small' },
                { id: 'COLOR', label: 'Red/Green' },
                { id: 'NUMBERS', label: '30D Strip' },
              ] as { id: RoadMode; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setMode(tab.id)}
                aria-pressed={mode === tab.id}
                className={`h-7 px-2.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  mode === tab.id
                    ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {expanded && (
        <div className="p-3.5">
          {mode === 'SPLIT' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <RoadGrid
                title="Big / Small Bead-Road (Last 50D)"
                columns={bsColumns}
                legendA="BIG (5–9)"
                legendB="SMALL (0–4)"
                colorA="bg-amber-600"
                colorB="bg-sky-600"
              />
              <RoadGrid
                title="Red / Green Bead-Road (Last 50D)"
                columns={colorColumns}
                legendA="GREEN (Odd)"
                legendB="RED (Even)"
                colorA="bg-emerald-600"
                colorB="bg-rose-600"
              />
            </div>
          )}

          {mode === 'BS' && (
            <RoadGrid
              title="Big / Small Bead-Road (Last 50D)"
              columns={bsColumns}
              legendA="BIG (5–9)"
              legendB="SMALL (0–4)"
              colorA="bg-amber-600"
              colorB="bg-sky-600"
            />
          )}

          {mode === 'COLOR' && (
            <RoadGrid
              title="Red / Green Bead-Road (Last 50D)"
              columns={colorColumns}
              legendA="GREEN (Odd)"
              legendB="RED (Even)"
              colorA="bg-emerald-600"
              colorB="bg-rose-600"
            />
          )}

          {mode === 'NUMBERS' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span>Latest 30 Draws (Left = Newest)</span>
                <span>Violet digits 0 &amp; 5 highlighted with ring</span>
              </div>
              <div className="grid grid-cols-6 sm:grid-cols-10 md:grid-cols-15 gap-1.5">
                {latest30.map((d) => {
                  const isBig = isBigNum(d.num);
                  const isGreen = d.num % 2 === 1;
                  const isViolet = d.num === 0 || d.num === 5;
                  return (
                    <div
                      key={d.issueNumber}
                      title={`#${d.issueNumber.slice(-5)} · #${d.num} · ${isBig ? 'BIG' : 'SMALL'} · ${isGreen ? 'GREEN' : 'RED'}`}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] px-1.5 py-1.5 text-center"
                    >
                      <div
                        className={`mx-auto h-6 w-6 rounded-full flex items-center justify-center font-mono text-xs font-bold text-white tabular-nums ${
                          isGreen ? 'bg-emerald-600' : 'bg-rose-600'
                        } ${isViolet ? 'ring-2 ring-violet-500' : ''}`}
                      >
                        {d.num}
                      </div>
                      <p className="mt-1 font-mono text-[9.5px] font-semibold text-slate-600 dark:text-slate-400 tabular-nums">
                        {isBig ? 'B' : 'S'} · {d.issueNumber.slice(-3)}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
