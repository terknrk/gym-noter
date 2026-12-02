'use client';

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertTriangle,
  BarChart3,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Dumbbell,
  History,
  Loader2,
  LogOut,
  Minus,
  Pencil,
  Trash2,
  TrendingDown,
  TrendingUp,
  Trophy,
  X,
} from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  deleteCompletedSession,
  fetchDashboard,
  fetchHistory,
  updateSet,
  updateSettings,
} from '@/lib/gymlog/api';
import type {
  DashboardData,
  ExerciseDailyStat,
  HistorySession,
  HistorySet,
  Settings,
} from '@/lib/gymlog/types';
import ConfirmDialog from './ConfirmDialog';

export type FinishResult = { prs: number; durationMinutes: number; totalSets: number };

type Metric = 'top' | 'e1rm' | 'volume';
type SaveStatus = 'saving' | 'saved' | 'error';
/** Only fields the user actually touched; untouched fields keep server values. */
type SetDraft = { kg?: string; reps?: string; rir?: string };

const METRIC_LABEL: Record<Metric, string> = { top: 'Top Set', e1rm: 'e1RM', volume: 'Volume' };

// ---------- pure helpers ----------

/** Parse YYYY-MM-DD as a LOCAL date (never ISO — avoids TZ drift). */
function parseDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y || 1970, (m || 1) - 1, d || 1);
}

