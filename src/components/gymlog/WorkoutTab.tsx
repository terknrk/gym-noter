'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  Check,
  Copy,
  FileText,
  LogOut,
  Minus,
  Pencil,
  Play,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  addSessionExercise,
  addSet,
  deleteSet,
  fetchActiveSession,
  removeSessionExercise,
  updateSessionExerciseRemark,
  updateSessionRemark,
  updateSet,
} from '@/lib/gymlog/api';
import type { PrevPerformance, Settings, WorkoutSession } from '@/lib/gymlog/types';
import {
  fmtWeight,
  prevLabel,
} from '@/lib/gymlog/utils';
import RestTimer from './RestTimer';
import LibraryPicker from './LibraryPicker';
import ConfirmDialog from './ConfirmDialog';

// ---------- local editable log model (string inputs, live synced) ----------
type LogSet = {
  id: string;
  setNumber: number;
  kg: string;
  reps: string;
  rir: string;
  done: boolean;
};

type LogEx = {
  id: string;
  name: string;
  muscleGroup: string;
  targetReps: string | null;
  targetRir: string | null;
  supersetTag: string | null;
  remark: string;
  tag: 'Added' | 'Swapped' | null;
  prev: PrevPerformance | null;
  sets: LogSet[];
};

function fromSession(session: WorkoutSession): LogEx[] {
  return session.exercises.map((ex) => ({
    id: ex.id,
    name: ex.exerciseName,
    muscleGroup: ex.muscleGroup,
    targetReps: ex.targetReps,
    targetRir: ex.targetRir,
    supersetTag: ex.supersetTag,
    remark: ex.remark || '',
    tag: ex.entryTag,
    prev: ex.prev,
    sets: ex.setLogs.map((s) => ({
      id: s.id,
      setNumber: s.setNumber,
      kg: fmtWeight(s.weight),
      reps: s.reps > 0 ? String(s.reps) : '',
      rir: s.rir === null || s.rir === undefined ? '' : String(s.rir),
      done: s.isCompleted,
    })),
  }));
}

type PickerMode = { type: 'add' } | { type: 'swap'; targetId: string; targetName: string } | null;

