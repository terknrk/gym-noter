import type { SessionExercise, SetLog, WorkoutSession } from './types';

/**
 * TIMEZONE RULE — always format the LOCAL calendar date as YYYY-MM-DD.
 * NEVER use `new Date().toISOString().split('T')[0]` (that is UTC and can
 * shift the day for users in any UTC+ / UTC- timezone).
 */
export function localDateStr(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatSeconds(totalSec: number): string {
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/** Epley estimated 1RM: w * (1 + reps/30) */
export function calcE1rm(weight: number, reps: number): number {
  if (weight <= 0 || reps <= 0) return 0;
  return weight * (1 + reps / 30);
}

export function setVolume(set: Pick<SetLog, 'weight' | 'reps'>): number {
  return (Number(set.weight) || 0) * (Number(set.reps) || 0);
}

/** Trim trailing zeros: 72.5 -> "72.5", 20 -> "20", 0 -> "" */
export function fmtWeight(n: number | null | undefined): string {
  if (n === null || n === undefined || n === 0) return '';
  return String(parseFloat(String(n)));
}

export function fmtNum(n: number | null | undefined): string {
  if (n === null || n === undefined) return '';
  return String(parseFloat(String(n)));
}

/** Parse target range strings like "6–10" or "6-10" -> first number as string */
export function firstTarget(range: string | null | undefined, fallback: string): string {
  if (!range) return fallback;
  const m = range.match(/\d+/);
  return m ? m[0] : fallback;
}

/** Total completed sets across a session */
export function completedSetCount(session: WorkoutSession | null): number {
  if (!session) return 0;
  return session.exercises.reduce(
    (acc, ex) => acc + ex.setLogs.filter((s) => s.isCompleted).length,
    0
  );
}

export function totalSetCount(session: WorkoutSession | null): number {
  if (!session) return 0;
  return session.exercises.reduce((acc, ex) => acc + ex.setLogs.length, 0);
}

/** Best (top) set of an exercise: highest weight, tie-break on reps */
export function topSet(sets: SetLog[]): SetLog | null {
  if (!sets.length) return null;
  return [...sets].sort((a, b) => {
    const w = (Number(b.weight) || 0) - (Number(a.weight) || 0);
    if (w !== 0) return w;
    return (Number(b.reps) || 0) - (Number(a.reps) || 0);
  })[0];
}

/** Unique muscle groups for chips on a program card */
export function programMuscles(exercises: { muscleGroup: string }[]): string[] {
  return Array.from(new Set(exercises.map((e) => e.muscleGroup)));
}

export function prevLabel(prev: SessionExercise['prev']): string | null {
  if (!prev) return null;
  const w = fmtWeight(prev.weight);
  if (!w) return null;
  return `Prev: ${w}×${prev.reps}`;
}