function fmtDay(s: string): string {
  return parseDate(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** 72.5 -> "72.5", 76.0 -> "76" */
function fmtNum1(n: number): string {
  return String(parseFloat(n.toFixed(2)));
}

function baseVal(v: number | null): string {
  return v === null ? '' : String(parseFloat(String(v)));
}

/** Server-side truth for a set row, used to merge partial drafts on save. */
function findSetRow(
  sessions: HistorySession[],
  setId: string
): { weight: number; reps: number; rir: number | null } | null {
  for (const s of sessions) {
    for (const ex of s.exercises) {
      for (const l of ex.setLogs) {
        if (l.id === setId) return { weight: l.weight, reps: l.reps, rir: l.rir };
      }
    }
  }
  return null;
}

function niceDomain(values: number[]): [number, number] {
  if (values.length === 0) return [0, 10];
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (min === max) {
    const pad = Math.max(1, Math.abs(max) * 0.15);
    return [Math.max(0, min - pad), max + pad];
  }
  const span = max - min;
  return [Math.max(0, min - span * 0.12), max + span * 0.1];
}

function niceTicks(d0: number, d1: number, count = 4): number[] {
  const span = d1 - d0;
  if (!(span > 0)) return [d0];
  const raw = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  const ticks: number[] = [];
  const start = Math.ceil(d0 / step) * step;
  for (let v = start; v <= d1 + 1e-9; v += step) {
    ticks.push(Math.round(v * 100) / 100);
  }
  return ticks.length ? ticks : [d0, d1];
}

function fmtTick(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1000) return `${parseFloat((v / 1000).toFixed(1))}k`;
  return String(parseFloat(v.toFixed(2)));
}

/** Catmull-Rom style cubic bezier through all points, control-Y clamped to the plot area. */
function smoothPath(
  pts: { x: number; y: number }[],
  yMin: number,
  yMax: number
): string {
  if (pts.length < 2) return '';
  const cl = (y: number) => Math.max(yMin - 6, Math.min(yMax + 6, y));
  let d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  const t = 0.18;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const c1x = p1.x + (p2.x - p0.x) * t;
    const c1y = cl(p1.y + (p2.y - p0.y) * t);
    const c2x = p2.x - (p3.x - p1.x) * t;
    const c2y = cl(p2.y - (p3.y - p1.y) * t);
    d += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

type ChartPoint = { date: string; value: number; stat: ExerciseDailyStat };

// ---------- progress chart ----------

function ProgressChart({ points, metric }: { points: ChartPoint[]; metric: Metric }) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [w, setW] = useState(0);
  // Active dot stored as { date, metric } and resolved during render — switching
  // the metric or changing the data automatically deselects (no effect needed).
  const [activeSel, setActiveSel] = useState<{ date: string; metric: Metric } | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => setW(el.clientWidth || 320);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const H = 190;
  const pad = { top: 18, right: 16, bottom: 28, left: 40 };

  if (points.length === 0) {
    return (
      <div className="flex h-[190px] flex-col items-center justify-center rounded-2xl border border-dashed border-[#222222]/15 bg-[#FFF3E2]/60 px-4 text-center">
        <Dumbbell className="h-6 w-6 text-[#FBAB57]" />
        <p className="mt-2 text-[11px] font-semibold leading-relaxed text-[#222222]/55">
          No completed sets logged for this exercise yet.
        </p>
      </div>
    );
  }

  const width = w || 320;
  const innerW = Math.max(10, width - pad.left - pad.right);
  const innerH = H - pad.top - pad.bottom;
  const n = points.length;

  const [d0, d1] = niceDomain(points.map((p) => p.value));
  const ticks = niceTicks(d0, d1, 4);
  const xOf = (i: number) => (n === 1 ? pad.left + innerW / 2 : pad.left + (i / (n - 1)) * innerW);
  const yOf = (v: number) => pad.top + innerH - ((v - d0) / (d1 - d0 || 1)) * innerH;
  const pts = points.map((p, i) => ({ ...p, x: xOf(i), y: yOf(p.value) }));

  const baseline = pad.top + innerH;
  const linePath = smoothPath(pts, pad.top, baseline);
  const areaPath =
    n > 1
      ? `${linePath} L ${pts[n - 1].x.toFixed(2)} ${baseline} L ${pts[0].x.toFixed(2)} ${baseline} Z`
      : '';

  const xLabelIdx =
    n <= 7
      ? pts.map((_, i) => i)
      : Array.from(new Set([0, Math.round((n - 1) / 3), Math.round(((n - 1) * 2) / 3), n - 1]));

  const activeIdx =
    activeSel && activeSel.metric === metric
      ? pts.findIndex((p) => p.date === activeSel.date)
      : -1;
  const ap = activeIdx >= 0 ? pts[activeIdx] : null;
  const tipX = ap ? Math.min(width - 74, Math.max(74, ap.x)) : 0;
  const tipAbove = ap ? ap.y > 78 : true;

  return (
    <div
      ref={wrapRef}
      className="relative select-none"
      onClick={() => setActiveSel(null)}
      role="img"
      aria-label={`${METRIC_LABEL[metric]} progress chart with ${n} session${n === 1 ? '' : 's'}`}
    >
      <svg width="100%" height={H} viewBox={`0 0 ${width} ${H}`} className="block overflow-visible">
        <defs>
          <linearGradient id="gymChartFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#FBAB57" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#FBAB57" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {ticks.map((t) => {
          const y = yOf(t);
          return (
            <g key={`tick-${t}`}>
              <line
                x1={pad.left}
                x2={width - pad.right}
                y1={y}
                y2={y}
                stroke="#222222"
                strokeOpacity={0.07}
                strokeDasharray="3 4"
              />
              <text
                x={pad.left - 6}
                y={y + 3}
                textAnchor="end"
                fontSize="9.5"
                fontWeight="700"
                fill="#222222"
                fillOpacity={0.45}
              >
                {fmtTick(t)}
              </text>
            </g>
          );
        })}

        <line x1={pad.left} x2={width - pad.right} y1={baseline} y2={baseline} stroke="#222222" strokeOpacity={0.12} />

        {areaPath && <path d={areaPath} fill="url(#gymChartFill)" />}
        {linePath && (
          <path
            d={linePath}
            fill="none"
            stroke="#FBAB57"
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {xLabelIdx.map((i) => (
          <text
            key={`x-${i}`}
            x={pts[i].x}
            y={H - 8}
            textAnchor="middle"
            fontSize="9.5"
            fontWeight="600"
            fill="#222222"
            fillOpacity={0.45}
          >
            {fmtDay(points[i].date)}
          </text>
        ))}

        {pts.map((p, i) => (
          <g
            key={`dot-${p.date}-${i}`}
            className="cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              setActiveSel(i === activeIdx ? null : { date: p.date, metric });
            }}
          >
            <circle cx={p.x} cy={p.y} r={14} fill="transparent" />
            <circle
              cx={p.x}
              cy={p.y}
              r={i === activeIdx ? 6 : 4.2}
              fill={i === activeIdx ? '#FBAB57' : '#FFF3E2'}
              stroke="#FBAB57"
              strokeWidth={2.2}
              className="pointer-events-none"
            />
          </g>
        ))}
      </svg>

      {ap && (
        <div
          className="pointer-events-none absolute z-10 min-w-[150px] rounded-xl bg-[#222222] px-3 py-2 text-[#FFF3E2] shadow-xl"
          style={{
            left: tipX,
            top: tipAbove ? ap.y - 10 : ap.y + 14,
            transform: tipAbove ? 'translate(-50%, -100%)' : 'translate(-50%, 0)',
          }}
        >
          <p className="text-[10px] font-bold text-[#FEC674]">{fmtDay(ap.date)}</p>
          {metric === 'top' && (
            <p className="mt-0.5 whitespace-nowrap text-[12px] font-bold tabular-nums">
              {fmtNum1(ap.stat.topSetWeight)}kg × {ap.stat.topSetReps} @ RIR {ap.stat.topSetRir ?? '—'}
            </p>
          )}
          {metric === 'e1rm' && (
            <p className="mt-0.5 whitespace-nowrap text-[12px] font-bold tabular-nums">
              e1RM {fmtNum1(ap.stat.maxE1rm)}kg
            </p>
          )}
          {metric === 'volume' && (
            <p className="mt-0.5 whitespace-nowrap text-[12px] font-bold tabular-nums">
              {Math.round(ap.stat.totalVolume).toLocaleString('en-US')}kg total volume
            </p>
          )}
          <p className="mt-0.5 text-[10px] text-[#FFF3E2]/65">
            {ap.stat.completedSets} set{ap.stat.completedSets === 1 ? '' : 's'}
            {ap.stat.hasPr ? ' · PR session' : ''}
          </p>
        </div>
      )}
    </div>
  );
}