export default function WorkoutTab({
  userId,
  settings,
  onSettingsChange,
  programs,
  session,
  setSession,
  inLogger,
  setInLogger,
  startingProgramId,
  finishing,
  onStartProgram,
  onStartFreestyle,
  onDiscard,
  onFinish,
  onSignOut,
  onError,
}: {
  userId: string;
  settings: Settings;
  onSettingsChange: (patch: Partial<Settings>) => void;
  programs: { id: string; name: string; exercises: { name: string; muscleGroup: string; targetSets: number }[] }[];
  session: WorkoutSession | null;
  setSession: React.Dispatch<React.SetStateAction<WorkoutSession | null>>;
  inLogger: boolean;
  setInLogger: (v: boolean) => void;
  startingProgramId: string | null;
  finishing: boolean;
  onStartProgram: (programId: string) => void;
  onStartFreestyle: () => Promise<WorkoutSession | null>;
  onDiscard: () => void;
  onFinish: () => void;
  onSignOut: () => void;
  onError: (message: string) => void;
}) {
  // ---------- local state ----------
  const [exercises, setExercises] = useState<LogEx[]>([]);
  const [sessionRemark, setSessionRemark] = useState('');
  const [pickerMode, setPickerMode] = useState<PickerMode>(null);
  const [picking, setPicking] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [discardExId, setDiscardExId] = useState<string | null>(null);

  // Rest timer state
  const [restDuration, setRestDuration] = useState(settings.defaultRestSeconds);
  const [restRemaining, setRestRemaining] = useState(settings.defaultRestSeconds);
  const [restRunning, setRestRunning] = useState(false);

  // ---------- debounced live-sync queue ----------
  const pending = useRef<Map<string, { timer?: ReturnType<typeof setTimeout>; run: () => Promise<void> }>>(new Map());

  const queueSave = (key: string, run: () => Promise<void>, delay = 500) => {
    const entry = pending.current.get(key);
    if (entry?.timer) clearTimeout(entry.timer);
    const timer = setTimeout(() => {
      pending.current.delete(key);
      run().catch((err) => {
        console.error(err);
        onError(err instanceof Error && err.message ? `Save failed: ${err.message}` : 'Save failed.');
      });
    }, delay);
    pending.current.set(key, { timer, run });
  };

  const flushSaves = async () => {
    const entries = Array.from(pending.current.values());
    pending.current.clear();
    for (const e of entries) {
      if (e.timer) clearTimeout(e.timer);
      try {
        await e.run();
      } catch (err) {
        console.error(err);
        onError(err instanceof Error && err.message ? `Save failed: ${err.message}` : 'Save failed.');
      }
    }
  };

  // Rebuild the editable model whenever the parent session changes
  // (start workout, resume, refresh after tab switch) — adjusting state
  // during render instead of inside an effect.
  const sessionKey = session?.id ?? null;
  const [rebuiltFor, setRebuiltFor] = useState<string | null | undefined>(undefined);
  const [rebuiltRef, setRebuiltRef] = useState<WorkoutSession | null | undefined>(undefined);
  if (rebuiltFor !== sessionKey || rebuiltRef !== session) {
    setRebuiltFor(sessionKey);
    setRebuiltRef(session);
    if (session) {
      setExercises(fromSession(session));
      setSessionRemark(session.sessionRemark || '');
      setRestRunning(false);
      setRestRemaining(restDuration);
    } else {
      setExercises([]);
      setSessionRemark('');
    }
  }

  // This tab unmounts when the user visits Programs / Dashboard. On return,
  // the cached session snapshot can be stale (sets ticked off before the
  // switch). Re-fetch the live session once on mount so the logger shows
  // the truth from Supabase.
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    fetchActiveSession(userId)
      .then((fresh) => {
        if (!cancelled) return;
        if (fresh && fresh.id === session.id) setSession(fresh);
      })
      .catch((err) => {
        console.error(err);
        onError(err instanceof Error && err.message ? `Refresh failed: ${err.message}` : 'Could not refresh workout.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Rest countdown
  useEffect(() => {
    if (!restRunning) return;
    const timer = setInterval(() => {
      setRestRemaining((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [restRunning]);

  useEffect(() => {
    if (restRemaining === 0) setRestRunning(false);
  }, [restRemaining]);

  const autoStart = settings.autoStartRest;
  // Counters computed from the live local model:
  const doneCount = useMemo(
    () => exercises.reduce((acc, ex) => acc + ex.sets.filter((s) => s.done).length, 0),
    [exercises]
  );
  const totalCount = useMemo(
    () => exercises.reduce((acc, ex) => acc + ex.sets.length, 0),
    [exercises]
  );

  // ---------- handlers: sets ----------
  const handleSetField = (exId: string, setId: string, field: 'kg' | 'reps' | 'rir', raw: string) => {
    setExercises((prev) =>
      prev.map((ex) =>
        ex.id !== exId
          ? ex
          : {
              ...ex,
              sets: ex.sets.map((s) => (s.id === setId ? { ...s, [field]: raw } : s)),
            }
      )
    );
    queueSave(`set:${setId}:${field}`, () => {
      if (field === 'rir' && raw.trim() === '') return updateSet(setId, { rir: null });
      const num =
        field === 'kg'
          ? Math.max(0, Number(parseFloat(raw)) || 0)
          : Math.max(0, Math.round(Number(raw)) || 0);
      if (field === 'kg') return updateSet(setId, { weight: num });
      if (field === 'reps') return updateSet(setId, { reps: num });
      return updateSet(setId, { rir: Math.min(10, num) });
    });
  };

  const handleToggleDone = (exId: string, setId: string) => {
    const target = exercises.find((e) => e.id === exId)?.sets.find((s) => s.id === setId);
    if (!target) return;
    const nextDone = !target.done;
    setExercises((prev) =>
      prev.map((ex) =>
        ex.id !== exId
          ? ex
          : {
              ...ex,
              sets: ex.sets.map((s) => (s.id === setId ? { ...s, done: nextDone } : s)),
            }
      )
    );
    updateSet(setId, { isCompleted: nextDone }).catch((err) => {
      console.error(err);
      onError(err instanceof Error && err.message ? `Save failed: ${err.message}` : 'Could not update set.');
    });
    if (nextDone && autoStart) {
      setRestRemaining(restDuration);
      setRestRunning(true);
    }
  };

  // Ergonomic "+1 Set": clones last set's weight / reps / RIR
  const handleAddSet = async (exId: string) => {
    const ex = exercises.find((e) => e.id === exId);
    if (!ex) return;
    const last = ex.sets[ex.sets.length - 1];
    const tempId = `tmp-${Date.now()}`;
    setExercises((prev) =>
      prev.map((e) =>
        e.id !== exId
          ? e
          : {
              ...e,
              sets: [
                ...e.sets,
                {
                  id: tempId,
                  setNumber: (last?.setNumber ?? 0) + 1,
                  kg: last?.kg ?? '',
                  reps: last?.reps ?? '8',
                  rir: last?.rir ?? '1',
                  done: false,
                },
              ],
            }
      )
    );
    try {
      const created = await addSet(exId);
      setExercises((prev) =>
        prev.map((e) =>
          e.id !== exId
            ? e
            : {
                ...e,
                sets: e.sets.map((s) =>
                  s.id === tempId
                    ? { ...s, id: created.id, setNumber: created.setNumber, kg: last?.kg ?? fmtWeight(created.weight) }
                    : s
                ),
              }
        )
      );
    } catch (err) {
      console.error(err);
      onError(err instanceof Error && err.message ? `Could not add set: ${err.message}` : 'Could not add set.');
      setExercises((prev) =>
        prev.map((e) =>
          e.id !== exId ? e : { ...e, sets: e.sets.filter((s) => s.id !== tempId) }
        )
      );
    }
  };

  const handleRemoveLastSet = async (exId: string) => {
    const ex = exercises.find((e) => e.id === exId);
    if (!ex || ex.sets.length <= 1) return;
    await flushSaves();
    const last = ex.sets[ex.sets.length - 1];
    setExercises((prev) =>
      prev.map((e) => (e.id !== exId ? e : { ...e, sets: e.sets.slice(0, -1) }))
    );
    deleteSet(last.id).catch((err) => {
      console.error(err);
      onError(err instanceof Error && err.message ? `Could not remove set: ${err.message}` : 'Could not remove set.');
    });
  };

  // Quick "+2.5 kg" bump on the next uncompleted set
  const handleQuickWeightBump = (exId: string, deltaKg: number) => {
    const ex = exercises.find((e) => e.id === exId);
    if (!ex) return;
    const targetIdx = ex.sets.findIndex((s) => !s.done);
    const idx = targetIdx !== -1 ? targetIdx : ex.sets.length - 1;
    const set = ex.sets[idx];
    if (!set) return;
    const nextVal = Math.max(0, (parseFloat(set.kg) || 0) + deltaKg);
    const nextKg = String(parseFloat(nextVal.toFixed(2)));
    setExercises((prev) =>
      prev.map((e) =>
        e.id !== exId
          ? e
          : { ...e, sets: e.sets.map((s, i) => (i === idx ? { ...s, kg: nextKg } : s)) }
      )
    );
    updateSet(set.id, { weight: nextVal }).catch((err) => {
      console.error(err);
      onError(err instanceof Error && err.message ? `Save failed: ${err.message}` : 'Save failed.');
    });
  };

  // ---------- handlers: remarks ----------
  const handleSessionRemark = (value: string) => {
    setSessionRemark(value);
    if (!session) return;
    const sessionId = session.id;
    queueSave('session:remark', () => updateSessionRemark(sessionId, value));
  };

  const handleExerciseRemark = (exId: string, value: string) => {
    setExercises((prev) =>
      prev.map((ex) => (ex.id === exId ? { ...ex, remark: value } : ex))
    );
    queueSave(`ex:${exId}:remark`, () => updateSessionExerciseRemark(exId, value));
  };

  // ---------- handlers: exercise add / swap / remove ----------
  const handleRemoveExercise = async (exId: string) => {
    await flushSaves();
    setExercises((prev) => prev.filter((ex) => ex.id !== exId));
    removeSessionExercise(exId).catch((err) => {
      console.error(err);
      onError(err instanceof Error && err.message ? `Could not remove exercise: ${err.message}` : 'Could not remove exercise.');
    });
    setDiscardExId(null);
  };

  const handlePickLibraryExercise = async (libEx: { id: string; name: string }) => {
    if (!session || !pickerMode || picking) return;
    setPicking(true);
    try {
      await flushSaves();
      const res = await addSessionExercise(session.id, {
        exerciseId: libEx.id,
        entryTag: pickerMode.type === 'swap' ? 'Swapped' : 'Added',
        swapSessionExerciseId: pickerMode.type === 'swap' ? pickerMode.targetId : undefined,
      });
      setSession(res.session);
      setExercises(fromSession(res.session));
      setPickerMode(null);
    } catch (err) {
      console.error(err);
      onError(err instanceof Error && err.message ? `Could not add exercise: ${err.message}` : 'Could not add exercise.');
    } finally {
      setPicking(false);
    }
  };

  // ---------- handlers: finish ----------
  const handleFinish = async () => {
    if (finishing) return;
    await flushSaves();
    onFinish();
  };

  // ---------- handlers: rest timer ----------
  const handleSelectRestPreset = (sec: number) => {
    setRestDuration(sec);
    setRestRemaining(sec);
    setRestRunning(true);
    onSettingsChange({ defaultRestSeconds: sec });
  };

  const handleAdjustRest = (delta: number) => {
    setRestRemaining((prev) => {
      const next = Math.max(0, prev + delta);
      if (next > restDuration) setRestDuration(next);
      return next;
    });
  };

  const handleResetRest = () => {
    setRestRunning(false);
    setRestRemaining(restDuration);
  };

  const handleToggleRun = () => {
    if (restRemaining === 0) {
      setRestRemaining(restDuration);
      setRestRunning(true);
    } else {
      setRestRunning((prev) => !prev);
    }
  };

  const handleToggleAuto = () => {
    onSettingsChange({ autoStartRest: !autoStart });
  };

  // Start freestyle and immediately open the library picker (mockup behavior)
  const handleFreestyleClick = async () => {
    const created = await onStartFreestyle();
    if (created) setPickerMode({ type: 'add' });
  };

  // ---------- VIEW ----------
  const programName = session?.programName || 'Workout';

  // ============ PRE-WORKOUT LAUNCHER ============
  if (!inLogger || !session) {
    return (
      <div className="flex-1 space-y-4 overflow-y-auto px-4 pb-28 pt-2">
        <div className="flex items-start justify-between">
          <div>
            <h1 className="text-[28px] font-bold tracking-tight text-[#222222]">Start Workout</h1>
            <p className="mt-0.5 text-xs text-[#222222]/65">
              Choose a program split or start an empty freestyle session.
            </p>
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

        {/* Resume banner if a session is in progress */}
        {session && (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#222222] bg-[#222222] p-3.5 text-[#FFF3E2] shadow-sm">
            <div className="min-w-0">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-[#FEC674]">
                In Progress
              </span>
              <p className="mt-0.5 truncate text-sm font-bold text-[#FFF3E2]">
                {session.programName}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => setConfirmDiscard(true)}
                className="rounded-xl border border-[#FFF3E2]/20 bg-[#FFF3E2]/10 px-2.5 py-2 text-xs font-bold text-[#FFF3E2]/80 transition hover:text-[#FFF3E2] cursor-pointer"
                aria-label="Discard in-progress workout"
              >
                <Trash2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setInLogger(true)}
                className="rounded-xl bg-[#FBAB57] px-3.5 py-2 text-xs font-bold text-[#222222] transition hover:bg-[#FEC674] cursor-pointer"
              >
                Resume
              </button>
            </div>
          </div>
        )}

        {/* Saved Programs list */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#222222]/55">
              Your Programs ({programs.length})
            </span>
          </div>

          {programs.length === 0 && (
            <div className="rounded-2xl border border-dashed border-[#222222]/20 bg-white/70 px-4 py-6 text-center text-xs leading-relaxed text-[#222222]/60">
              No programs yet — head to the <span className="font-bold">Programs</span> tab to build
              your split, or start a freestyle session below.
            </div>
          )}

          {programs.map((program) => (
            <div
              key={program.id}
              onClick={() => onStartProgram(program.id)}
              className="group cursor-pointer rounded-2xl border border-[#222222]/12 bg-white/95 p-4 shadow-xs transition hover:border-[#FBAB57] hover:bg-white"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-base font-bold text-[#222222] transition group-hover:text-[#D97706]">
                    {program.name}
                  </h2>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {Array.from(new Set(program.exercises.map((e) => e.muscleGroup))).map((muscle) => (
                      <span
                        key={muscle}
                        className="rounded-md border border-[#222222]/10 bg-[#FFF3E2] px-2 py-0.5 text-[10.5px] font-semibold text-[#222222]/85"
                      >
                        {muscle}
                      </span>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onStartProgram(program.id);
                  }}
                  disabled={startingProgramId === program.id}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[#222222]/10 bg-[#FBAB57] px-3.5 py-2 text-xs font-bold text-[#222222] shadow-xs transition hover:bg-[#FEC674] active:scale-95 disabled:opacity-60 cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  <span>{startingProgramId === program.id ? 'Starting…' : 'Start'}</span>
                </button>
              </div>

              <div className="mt-3 flex items-center justify-between border-t border-[#222222]/8 pt-2.5 text-[11px] tabular-nums text-[#222222]/65">
                <span className="truncate pr-2">
                  {program.exercises.length > 0
                    ? program.exercises.map((ex) => ex.name).join(' · ')
                    : 'No exercises added yet'}
                </span>
                <span className="shrink-0 font-bold text-[#222222]">
                  {program.exercises.reduce((sum, ex) => sum + (Number(ex.targetSets) || 0), 0)} sets
                </span>
              </div>
            </div>
          ))}
        </div>

        {/* Freestyle */}
        <button
          type="button"
          onClick={handleFreestyleClick}
          className="flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[#FBAB57] bg-[#FBAB57]/15 py-3.5 text-xs font-bold text-[#222222] transition hover:bg-[#FBAB57]/25 cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          <span>Start Empty Freestyle Workout</span>
        </button>

        <ConfirmDialog
          open={confirmDiscard}
          title="Discard this workout?"
          message="All sets logged in this in-progress session will be deleted permanently."
          confirmLabel="Discard"
          onConfirm={() => {
            setConfirmDiscard(false);
            onDiscard();
          }}
          onCancel={() => setConfirmDiscard(false)}
        />
      </div>
    );
  }

  // ============ ACTIVE WORKOUT SESSION LOGGER ============
  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {/* Sticky header + rest timer */}
      <div className="shrink-0 space-y-2.5 border-b border-[#222222]/12 bg-[#FFF3E2]/95 px-4 pb-3 pt-2 backdrop-blur-md">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setInLogger(false)}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#222222]/12 bg-white/90 text-[#222222] transition hover:bg-[#FEC674]/30 cursor-pointer"
              title="Back to program selection"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div className="flex min-w-0 items-center gap-2">
              <h1 className="truncate text-xl font-bold leading-tight text-[#222222]">
                {programName}
              </h1>
              <span className="shrink-0 rounded-md border border-[#FBAB57]/40 bg-[#FEC674]/45 px-2 py-0.5 text-[11px] font-bold tabular-nums text-[#222222]">
                {doneCount}/{totalCount} sets
              </span>
            </div>
          </div>

          <button
            onClick={handleFinish}
            disabled={finishing}
            className="shrink-0 rounded-full border border-[#222222]/15 bg-[#FBAB57] px-4 py-2.5 text-xs font-bold text-[#222222] shadow-sm transition hover:bg-[#FEC674] active:scale-95 disabled:opacity-60 cursor-pointer"
          >
            {finishing ? 'Saving…' : 'Finish'}
          </button>
        </div>

        <RestTimer
          restDuration={restDuration}
          restRemaining={restRemaining}
          isRunning={restRunning}
          autoStart={autoStart}
          onSelectPreset={handleSelectRestPreset}
          onAdjust={handleAdjustRest}
          onToggleRun={handleToggleRun}
          onReset={handleResetRest}
          onToggleAuto={handleToggleAuto}
        />
      </div>

      {/* Scrollable logging body */}
      <div className="flex-1 space-y-3.5 overflow-y-auto px-4 pb-28 pt-3">
        {/* Session-wide remark */}
        <div className="flex items-center gap-2.5 rounded-2xl border border-[#222222]/12 bg-white/90 p-3 shadow-xs">
          <FileText className="h-4 w-4 shrink-0 text-[#FBAB57]" />
          <input
            type="text"
            value={sessionRemark}
            onChange={(e) => handleSessionRemark(e.target.value)}
            placeholder="Session remark (e.g. Energy high, shoulder felt great)..."
            aria-label="Session remark"
            className="w-full bg-transparent text-xs text-[#222222] placeholder:text-[#222222]/45 focus:outline-none"
          />
        </div>

        {exercises.length === 0 && (
          <div className="rounded-2xl border border-dashed border-[#222222]/20 bg-white/70 px-4 py-6 text-center text-xs leading-relaxed text-[#222222]/60">
            Empty session — add your first exercise from the library below.
          </div>
        )}

        {/* Exercise logging cards */}
        {exercises.map((ex) => (
          <div
            key={ex.id}
            className="space-y-3 rounded-2xl border border-[#222222]/12 bg-white/90 p-3.5 shadow-xs"
          >
            {/* Card header */}
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h3 className="truncate text-sm font-bold text-[#222222]">{ex.name}</h3>
                  {ex.supersetTag && (
                    <span className="rounded border border-[#FBAB57] bg-[#FBAB57]/30 px-1.5 py-0.5 text-[10px] font-bold text-[#222222]">
                      {ex.supersetTag}
                    </span>
                  )}
                  {ex.tag && (
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                        ex.tag === 'Swapped'
                          ? 'border-[#FBAB57] bg-[#FEC674]/45 text-[#222222]'
                          : 'border-[#222222] bg-[#222222] text-[#FEC674]'
                      }`}
                    >
                      {ex.tag}
                    </span>
                  )}
                </div>
                <span className="mt-0.5 block text-[11px] tabular-nums text-[#222222]/65">
                  {ex.muscleGroup} · Target {ex.sets.length} × {ex.targetReps ?? '8'} @ RIR{' '}
                  {ex.targetRir ?? '1'}
                  {prevLabel(ex.prev) && (
                    <span className="ml-1.5 font-bold text-[#222222]/85">
                      · {prevLabel(ex.prev)}
                    </span>
                  )}
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setPickerMode({ type: 'swap', targetId: ex.id, targetName: ex.name })}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#222222]/12 bg-[#FFF3E2] px-2 py-1 text-[11px] font-bold text-[#222222] transition hover:border-[#FBAB57] cursor-pointer"
                  title="Swap with another saved exercise"
                >
                  <ArrowLeftRight className="h-3 w-3 text-[#FBAB57]" />
                  <span>Swap</span>
                </button>
                {exercises.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setDiscardExId(ex.id)}
                    className="rounded-lg p-1.5 text-[#222222]/45 transition hover:bg-[#FFF3E2] hover:text-red-600 cursor-pointer"
                    aria-label="Remove exercise from session"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Per-exercise remark */}
            <div className="flex items-center gap-2 rounded-xl border border-[#FBAB57]/40 bg-[#FFF3E2] px-2.5 py-1.5 focus-within:border-[#222222]">
              <Pencil className="h-3 w-3 shrink-0 text-[#FBAB57]" />
              <input
                type="text"
                value={ex.remark}
                onChange={(e) => handleExerciseRemark(ex.id, e.target.value)}
                placeholder="Add remark / form cue for this exercise..."
                aria-label={`Remark for ${ex.name}`}
                className="w-full bg-transparent text-[11px] font-medium text-[#222222] placeholder:text-[#222222]/45 focus:outline-none"
              />
            </div>

            {/* Set columns header */}
            <div className="grid grid-cols-[28px_1fr_1fr_52px_36px] gap-1.5 px-1 text-center text-[10px] font-bold text-[#222222]/50">
              <span>SET</span>
              <span>KG</span>
              <span>REPS</span>
              <span>RIR</span>
              <span>DONE</span>
            </div>

            {/* Set rows */}
            <div className="space-y-1.5 tabular-nums">
              {ex.sets.map((setItem, idx) => (
                <div
                  key={setItem.id}
                  className={`grid grid-cols-[28px_1fr_1fr_52px_36px] items-center gap-1.5 rounded-xl border px-1 py-1.5 transition ${
                    setItem.done
                      ? 'border-[#FBAB57]/60 bg-[#FEC674]/35'
                      : 'border-transparent bg-[#FFF3E2]/80'
                  }`}
                >
                  <span
                    className={`text-center text-xs font-bold ${
                      setItem.done ? 'text-[#222222]' : 'text-[#222222]/55'
                    }`}
                  >
                    {idx + 1}
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={setItem.kg}
                    onChange={(e) => handleSetField(ex.id, setItem.id, 'kg', e.target.value)}
                    aria-label={`Set ${idx + 1} weight`}
                    className="w-full rounded-lg border border-[#222222]/15 bg-white py-1.5 text-center text-xs font-bold text-[#222222] focus:border-[#FBAB57] focus:outline-none"
                  />
                  <input
                    type="text"
                    inputMode="numeric"
                    value={setItem.reps}
                    onChange={(e) => handleSetField(ex.id, setItem.id, 'reps', e.target.value)}
                    aria-label={`Set ${idx + 1} reps`}
                    className="w-full rounded-lg border border-[#222222]/15 bg-white py-1.5 text-center text-xs font-bold text-[#222222] focus:border-[#FBAB57] focus:outline-none"
                  />
                  <input
                    type="text"
                    inputMode="numeric"
                    value={setItem.rir}
                    onChange={(e) => handleSetField(ex.id, setItem.id, 'rir', e.target.value)}
                    aria-label={`Set ${idx + 1} RIR`}
                    className="w-full rounded-lg border border-[#222222]/15 bg-white py-1.5 text-center text-xs font-bold text-[#222222] focus:border-[#FBAB57] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => handleToggleDone(ex.id, setItem.id)}
                    aria-label={setItem.done ? 'Mark set as not done' : 'Mark set as done'}
                    className={`mx-auto flex h-8 w-8 items-center justify-center rounded-lg transition cursor-pointer ${
                      setItem.done
                        ? 'bg-[#222222] text-[#FBAB57] shadow-xs'
                        : 'border border-[#222222]/15 bg-white text-[#222222]/40 hover:text-[#222222]'
                    }`}
                  >
                    <Check className="h-4 w-4 stroke-[2.5]" />
                  </button>
                </div>
              ))}
            </div>

            {/* Quick ergonomic actions */}
            <div className="flex items-center justify-between gap-2 pt-1 tabular-nums">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleAddSet(ex.id)}
                  className="inline-flex items-center gap-1 rounded-xl border border-[#FBAB57]/60 bg-[#FBAB57]/25 px-2.5 py-1.5 text-[11px] font-bold text-[#222222] transition hover:bg-[#FBAB57]/40 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>1 Set</span>
                </button>
                {ex.sets.length > 1 && (
                  <button
                    type="button"
                    onClick={() => handleRemoveLastSet(ex.id)}
                    className="inline-flex items-center gap-1 rounded-xl border border-[#222222]/12 bg-[#FFF3E2] px-2 py-1.5 text-[11px] font-semibold text-[#222222]/70 transition hover:bg-[#FEC674]/30 hover:text-[#222222] cursor-pointer"
                    title="Remove last set"
                  >
                    <Minus className="h-3 w-3" />
                    <span>Set</span>
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => handleQuickWeightBump(ex.id, 2.5)}
                className="inline-flex items-center gap-1 rounded-xl border border-[#222222]/12 bg-[#FFF3E2] px-2.5 py-1.5 text-[11px] font-bold text-[#222222] transition hover:bg-[#FEC674]/30 cursor-pointer"
              >
                <Copy className="h-3 w-3 text-[#FBAB57]" />
                <span>+2.5 kg</span>
              </button>
            </div>
          </div>
        ))}

        {/* Add / substitute exercise */}
        <button
          type="button"
          onClick={() => setPickerMode({ type: 'add' })}
          className="flex w-full items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-[#FBAB57] bg-[#FBAB57]/15 py-3.5 text-xs font-bold text-[#222222] transition hover:bg-[#FBAB57]/25 cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          <span>Add / Substitute Exercise from Library</span>
        </button>
      </div>

      {/* Library picker */}
      {pickerMode && (
        <LibraryPicker
          userId={userId}
          mode={pickerMode.type}
          targetName={pickerMode.type === 'swap' ? pickerMode.targetName : undefined}
          picking={picking}
          onClose={() => setPickerMode(null)}
          onPick={handlePickLibraryExercise}
        />
      )}

      {/* Remove exercise confirm */}
      <ConfirmDialog
        open={discardExId !== null}
        title="Remove exercise?"
        message="This exercise and its logged sets will be removed from today's session."
        confirmLabel="Remove"
        onConfirm={() => discardExId && handleRemoveExercise(discardExId)}
        onCancel={() => setDiscardExId(null)}
      />
    </div>
  );
}