// ---------- history card ----------

function HistoryCard({
  session,
  expanded,
  flash,
  statusMap,
  drafts,
  onToggle,
  onDelete,
  onSetField,
}: {
  session: HistorySession;
  expanded: boolean;
  flash: SaveStatus | undefined;
  statusMap: Record<string, SaveStatus>;
  drafts: Record<string, SetDraft>;
  onToggle: () => void;
  onDelete: () => void;
  onSetField: (sessionId: string, setId: string, field: keyof SetDraft, raw: string) => void;
}) {
  const d = parseDate(session.workoutDate);
  const month = d.toLocaleDateString('en-US', { month: 'short' }).toUpperCase();
  const day = d.getDate();
  const inputBase =
    'w-full rounded-lg border bg-white py-1.5 text-center text-xs font-bold text-[#222222] focus:outline-none';

  return (
    <div className="overflow-hidden rounded-2xl border border-[#222222]/12 bg-white/95 shadow-xs">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="flex w-full items-center gap-3 p-3.5 text-left transition hover:bg-[#FEC674]/20 cursor-pointer"
      >
        <div className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl bg-[#222222] text-[#FEC674]">
          <span className="text-[8px] font-bold tracking-widest">{month}</span>
          <span className="text-base font-bold leading-none">{day}</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p className="truncate text-sm font-bold text-[#222222]">{session.programName}</p>
            {session.hasPr && (
              <span className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-[#FBAB57] bg-[#FBAB57]/20 px-1.5 py-0.5 text-[9px] font-bold text-[#222222]">
                <Trophy className="h-2.5 w-2.5" />
                PR
              </span>
            )}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums text-[#222222]/55">
            <span>{session.completedSets} sets</span>
            {session.durationMinutes != null && <span>· {session.durationMinutes} min</span>}
            {session.bestSet && (
              <span className="inline-flex items-center gap-1 rounded bg-[#FEC674]/40 px-1.5 py-0.5 text-[10px] font-bold text-[#222222]">
                Top: {fmtNum1(session.bestSet.weight)}kg × {session.bestSet.reps}
              </span>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {flash === 'saving' && <span className="text-[10px] font-bold text-[#222222]/50">Saving…</span>}
          {flash === 'saved' && (
            <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-[#222222]/60">
              <Check className="h-3 w-3 text-[#FBAB57]" />
              Saved
            </span>
          )}
          {flash === 'error' && <span className="text-[10px] font-bold text-red-600">Save failed</span>}
          {expanded ? (
            <ChevronUp className="h-4 w-4 text-[#222222]/45" />
          ) : (
            <ChevronDown className="h-4 w-4 text-[#222222]/45" />
          )}
        </div>
      </button>

      {expanded && (
        <div className="space-y-3.5 border-t border-[#222222]/10 px-3.5 pb-3.5 pt-3">
          {session.exercises.length === 0 && (
            <p className="text-[11px] text-[#222222]/50">No exercises recorded.</p>
          )}
          {session.exercises.map((ex) => (
            <div key={ex.id}>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <p className="truncate text-xs font-bold text-[#222222]">{ex.exerciseName}</p>
                <span className="shrink-0 rounded-md bg-[#FBAB57]/20 px-1.5 py-0.5 text-[9px] font-bold text-[#222222]/70">
                  {ex.muscleGroup}
                </span>
              </div>
              <div className="grid grid-cols-[30px_1fr_1fr_1fr] gap-x-1.5 gap-y-1">
                <span />
                <span className="text-center text-[9px] font-bold tracking-wide text-[#222222]/45">KG</span>
                <span className="text-center text-[9px] font-bold tracking-wide text-[#222222]/45">REPS</span>
                <span className="text-center text-[9px] font-bold tracking-wide text-[#222222]/45">RIR</span>
                {ex.setLogs.map((l: HistorySet) => {
                  const draft = drafts[l.id];
                  const st = statusMap[l.id];
                  const border = st === 'saving' ? 'border-[#FBAB57]' : 'border-[#222222]/15 focus:border-[#FBAB57]';
                  return (
                    <Fragment key={l.id}>
                      <span
                        className={`flex h-7 items-center justify-center rounded-lg text-[10px] font-bold ${
                          l.isCompleted ? 'bg-[#FFF3E2] text-[#222222]/70' : 'bg-[#FFF3E2]/50 text-[#222222]/35'
                        }`}
                        title={l.isCompleted ? `Set ${l.setNumber}` : `Set ${l.setNumber} (not completed)`}
                      >
                        {l.isPr ? <Trophy className="h-3 w-3 text-[#FBAB57]" /> : l.setNumber}
                      </span>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={draft?.kg ?? baseVal(l.weight)}
                        onChange={(e) => onSetField(session.id, l.id, 'kg', e.target.value)}
                        aria-label={`${ex.exerciseName} set ${l.setNumber} weight`}
                        className={`${inputBase} ${border} ${l.isCompleted ? '' : 'opacity-60'}`}
                      />
                      <input
                        type="text"
                        inputMode="numeric"
                        value={draft?.reps ?? baseVal(l.reps)}
                        onChange={(e) => onSetField(session.id, l.id, 'reps', e.target.value)}
                        aria-label={`${ex.exerciseName} set ${l.setNumber} reps`}
                        className={`${inputBase} ${border} ${l.isCompleted ? '' : 'opacity-60'}`}
                      />
                      <input
                        type="text"
                        inputMode="numeric"
                        value={draft?.rir ?? baseVal(l.rir)}
                        onChange={(e) => onSetField(session.id, l.id, 'rir', e.target.value)}
                        aria-label={`${ex.exerciseName} set ${l.setNumber} RIR`}
                        placeholder="—"
                        className={`${inputBase} ${border} ${l.isCompleted ? '' : 'opacity-60'}`}
                      />
                    </Fragment>
                  );
                })}
              </div>
            </div>
          ))}

          <button
            type="button"
            onClick={onDelete}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#222222]/12 py-2 text-[11px] font-bold text-[#222222]/55 transition hover:border-red-300 hover:bg-red-50 hover:text-red-600 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete session
          </button>
        </div>
      )}
    </div>
  );
}

// ---------- main tab ----------

export default function DashboardTab({
  userId,
  refreshKey,
  finishResult,
  onDismissFinishBanner,
  onSettingsChange,
  onSignOut,
}: {
  userId: string;
  refreshKey: number;
  finishResult: FinishResult | null;
  onDismissFinishBanner: () => void;
  onSettingsChange?: (patch: Partial<Settings>) => void;
  onSignOut: () => void;
}) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [history, setHistory] = useState<HistorySession[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const loadedRef = useRef(false);

  // chart state
  const [selected, setSelected] = useState<string | null>(null);
  const [metric, setMetric] = useState<Metric>('top');

  // weekly target editor
  const [targetOpen, setTargetOpen] = useState(false);
  const [targetDraft, setTargetDraft] = useState('4');

  // history state
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [drafts, setDrafts] = useState<Record<string, SetDraft>>({});
  const draftsRef = useRef<Record<string, SetDraft>>({});
  const historyRef = useRef<HistorySession[]>([]);
  const [statusMap, setStatusMap] = useState<Record<string, SaveStatus>>({});
  const [sessionFlash, setSessionFlash] = useState<Record<string, SaveStatus>>({});
  const saveTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const flashTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const [confirmDelete, setConfirmDelete] = useState<HistorySession | null>(null);
  const [deleting, setDeleting] = useState(false);

  // data loading (quiet refetch keeps UI stable after edits)
  useEffect(() => {
    let alive = true;
    const quiet = loadedRef.current;
    if (!quiet) {
      setLoading(true);
      setErr(null);
    }
    Promise.all([fetchDashboard(userId), fetchHistory(userId)])
      .then(([d, h]) => {
        if (!alive) return;
        setData(d);
        setHistory(h);
        loadedRef.current = true;
      })
      .catch((e) => {
        console.error(e);
        if (alive && !loadedRef.current) {
          setErr(e instanceof Error ? e.message : 'Failed to load dashboard.');
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [userId, refreshKey, reload]);

  // clear pending timers on unmount
  useEffect(() => {
    const save = saveTimers.current;
    const fl = flashTimers.current;
    return () => {
      save.forEach((t) => clearTimeout(t));
      fl.forEach((t) => clearTimeout(t));
    };
  }, []);

  // prune drafts / statuses that no longer match server rows
  useEffect(() => {
    historyRef.current = history;
    const ids = new Set<string>();
    for (const s of history) {
      for (const ex of s.exercises) {
        for (const l of ex.setLogs) ids.add(l.id);
      }
    }
    draftsRef.current = Object.fromEntries(
      Object.entries(draftsRef.current).filter(([k]) => ids.has(k))
    );
    setDrafts(draftsRef.current);
    setStatusMap((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => ids.has(k))));
  }, [history]);

  // distinct exercise list, most recently trained first
  const exerciseNames = useMemo(() => {
    const order: string[] = [];
    const seen = new Set<string>();
    const stats = data?.exerciseStats ?? [];
    for (let i = stats.length - 1; i >= 0; i--) {
      const name = stats[i].exerciseName;
      const k = name.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        order.push(name);
      }
    }
    return order;
  }, [data]);

  useEffect(() => {
    if (exerciseNames.length === 0) {
      setSelected(null);
      return;
    }
    if (!selected || !exerciseNames.some((x) => x.toLowerCase() === selected.toLowerCase())) {
      setSelected(exerciseNames[0]);
    }
  }, [exerciseNames, selected]);

  const points = useMemo<ChartPoint[]>(() => {
    if (!selected) return [];
    const k = selected.toLowerCase();
    return (data?.exerciseStats ?? [])
      .filter((s) => s.exerciseName.toLowerCase() === k && s.completedSets > 0)
      .sort((a, b) => a.workoutDate.localeCompare(b.workoutDate))
      .slice(-14)
      .map((s) => ({
        date: s.workoutDate,
        value:
          metric === 'top'
            ? s.topSetWeight
            : metric === 'e1rm'
              ? s.maxE1rm
              : s.totalVolume,
        stat: s,
      }));
  }, [data, selected, metric]);

  const chartStatus = useMemo(() => {
    if (points.length === 0) return null;
    const latest = points[points.length - 1].stat;
    const upper = selected
      ? ((data?.repTargets ?? {})[selected.trim().toLowerCase()] ?? null)
      : null;
    if (upper != null && latest.topSetReps >= upper) {
      return {
        tone: 'ready' as const,
        label: 'Ready to progress',
        title: `${latest.topSetReps} reps ≥ target of ${upper} — time to add weight`,
      };
    }
    if (points.length > 1) {
      const delta =
        Math.round((points[points.length - 1].value - points[points.length - 2].value) * 100) / 100;
      const sign = delta >= 0 ? '+' : '';
      const name = METRIC_LABEL[metric];
      return {
        tone: delta >= 0 ? ('up' as const) : ('down' as const),
        label: `${name} ${sign}${fmtNum1(delta)}kg`,
        title: 'vs previous session',
      };
    }
    return {
      tone: 'flat' as const,
      label: '1 session logged',
      title: 'Keep logging to see the trend',
    };
  }, [points, metric, selected, data]);

  // ---------- set editing ----------

  const flash = useCallback((sessionId: string, st: SaveStatus) => {
    setSessionFlash((prev) => ({ ...prev, [sessionId]: st }));
    const prevT = flashTimers.current.get(sessionId);
    if (prevT) clearTimeout(prevT);
    flashTimers.current.set(
      sessionId,
      setTimeout(() => {
        setSessionFlash((prev) => {
          const next = { ...prev };
          delete next[sessionId];
          return next;
        });
        flashTimers.current.delete(sessionId);
      }, st === 'error' ? 3000 : 1800)
    );
  }, []);

  const doSave = useCallback(
    async (sessionId: string, setId: string) => {
      const d = draftsRef.current[setId];
      const server = findSetRow(historyRef.current, setId);
      if (!d || !server) return;
      const kgRaw = d.kg?.trim();
      const repsRaw = d.reps?.trim();
      const rirRaw = d.rir?.trim();
      // untouched fields fall back to the server values — never blank out data
      const weight =
        kgRaw === undefined || kgRaw === ''
          ? server.weight
          : Math.max(0, parseFloat(kgRaw) || 0);
      const reps =
        repsRaw === undefined || repsRaw === ''
          ? server.reps
          : Math.max(0, Math.round(Number(repsRaw) || 0));
      const rir =
        rirRaw === undefined
          ? server.rir
          : rirRaw === ''
            ? null
            : Math.max(0, Math.min(10, Math.round(Number(rirRaw) || 0)));
      setStatusMap((prev) => ({ ...prev, [setId]: 'saving' }));
      try {
        await updateSet(setId, { weight, reps, rir });
        setStatusMap((prev) => ({ ...prev, [setId]: 'saved' }));
        flash(sessionId, 'saved');
        setReload((k) => k + 1); // refresh dashboard analytics + history quietly
      } catch (e) {
        console.error(e);
        setStatusMap((prev) => ({ ...prev, [setId]: 'error' }));
        flash(sessionId, 'error');
      }
    },
    [flash]
  );

  const scheduleSave = useCallback(
    (sessionId: string, setId: string) => {
      const t = saveTimers.current.get(setId);
      if (t) clearTimeout(t);
      saveTimers.current.set(
        setId,
        setTimeout(() => {
          saveTimers.current.delete(setId);
          void doSave(sessionId, setId);
        }, 500)
      );
    },
    [doSave]
  );

  const handleSetField = useCallback(
    (sessionId: string, setId: string, field: keyof SetDraft, raw: string) => {
      const cur = draftsRef.current[setId];
      const next: SetDraft = { ...cur, [field]: raw };
      draftsRef.current = { ...draftsRef.current, [setId]: next };
      setDrafts(draftsRef.current);
      scheduleSave(sessionId, setId);
    },
    [scheduleSave]
  );

  const toggleExpanded = useCallback((id: string) => {
    setExpandedIds((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }, []);

  const handleDelete = useCallback(async () => {
    if (!confirmDelete) return;
    setDeleting(true);
    const id = confirmDelete.id;
    try {
      await deleteCompletedSession(id);
      setHistory((prev) => prev.filter((s) => s.id !== id));
      setExpandedIds((prev) => {
        const n = new Set(prev);
        n.delete(id);
        return n;
      });
      setConfirmDelete(null);
      setReload((k) => k + 1);
    } catch (e) {
      console.error(e);
    } finally {
      setDeleting(false);
    }
  }, [confirmDelete]);

  // ---------- weekly target ----------

  const openTargetEdit = useCallback(() => {
    setTargetDraft(String(data?.weeklyTarget ?? 4));
    setTargetOpen(true);
  }, [data]);

  const saveTarget = useCallback(() => {
    const n = Math.max(1, Math.min(14, Math.round(Number(targetDraft) || 0)));
    if (!n) {
      setTargetOpen(false);
      return;
    }
    setData((prev) => (prev ? { ...prev, weeklyTarget: n } : prev));
    if (onSettingsChange) onSettingsChange({ weeklySessionTarget: n });
    else void updateSettings(userId, { weeklySessionTarget: n }).catch(console.error);
    setTargetOpen(false);
  }, [targetDraft, onSettingsChange, userId]);

  // ---------- render ----------

  if (err && !data) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 pb-28">
        <AlertTriangle className="h-7 w-7 text-[#FBAB57]" />
        <p className="text-center text-sm font-semibold text-[#222222]/70">{err}</p>
        <button
          type="button"
          onClick={() => {
            setErr(null);
            setReload((k) => k + 1);
          }}
          className="rounded-xl bg-[#222222] px-4 py-2 text-xs font-bold text-[#FEC674] transition hover:bg-[#222222]/85 cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  if (loading && !data) {
    return (
      <div className="flex-1 space-y-4 overflow-y-auto px-4 pb-28 pt-2" aria-busy="true" aria-label="Loading dashboard">
        <div className="flex items-center justify-between">
          <div className="h-7 w-36 animate-pulse rounded-lg bg-[#FEC674]/40" />
          <div className="h-8 w-28 animate-pulse rounded-full bg-[#FEC674]/40" />
        </div>
        <div className="grid grid-cols-3 gap-2.5">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-[88px] animate-pulse rounded-2xl bg-[#FEC674]/40" />
          ))}
        </div>
        <div className="h-80 animate-pulse rounded-2xl bg-[#FEC674]/40" />
        <div className="h-44 animate-pulse rounded-2xl bg-[#FEC674]/40" />
        <div className="h-24 animate-pulse rounded-2xl bg-[#FEC674]/40" />
      </div>
    );
  }

  if (!data) return null;

  const delta = data.setsDelta;
  const maxMuscle = Math.max(1, ...data.muscleVolume.map((m) => m.completedSets));

  return (
    <div className="flex-1 space-y-4 overflow-y-auto px-4 pb-28 pt-2">
      {/* Header */}
      <div className="flex items-center justify-between">
        <h1 className="text-[28px] font-bold tracking-tight text-[#222222]">Dashboard</h1>
        <div className="flex items-center gap-2">
          <div
            className="inline-flex items-center gap-1.5 rounded-full border border-[#222222]/12 bg-white/90 px-3 py-1.5 text-xs font-bold tabular-nums text-[#222222]"
            title={`Week of ${fmtDay(data.weekStart)} – ${fmtDay(data.weekEnd)} (Mon–Sun, local time)`}
          >
            <Calendar className="h-3.5 w-3.5 text-[#FBAB57]" />
            <span>{data.weekLabel}</span>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#222222]/12 bg-white/90 text-[#222222]/55 transition hover:bg-[#FEC674]/30 hover:text-[#222222] cursor-pointer"
            title="Sign out"
            aria-label="Sign out"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Post-finish banner */}
      {finishResult && (
        <div className="flex items-start justify-between gap-3 rounded-2xl border border-[#222222] bg-[#222222] p-3.5 text-[#FFF3E2] shadow-sm">
          <div className="flex min-w-0 items-start gap-2.5">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#FBAB57]" />
            <div className="min-w-0">
              <p className="text-sm font-bold">Workout complete — nice work.</p>
              <p className="mt-0.5 text-[11px] tabular-nums text-[#FFF3E2]/70">
                {finishResult.durationMinutes} min · {finishResult.totalSets} sets
                {finishResult.prs > 0 && (
                  <span className="ml-1.5 rounded-md border border-[#FBAB57] bg-[#FBAB57]/20 px-1.5 py-0.5 font-bold text-[#FEC674]">
                    {finishResult.prs} new {finishResult.prs === 1 ? 'PR' : 'PRs'}
                  </span>
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onDismissFinishBanner}
            className="shrink-0 rounded-lg p-1 text-[#FFF3E2]/60 transition hover:text-[#FFF3E2] cursor-pointer"
            aria-label="Dismiss"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* 3-Column KPI strip */}
      <div className="grid grid-cols-3 gap-2.5 tabular-nums">
        <button
          type="button"
          onClick={openTargetEdit}
          title="Tap to edit weekly session target"
          aria-label={`Sessions this week: ${data.sessionsDone} of ${data.weeklyTarget}. Tap to edit weekly target.`}
          className="flex flex-col justify-between rounded-2xl border border-[#222222]/12 bg-white/90 p-3 text-left shadow-xs transition hover:border-[#FBAB57] cursor-pointer"
        >
          <div className="flex w-full items-center justify-between">
            <span className="text-[11px] font-semibold text-[#222222]/60">Sessions</span>
            <Pencil className="h-3 w-3 text-[#FBAB57]" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-1">
            <span className="text-xl font-bold text-[#222222]">{data.sessionsDone}</span>
            <span className="text-xs font-semibold text-[#222222]/45">/ {data.weeklyTarget}</span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#FFF3E2]">
            <div
              className="h-full rounded-full bg-[#FBAB57] transition-all duration-300"
              style={{
                width: `${Math.min(100, Math.round((data.sessionsDone / Math.max(1, data.weeklyTarget)) * 100))}%`,
              }}
            />
          </div>
        </button>

        <div className="flex flex-col justify-between rounded-2xl border border-[#222222]/12 bg-white/90 p-3 shadow-xs">
          <span className="text-[11px] font-semibold text-[#222222]/60">Total Sets</span>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="text-xl font-bold text-[#222222]">{data.totalSets}</span>
            <span className="text-[10px] font-semibold text-[#222222]/40">
              vs {data.lastWeekSets}
            </span>
          </div>
          <span
            className={`mt-1.5 inline-flex w-fit items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold ${
              delta > 0
                ? 'bg-[#FBAB57]/25 text-[#222222]'
                : delta < 0
                  ? 'bg-[#222222]/8 text-[#222222]/60'
                  : 'bg-[#222222]/8 text-[#222222]/55'
            }`}
            title={`${delta > 0 ? '+' : ''}${delta} sets vs last week (${data.lastWeekSets})`}
          >
            {delta > 0 ? (
              <TrendingUp className="h-3 w-3 text-[#FBAB57]" />
            ) : delta < 0 ? (
              <TrendingDown className="h-3 w-3" />
            ) : (
              <Minus className="h-3 w-3" />
            )}
            {delta > 0 ? `+${delta}` : delta} vs last week
          </span>
        </div>

        <div className="flex flex-col justify-between rounded-2xl border border-[#222222] bg-[#222222] p-3 text-[#FFF3E2] shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-[#FEC674]">New PRs</span>
            <Trophy className="h-3.5 w-3.5 text-[#FBAB57]" />
          </div>
          <div className="mt-1.5">
            <span className="text-xl font-bold text-[#FBAB57]">{data.newPrs}</span>
          </div>
          <span className="mt-1.5 truncate text-[10px] font-medium text-[#FFF3E2]/70">
            {data.prPrograms || 'No PRs yet'}
          </span>
        </div>
      </div>

      {/* Exercise Progress chart card */}
      <div className="rounded-2xl border border-[#222222]/12 bg-white/90 p-4 shadow-xs">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-[#FBAB57]" />
            <h2 className="text-sm font-bold text-[#222222]">Exercise Progress</h2>
          </div>
          {chartStatus && (
            <span
              title={chartStatus.title}
              className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-[10px] font-bold tabular-nums ${
                chartStatus.tone === 'ready'
                  ? 'bg-[#222222] text-[#FBAB57]'
                  : chartStatus.tone === 'up'
                    ? 'border border-[#FBAB57]/60 bg-[#FBAB57]/25 text-[#222222]'
                    : 'bg-[#222222]/8 text-[#222222]/60'
              }`}
            >
              {chartStatus.tone === 'down' ? (
                <TrendingDown className="h-3 w-3" />
              ) : chartStatus.tone === 'flat' ? (
                <Minus className="h-3 w-3" />
              ) : (
                <TrendingUp className="h-3 w-3" />
              )}
              {chartStatus.label}
            </span>
          )}
        </div>

        {exerciseNames.length === 0 ? (
          <div className="flex h-[150px] flex-col items-center justify-center rounded-2xl border border-dashed border-[#222222]/15 bg-[#FFF3E2]/60 px-4 text-center">
            <Dumbbell className="h-6 w-6 text-[#FBAB57]" />
            <p className="mt-2 text-[11px] font-semibold leading-relaxed text-[#222222]/55">
              Log your first workout to unlock progress charts.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {selected === null ? (
              <div className="h-9 w-full animate-pulse rounded-xl border border-[#222222]/12 bg-white/60" aria-hidden="true" />
            ) : (
              <Select value={selected} onValueChange={(v) => setSelected(v)}>
                <SelectTrigger
                  className="h-9 w-full cursor-pointer rounded-xl border-[#222222]/12 bg-white text-xs font-bold text-[#222222] focus:ring-[#FBAB57]"
                  aria-label="Choose exercise"
                >
                  <SelectValue placeholder="Choose exercise" />
                </SelectTrigger>
                <SelectContent className="rounded-xl border-[#222222]/12 bg-white">
                  {exerciseNames.map((n) => (
                    <SelectItem key={n} value={n} className="text-xs font-semibold">
                      {n}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            <div
              className="grid grid-cols-3 gap-1 rounded-xl border border-[#222222]/12 bg-[#FFF3E2] p-1"
              role="tablist"
              aria-label="Chart metric"
            >
              {(['top', 'e1rm', 'volume'] as Metric[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="tab"
                  aria-selected={metric === m}
                  onClick={() => setMetric(m)}
                  className={`rounded-lg py-1.5 text-[11px] font-bold transition cursor-pointer ${
                    metric === m
                      ? 'bg-[#222222] text-[#FBAB57]'
                      : 'text-[#222222]/55 hover:text-[#222222]'
                  }`}
                >
                  {METRIC_LABEL[m]}
                </button>
              ))}
            </div>

            <ProgressChart points={points} metric={metric} />

            <p className="text-center text-[10px] font-semibold text-[#222222]/45">
              Last {points.length} session{points.length === 1 ? '' : 's'} · tap a dot for details
            </p>
          </div>
        )}
      </div>

      {/* Weekly direct sets by muscle */}
      <div className="rounded-2xl border border-[#222222]/12 bg-white/90 p-4 shadow-xs">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-bold text-[#222222]">Weekly Sets by Muscle</h2>
          <span className="text-[10px] font-semibold tabular-nums text-[#222222]/55">
            {data.totalSets} total
          </span>
        </div>
        {data.muscleVolume.length === 0 ? (
          <p className="text-[11px] leading-relaxed text-[#222222]/55">
            No sets logged this week yet — complete a workout to fill this in.
          </p>
        ) : (
          <div className="space-y-2.5">
            {data.muscleVolume.map((m) => {
              const pct = Math.max(8, Math.round((m.completedSets / maxMuscle) * 100));
              return (
                <div key={m.muscleGroup}>
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <span className="font-bold text-[#222222]">{m.muscleGroup}</span>
                    <span className="font-semibold tabular-nums text-[#222222]/55">
                      {m.completedSets} sets
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full border border-[#222222]/10 bg-[#FFF3E2]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#FEC674] to-[#FBAB57] transition-all duration-300"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Recent workout history */}
      <div className="rounded-2xl border border-[#222222]/12 bg-white/90 p-4 shadow-xs">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-[#FBAB57]" />
            <h2 className="text-sm font-bold text-[#222222]">Recent Workouts</h2>
          </div>
          <span className="text-[10px] font-semibold tabular-nums text-[#222222]/55">
            {history.length} saved
          </span>
        </div>
        {history.length === 0 ? (
          <p className="text-[11px] leading-relaxed text-[#222222]/55">
            No completed workouts yet — finish a session and it lands here with full editing.
          </p>
        ) : (
          <div className="max-h-[620px] space-y-2.5 overflow-y-auto pr-0.5">
            {history.map((s) => (
              <HistoryCard
                key={s.id}
                session={s}
                expanded={expandedIds.has(s.id)}
                flash={sessionFlash[s.id]}
                statusMap={statusMap}
                drafts={drafts}
                onToggle={() => toggleExpanded(s.id)}
                onDelete={() => setConfirmDelete(s)}
                onSetField={handleSetField}
              />
            ))}
          </div>
        )}
      </div>

      {/* Weekly target dialog */}
      {targetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#222222]/75 p-4 backdrop-blur-sm"
          onClick={() => setTargetOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Edit weekly session target"
            className="w-full max-w-xs rounded-3xl border border-[#222222]/20 bg-[#FFF3E2] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-base font-bold text-[#222222]">Weekly session target</h2>
            <p className="mt-1 text-xs leading-relaxed text-[#222222]/65">
              Completed sessions you aim for each week (Mon–Sun).
            </p>
            <div className="mt-4 flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => setTargetDraft(String(Math.max(1, (Number(targetDraft) || 1) - 1)))}
                className="h-10 w-10 rounded-xl border border-[#222222]/15 bg-white text-lg font-bold text-[#222222] transition hover:bg-[#FEC674]/30 cursor-pointer"
                aria-label="Decrease target"
              >
                −
              </button>
              <input
                type="text"
                inputMode="numeric"
                value={targetDraft}
                onChange={(e) => setTargetDraft(e.target.value.replace(/[^\d]/g, ''))}
                aria-label="Weekly session target"
                className="h-10 w-16 rounded-xl border border-[#222222]/15 bg-white text-center text-lg font-bold text-[#222222] focus:border-[#FBAB57] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setTargetDraft(String(Math.min(14, (Number(targetDraft) || 0) + 1)))}
                className="h-10 w-10 rounded-xl border border-[#222222]/15 bg-white text-lg font-bold text-[#222222] transition hover:bg-[#FEC674]/30 cursor-pointer"
                aria-label="Increase target"
              >
                +
              </button>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setTargetOpen(false)}
                className="rounded-xl border border-[#222222]/15 bg-white py-2.5 text-xs font-bold text-[#222222] transition hover:bg-[#FEC674]/30 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={saveTarget}
                className="rounded-xl bg-[#222222] py-2.5 text-xs font-bold text-[#FEC674] transition hover:bg-[#222222]/85 active:scale-[0.98] cursor-pointer"
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete confirmation */}
      <ConfirmDialog
        open={confirmDelete !== null}
        title="Delete this session?"
        message={
          confirmDelete
            ? `${confirmDelete.programName} on ${fmtDay(confirmDelete.workoutDate)} and all of its set logs will be permanently removed.`
            : ''
        }
        confirmLabel="Delete session"
        loading={deleting}
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
}
