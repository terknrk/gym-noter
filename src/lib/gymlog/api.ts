// GymLog client data layer — DIRECT Supabase access (no backend routes).
//
// Every read/write in the app goes through this module. All queries are
// scoped by user_id and protected server-side by RLS (auth.uid() = user_id).
// Table/column names mirror the Supabase schema exactly (snake_case):
//   user_settings, exercises, programs, program_exercises,
//   workout_sessions, session_exercises, set_logs,
//   v_exercise_daily_stats, v_weekly_muscle_volume

import { getSupabase } from '@/lib/supabase';
import { calcE1rm, firstTarget, localDateStr } from '@/lib/gymlog/utils';
import type {
  AuthUser,
  Bootstrap,
  DashboardData,
  ExerciseDailyStat,
  HistorySession,
  LibraryExercise,
  MuscleVolumeRow,
  PrevPerformance,
  Program,
  ProgramExercise,
  SessionExercise,
  SetLog,
  Settings,
  WorkoutSession,
} from './types';

// ---------- tiny query helpers ----------

async function rows<T>(promise: {
  data: unknown;
  error: { message: string } | null;
}): Promise<T[]> {
  const { data, error } = await promise;
  if (error) throw new Error(error.message);
  return (data ?? []) as T[];
}

async function row<T>(promise: {
  data: unknown;
  error: { message: string } | null;
}): Promise<T | null> {
  const { data, error } = await promise;
  if (error) throw new Error(error.message);
  return (data ?? null) as T | null;
}

// ---------- row types (snake_case, mirror of Supabase) ----------

type RowSettings = {
  user_id: string;
  weekly_session_target: number;
  default_rest_seconds: number;
  auto_start_rest: boolean;
};

type RowProgramExercise = {
  id: string;
  program_id: string;
  exercise_id: string | null;
  name: string;
  muscle_group: string;
  target_sets: number;
  target_reps: string;
  target_rir: string;
  superset_tag: string | null;
  remark: string | null;
  sort_order: number;
};

type RowProgram = {
  id: string;
  name: string;
  sort_order: number;
  program_exercises?: RowProgramExercise[];
};

type RowSetLog = {
  id: string;
  session_exercise_id: string;
  set_number: number;
  weight: number;
  reps: number;
  rir: number | null;
  is_completed: boolean;
  is_pr: boolean;
};

type PrevInfo = { weight: number; reps: number; rir: number | null; date: string };

type RowSessionExercise = {
  id: string;
  session_id: string;
  exercise_id: string | null;
  exercise_name: string;
  muscle_group: string;
  target_reps: string | null;
  target_rir: string | null;
  superset_tag: string | null;
  remark: string | null;
  entry_tag: string | null;
  sort_order: number;
  set_logs?: RowSetLog[];
};

type RowSession = {
  id: string;
  user_id: string;
  program_id: string | null;
  program_name: string;
  workout_date: string;
  status: string;
  started_at: string;
  session_remark: string | null;
  session_exercises?: RowSessionExercise[];
};

// ---------- serializers (snake_case -> camelCase app types) ----------

function mapSettings(r: RowSettings): Settings {
  return {
    weeklySessionTarget: r.weekly_session_target,
    defaultRestSeconds: r.default_rest_seconds,
    autoStartRest: r.auto_start_rest,
  };
}

function mapProgramExercise(ex: RowProgramExercise): ProgramExercise {
  return {
    id: ex.id,
    programId: ex.program_id,
    exerciseId: ex.exercise_id,
    name: ex.name,
    muscleGroup: ex.muscle_group,
    targetSets: ex.target_sets,
    targetReps: ex.target_reps,
    targetRir: ex.target_rir,
    supersetTag: ex.superset_tag,
    remark: ex.remark,
    sortOrder: ex.sort_order,
  };
}

function mapProgram(p: RowProgram): Program {
  return {
    id: p.id,
    name: p.name,
    sortOrder: p.sort_order,
    exercises: (p.program_exercises ?? [])
      .sort((a, b) => a.sort_order - b.sort_order)
      .map(mapProgramExercise),
  };
}

function mapSet(s: RowSetLog): SetLog {
  return {
    id: s.id,
    sessionExerciseId: s.session_exercise_id,
    setNumber: s.set_number,
    weight: s.weight,
    reps: s.reps,
    rir: s.rir,
    isCompleted: s.is_completed,
    isPr: s.is_pr,
  };
}

function mapSession(
  s: RowSession,
  prevMap: Map<string, PrevInfo> = new Map()
): WorkoutSession {
  return {
    id: s.id,
    programId: s.program_id,
    programName: s.program_name,
    workoutDate: s.workout_date,
    status: s.status === 'completed' ? 'completed' : 'in_progress',
    startedAt: s.started_at,
    sessionRemark: s.session_remark,
    exercises: (s.session_exercises ?? [])
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((ex): SessionExercise => {
        const key = ex.exercise_name.trim().toLowerCase();
        const prev = prevMap.get(key) ?? null;
        return {
          id: ex.id,
          sessionId: ex.session_id,
          exerciseId: ex.exercise_id,
          exerciseName: ex.exercise_name,
          muscleGroup: ex.muscle_group,
          targetReps: ex.target_reps,
          targetRir: ex.target_rir,
          supersetTag: ex.superset_tag,
          remark: ex.remark,
          entryTag:
            ex.entry_tag === 'Added' || ex.entry_tag === 'Swapped'
              ? ex.entry_tag
              : null,
          sortOrder: ex.sort_order,
          prev: prev
            ? { weight: prev.weight, reps: prev.reps, rir: prev.rir, date: prev.date }
            : null,
          setLogs: (ex.set_logs ?? [])
            .sort((a, b) => a.set_number - b.set_number)
            .map(mapSet),
        };
      }),
  };
}

const SESSION_NESTED_SELECT =
  'id, user_id, program_id, program_name, workout_date, status, started_at, session_remark, ' +
  'session_exercises(id, session_id, exercise_id, exercise_name, muscle_group, target_reps, target_rir, superset_tag, remark, entry_tag, sort_order, ' +
  'set_logs(id, session_exercise_id, set_number, weight, reps, rir, is_completed, is_pr))';

// ---------- shared internals ----------

/** Upsert into the exercise library whenever an exercise is saved. */
async function upsertLibraryExercise(
  userId: string,
  data: {
    name: string;
    muscleGroup: string;
    sets?: number | null;
    reps?: string | null;
    rir?: string | null;
    remark?: string | null;
  }
): Promise<void> {
  const name = data.name.trim();
  if (!name) return;
  const sb = getSupabase();
  const payload: Record<string, unknown> = {
    user_id: userId,
    name,
    muscle_group: data.muscleGroup,
  };
  if (data.sets != null) payload.default_sets = data.sets;
  if (data.reps != null) payload.default_reps = data.reps;
  if (data.rir != null) payload.default_rir = data.rir;
  if (data.remark != null && data.remark !== '') payload.default_remark = data.remark;
  await sb.from('exercises').upsert(payload, { onConflict: 'user_id,name' });
}

/**
 * Last-session reference: for each exercise name, find the most recent
 * COMPLETED session (before `excludeSessionId`, if provided) containing it
 * and return its top set (heaviest, tie-break on reps).
 */
async function buildPrevPerformanceMap(
  userId: string,
  exerciseNames: string[],
  excludeSessionId?: string
): Promise<Map<string, PrevInfo>> {
  const map = new Map<string, PrevInfo>();
  const wanted = new Set(exerciseNames.map((n) => n.trim().toLowerCase()));
  if (wanted.size === 0) return map;

  const sb = getSupabase();
  // NOTE: PostgREST throws 22P02 ("invalid input syntax for type uuid") when a
  // filter receives an empty string, so only exclude when we have a real id.
  let query = sb
    .from('workout_sessions')
    .select(
      'id, workout_date, session_exercises(exercise_name, sort_order, ' +
        'set_logs(weight, reps, rir, is_completed))'
    )
    .eq('user_id', userId)
    .eq('status', 'completed');
  if (excludeSessionId) query = query.neq('id', excludeSessionId);
  const sessions = await rows<RowSession>(
    query.order('workout_date', { ascending: false }).limit(60)
  );

  outer: for (const s of sessions) {
    for (const ex of s.session_exercises ?? []) {
      const key = ex.exercise_name.trim().toLowerCase();
      if (!wanted.has(key) || map.has(key)) continue;
      const logs = ex.set_logs ?? [];
      const done = logs.filter((l) => l.is_completed);
      const pool = done.length > 0 ? done : logs;
      if (pool.length === 0) continue;
      const top = [...pool].sort((a, b) => {
        const w = (Number(b.weight) || 0) - (Number(a.weight) || 0);
        if (w !== 0) return w;
        return (Number(b.reps) || 0) - (Number(a.reps) || 0);
      })[0];
      map.set(key, {
        weight: Number(top.weight) || 0,
        reps: Number(top.reps) || 0,
        rir: top.rir,
        date: s.workout_date,
      });
      if (map.size === wanted.size) break outer;
    }
  }
  return map;
}

async function ensureSettings(userId: string): Promise<Settings> {
  const sb = getSupabase();
  const existing = await row<RowSettings>(
    sb
      .from('user_settings')
      .select(
        'user_id, weekly_session_target, default_rest_seconds, auto_start_rest'
      )
      .eq('user_id', userId)
      .maybeSingle()
  );
  if (existing) return mapSettings(existing);

  // First login — auto-create the settings row (defaults live in the schema).
  const created = await row<RowSettings>(
    sb.from('user_settings').insert({ user_id: userId }).select().single()
  );
  if (created) return mapSettings(created);
  return { weeklySessionTarget: 4, defaultRestSeconds: 90, autoStartRest: true };
}

/** Load a session with nested exercises + set_logs and prev-performance map. */
async function loadSessionFull(
  sessionId: string,
  withPrev: boolean
): Promise<WorkoutSession | null> {
  const sb = getSupabase();
  const raw = await row<RowSession>(
    sb.from('workout_sessions').select(SESSION_NESTED_SELECT).eq('id', sessionId).maybeSingle()
  );
  if (!raw) return null;
  const prevMap = withPrev
    ? await buildPrevPerformanceMap(
        raw.user_id,
        (raw.session_exercises ?? []).map((ex) => ex.exercise_name),
        raw.id
      )
    : new Map<string, PrevInfo>();
  return mapSession(raw, prevMap);
}

// ---------- auth ----------

export async function authRequest(
  action: 'signin' | 'signup',
  email: string,
  password: string
): Promise<AuthUser> {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanPassword = String(password || '');
  const sb = getSupabase();

  if (!cleanEmail || !cleanPassword) {
    throw new Error('Email and password are required.');
  }
  if (cleanPassword.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }

  if (action === 'signup') {
    const { data, error } = await sb.auth.signUp({
      email: cleanEmail,
      password: cleanPassword,
    });
    if (error) {
      if (/already registered|already exists|been taken/i.test(error.message)) {
        throw new Error('That email is already registered. Try signing in.');
      }
      throw new Error(error.message);
    }
    if (!data.session) {
      // Project requires email confirmation before a session is issued.
      throw new Error(
        'Account created! Check your inbox to confirm your email, then sign in.'
      );
    }
    const user = data.user!;
    await ensureSettings(user.id); // auto-create user_settings on first login
    return { userId: user.id, email: user.email ?? cleanEmail };
  }

  // signin
  const { data, error } = await sb.auth.signInWithPassword({
    email: cleanEmail,
    password: cleanPassword,
  });
  if (error) {
    if (/invalid login credentials/i.test(error.message)) {
      throw new Error('Invalid email or password.');
    }
    if (/email not confirmed/i.test(error.message)) {
      throw new Error('Please confirm your email first, then sign in.');
    }
    throw new Error(error.message);
  }
  const user = data.user!;
  await ensureSettings(user.id); // defensive
  return { userId: user.id, email: user.email ?? cleanEmail };
}

// ---------- bootstrap ----------

export async function fetchBootstrap(userId: string): Promise<Bootstrap> {
  const [settings, programs, activeSession] = await Promise.all([
    ensureSettings(userId),
    fetchPrograms(userId),
    fetchActiveSession(userId),
  ]);
  return { settings, programs, activeSession };
}

// ---------- settings ----------

export async function updateSettings(
  userId: string,
  patch: Partial<Settings>
): Promise<Settings> {
  const sb = getSupabase();
  await ensureSettings(userId);
  const data: Record<string, unknown> = {};
  if (Number.isFinite(patch.weeklySessionTarget)) {
    data.weekly_session_target = Math.max(1, Math.min(14, Number(patch.weeklySessionTarget)));
  }
  if (Number.isFinite(patch.defaultRestSeconds)) {
    data.default_rest_seconds = Math.max(15, Math.min(600, Number(patch.defaultRestSeconds)));
  }
  if (typeof patch.autoStartRest === 'boolean') data.auto_start_rest = patch.autoStartRest;

  const updated = await row<RowSettings>(
    sb.from('user_settings').update(data).eq('user_id', userId).select().single()
  );
  if (updated) return mapSettings(updated);
  return ensureSettings(userId);
}

// ---------- programs ----------

export async function fetchPrograms(userId: string): Promise<Program[]> {
  const sb = getSupabase();
  const programs = await rows<RowProgram>(
    sb
      .from('programs')
      .select(
        'id, name, sort_order, program_exercises(id, program_id, exercise_id, name, muscle_group, target_sets, target_reps, target_rir, superset_tag, remark, sort_order)'
      )
      .eq('user_id', userId)
      .order('sort_order', { ascending: true })
  );
  return programs.map(mapProgram);
}

export async function createProgram(userId: string, name: string): Promise<Program> {
  const sb = getSupabase();
  const cleanName = String(name || '').trim() || 'Custom Day';
  const maxSort = await rows<{ sort_order: number }>(
    sb.from('programs').select('sort_order').eq('user_id', userId)
      .order('sort_order', { ascending: false }).limit(1)
  );
  const created = await row<RowProgram>(
    sb
      .from('programs')
      .insert({
        user_id: userId,
        name: cleanName,
        sort_order: (maxSort[0]?.sort_order ?? 0) + 1,
      })
      .select('id, name, sort_order')
      .single()
  );
  if (!created) throw new Error('Failed to create program.');
  return { id: created.id, name: created.name, sortOrder: created.sort_order, exercises: [] };
}

const SAMPLE_PROGRAMS = [
  {
    name: 'Upper A',
    exercises: [
      { name: 'Wide Lat Pulldown', muscleGroup: 'Back', targetSets: 4, targetReps: '6–10', targetRir: '1–2', supersetTag: null, remark: 'Use lifting straps, drive elbows down, full stretch at top' },
      { name: 'Incline Dumbbell Press', muscleGroup: 'Chest', targetSets: 4, targetReps: '6–10', targetRir: '1–2', supersetTag: null, remark: 'Bench at 30°. Keep shoulder blades tucked and lower with control.' },
      { name: 'Cable Lateral Raise', muscleGroup: 'Shoulders', targetSets: 4, targetReps: '6–10', targetRir: '1–2', supersetTag: '3A', remark: 'Lead with elbows. Pause at shoulder height, no swinging.' },
    ],
  },
  {
    name: 'Upper B',
    exercises: [
      { name: 'Overhead Press', muscleGroup: 'Shoulders', targetSets: 4, targetReps: '6–8', targetRir: '1–2', supersetTag: null, remark: 'Brace core tight, avoid excessive lower back arch.' },
      { name: 'Chest Supported Row', muscleGroup: 'Back', targetSets: 4, targetReps: '8–12', targetRir: '1–2', supersetTag: null, remark: 'Pause 1s at peak contraction.' },
    ],
  },
  {
    name: 'Lower A',
    exercises: [
      { name: 'Hack Squat', muscleGroup: 'Quads', targetSets: 4, targetReps: '6–10', targetRir: '1–2', supersetTag: null, remark: 'Feet low on platform for max knee flexion.' },
    ],
  },
  {
    name: 'Lower B',
    exercises: [
      { name: 'Romanian Deadlift', muscleGroup: 'Hamstrings', targetSets: 4, targetReps: '6–10', targetRir: '1–2', supersetTag: null, remark: 'Push hips back until hamstrings reach full stretch.' },
    ],
  },
];

/** 1-tap sample Upper/Lower template (only offered when list is empty). */
export async function loadSampleTemplate(userId: string): Promise<Program[]> {
  const sb = getSupabase();

  const count = await rows<{ id: string }>(
    sb.from('programs').select('id').eq('user_id', userId).limit(1)
  );
  if (count.length > 0) {
    throw new Error('Template is only available when you have no programs yet.');
  }

  const maxSort = await rows<{ sort_order: number }>(
    sb.from('programs').select('sort_order').eq('user_id', userId)
      .order('sort_order', { ascending: false }).limit(1)
  );
  let sort = (maxSort[0]?.sort_order ?? 0) + 1;

  const programRows = SAMPLE_PROGRAMS.map((prog) => ({
    user_id: userId,
    name: prog.name,
    sort_order: sort++,
  }));
  const created = await rows<RowProgram>(
    sb.from('programs').insert(programRows).select('id, name, sort_order')
  );
  if (created.length !== programRows.length) {
    throw new Error('Failed to create programs.');
  }

  // Insert all nested exercises in one batch, then refresh the library.
  const exerciseRows: Record<string, unknown>[] = [];
  created.forEach((p, i) => {
    SAMPLE_PROGRAMS[i].exercises.forEach((ex, idx) => {
      exerciseRows.push({
        user_id: userId,
        program_id: p.id,
        name: ex.name,
        muscle_group: ex.muscleGroup,
        target_sets: ex.targetSets,
        target_reps: ex.targetReps,
        target_rir: ex.targetRir,
        superset_tag: ex.supersetTag,
        remark: ex.remark,
        sort_order: idx,
      });
    });
  });
  await sb.from('program_exercises').insert(exerciseRows);
  for (const prog of SAMPLE_PROGRAMS) {
    for (const ex of prog.exercises) {
      await upsertLibraryExercise(userId, {
        name: ex.name,
        muscleGroup: ex.muscleGroup,
        sets: ex.targetSets,
        reps: ex.targetReps,
        rir: ex.targetRir,
        remark: ex.remark,
      });
    }
  }

  // Re-fetch with nested exercises for the exact final shape.
  const ids = created.map((p) => p.id);
  const full = await rows<RowProgram>(
    sb
      .from('programs')
      .select(
        'id, name, sort_order, program_exercises(id, program_id, exercise_id, name, muscle_group, target_sets, target_reps, target_rir, superset_tag, remark, sort_order)'
      )
      .in('id', ids)
      .order('sort_order', { ascending: true })
  );
  return full.map(mapProgram);
}

export async function renameProgram(programId: string, name: string): Promise<Program> {
  const sb = getSupabase();
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('Name cannot be empty.');
  const updated = await row<RowProgram>(
    sb
      .from('programs')
      .update({ name: cleanName })
      .eq('id', programId)
      .select(
        'id, name, sort_order, program_exercises(id, program_id, exercise_id, name, muscle_group, target_sets, target_reps, target_rir, superset_tag, remark, sort_order)'
      )
      .single()
  );
  if (!updated) throw new Error('Failed to rename program.');
  return mapProgram(updated);
}

export async function deleteProgram(programId: string): Promise<void> {
  const sb = getSupabase();
  const { error } = await sb.from('programs').delete().eq('id', programId);
  if (error) throw new Error(error.message);
}

export async function addProgramExercise(
  programId: string,
  payload: {
    name: string;
    muscleGroup: string;
    targetSets: number;
    targetReps: string;
    targetRir: string;
    supersetTag: string;
    remark: string;
  }
): Promise<ProgramExercise> {
  const sb = getSupabase();
  const name = String(payload.name || '').trim();
  if (!name) throw new Error('Exercise name is required.');

  const program = await row<{ user_id: string }>(
    sb.from('programs').select('user_id').eq('id', programId).maybeSingle()
  );
  if (!program) throw new Error('Program not found.');

  const maxSort = await rows<{ sort_order: number }>(
    sb.from('program_exercises').select('sort_order').eq('program_id', programId)
      .order('sort_order', { ascending: false }).limit(1)
  );

  const created = await row<RowProgramExercise>(
    sb
      .from('program_exercises')
      .insert({
        user_id: program.user_id,
        program_id: programId,
        name,
        muscle_group: String(payload.muscleGroup || 'Back'),
        target_sets: Math.max(1, Math.min(20, Number(payload.targetSets) || 3)),
        target_reps: String(payload.targetReps || '6–10'),
        target_rir: String(payload.targetRir || '1–2'),
        superset_tag: payload.supersetTag ? String(payload.supersetTag) : null,
        remark: payload.remark ? String(payload.remark) : null,
        sort_order: (maxSort[0]?.sort_order ?? 0) + 1,
      })
      .select()
      .single()
  );
  if (!created) throw new Error('Failed to add exercise.');

  // Whenever an exercise is saved in a program, upsert into `exercises`
  await upsertLibraryExercise(program.user_id, {
    name,
    muscleGroup: created.muscle_group,
    sets: created.target_sets,
    reps: created.target_reps,
    rir: created.target_rir,
    remark: created.remark,
  });
  return mapProgramExercise(created);
}

export async function reorderProgramExercises(
  programId: string,
  orderedIds: string[]
): Promise<void> {
  const sb = getSupabase();
  for (let idx = 0; idx < orderedIds.length; idx++) {
    const { error } = await sb
      .from('program_exercises')
      .update({ sort_order: idx + 1 })
      .eq('id', orderedIds[idx])
      .eq('program_id', programId);
    if (error) throw new Error(error.message);
  }
}

export async function updateProgramExercise(
  id: string,
  payload: {
    name: string;
    muscleGroup: string;
    targetSets: number;
    targetReps: string;
    targetRir: string;
    supersetTag: string;
    remark: string;
  }
): Promise<ProgramExercise> {
  const sb = getSupabase();
  const name = String(payload.name || '').trim();
  if (!name) throw new Error('Exercise name is required.');

  const existing = await row<RowProgramExercise>(
    sb.from('program_exercises').select().eq('id', id).maybeSingle()
  );
  if (!existing) throw new Error('Exercise not found.');

  const updated = await row<RowProgramExercise>(
    sb
      .from('program_exercises')
      .update({
        name,
        muscle_group: String(payload.muscleGroup || existing.muscle_group),
        target_sets: Math.max(1, Math.min(20, Number(payload.targetSets) || existing.target_sets)),
        target_reps: String(payload.targetReps || existing.target_reps),
        target_rir: String(payload.targetRir || existing.target_rir),
        superset_tag: payload.supersetTag ? String(payload.supersetTag) : null,
        remark: payload.remark ? String(payload.remark) : null,
      })
      .eq('id', id)
      .select()
      .single()
  );
  if (!updated) throw new Error('Failed to update exercise.');

  await upsertLibraryExercise(existing.user_id ?? '', {
    name,
    muscleGroup: updated.muscle_group,
    sets: updated.target_sets,
    reps: updated.target_reps,
    rir: updated.target_rir,
    remark: updated.remark,
  });
  return mapProgramExercise(updated);
}

export async function deleteProgramExercise(id: string): Promise<void> {
  const sb = getSupabase();
  const { error } = await sb.from('program_exercises').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

// ---------- exercise library ----------

export async function fetchLibrary(
  userId: string,
  opts?: { q?: string; muscle?: string }
): Promise<LibraryExercise[]> {
  const sb = getSupabase();
  let query = sb
    .from('exercises')
    .select('id, name, muscle_group, default_sets, default_reps, default_rir, default_remark')
    .eq('user_id', userId);
  const q = (opts?.q || '').trim();
  if (q) query = query.ilike('name', `%${q}%`);
  if (opts?.muscle && opts.muscle !== 'All') query = query.eq('muscle_group', opts.muscle);
  const lib = await rows<{
    id: string;
    name: string;
    muscle_group: string;
    default_sets: number | null;
    default_reps: string | null;
    default_rir: string | null;
    default_remark: string | null;
  }>(query.order('name', { ascending: true }).limit(200));
  return lib.map((r) => ({
    id: r.id,
    name: r.name,
    muscleGroup: r.muscle_group,
    defaultSets: r.default_sets,
    defaultReps: r.default_reps,
    defaultRir: r.default_rir,
    defaultRemark: r.default_remark,
  }));
}

// ---------- workouts ----------

export async function fetchActiveSession(userId: string): Promise<WorkoutSession | null> {
  const sb = getSupabase();
  const active = await row<{ id: string }>(
    sb
      .from('workout_sessions')
      .select('id')
      .eq('user_id', userId)
      .eq('status', 'in_progress')
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle()
  );
  if (!active) return null;
  return loadSessionFull(active.id, true);
}

export async function startWorkout(
  userId: string,
  opts: { programId?: string; freestyle?: boolean }
): Promise<WorkoutSession> {
  const sb = getSupabase();

  // Block duplicates: only one in_progress session at a time
  const existing = await rows<{ id: string }>(
    sb.from('workout_sessions').select('id').eq('user_id', userId)
      .eq('status', 'in_progress').limit(1)
  );
  if (existing.length > 0) {
    throw new Error('You already have a workout in progress. Resume or discard it first.');
  }

  let programName = 'Freestyle Workout';
  let planned: {
    exerciseId: string | null;
    sourceProgramExerciseId: string | null;
    name: string;
    muscleGroup: string;
    targetSets: number;
    targetReps: string;
    targetRir: string;
    supersetTag: string | null;
    remark: string | null;
  }[] = [];

  if (opts.programId) {
    const program = await row<RowProgram>(
      sb
        .from('programs')
        .select(
          'id, user_id, name, sort_order, program_exercises(id, program_id, exercise_id, name, muscle_group, target_sets, target_reps, target_rir, superset_tag, remark, sort_order)'
        )
        .eq('id', opts.programId)
        .maybeSingle()
    );
    if (!program || program.user_id !== userId) {
      throw new Error('Program not found.');
    }
    programName = program.name;
    planned = (program.program_exercises ?? [])
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((ex) => ({
        exerciseId: ex.exercise_id,
        sourceProgramExerciseId: ex.id,
        name: ex.name,
        muscleGroup: ex.muscle_group,
        targetSets: ex.target_sets,
        targetReps: ex.target_reps,
        targetRir: ex.target_rir,
        supersetTag: ex.superset_tag,
        remark: ex.remark,
      }));
  } else if (!opts.freestyle) {
    throw new Error('Specify programId or freestyle.');
  }

  // Last Session Reference: pre-fill starting weights from last time
  const prevMap = await buildPrevPerformanceMap(userId, planned.map((p) => p.name));

  const session = await row<RowSession>(
    sb
      .from('workout_sessions')
      .insert({
        user_id: userId,
        program_id: opts.programId || null,
        program_name: programName,
        workout_date: localDateStr(), // local timezone, never UTC
        status: 'in_progress',
        session_remark: null,
      })
      .select()
      .single()
  );
  if (!session) throw new Error('Failed to start workout.');

  // Create session_exercises + initial set_logs (pre-filled from last time)
  for (let idx = 0; idx < planned.length; idx++) {
    const p = planned[idx];
    const prev = prevMap.get(p.name.trim().toLowerCase());
    const startingWeight = prev && prev.weight > 0 ? prev.weight : 0;
    const targetRepsVal = firstTarget(p.targetReps, '8');
    const targetRirVal = firstTarget(p.targetRir, '1');
    const count = Math.max(1, p.targetSets);

    const created = await row<RowSessionExercise>(
      sb
        .from('session_exercises')
        .insert({
          user_id: userId,
          session_id: session.id,
          exercise_id: p.exerciseId,
          source_program_exercise_id: p.sourceProgramExerciseId,
          exercise_name: p.name,
          muscle_group: p.muscleGroup,
          target_reps: p.targetReps,
          target_rir: p.targetRir,
          superset_tag: p.supersetTag,
          remark: p.remark,
          sort_order: idx + 1,
        })
        .select()
        .single()
    );
    if (!created) throw new Error('Failed to start workout.');

    const setRows = Array.from({ length: count }).map((_, sIdx) => ({
      user_id: userId,
      session_id: session.id,
      session_exercise_id: created.id,
      set_number: sIdx + 1,
      weight: startingWeight,
      reps: Number(targetRepsVal) || 8,
      rir: Number(targetRirVal) || 1,
      is_completed: false,
    }));
    const { error: setErr } = await sb.from('set_logs').insert(setRows);
    if (setErr) throw new Error(`Failed to create planned sets: ${setErr.message}`);
  }

  const full = await loadSessionFull(session.id, true);
  if (!full) throw new Error('Failed to start workout.');
  return full;
}

export async function updateSessionRemark(sessionId: string, sessionRemark: string): Promise<void> {
  const sb = getSupabase();
  const { error } = await sb
    .from('workout_sessions')
    .update({ session_remark: sessionRemark ?? null })
    .eq('id', sessionId);
  if (error) throw new Error(error.message);
}

async function deleteSessionRow(sessionId: string, allowCompleted: boolean): Promise<void> {
  const sb = getSupabase();
  const session = await row<{ status: string }>(
    sb.from('workout_sessions').select('status').eq('id', sessionId).maybeSingle()
  );
  if (!session) return;
  if (session.status === 'completed' && !allowCompleted) {
    throw new Error('Completed sessions cannot be discarded.');
  }
  const { error } = await sb.from('workout_sessions').delete().eq('id', sessionId);
  if (error) throw new Error(error.message);
}

/** Discard an in-progress session. */
export async function discardSession(sessionId: string): Promise<void> {
  await deleteSessionRow(sessionId, false);
}

/** Delete a COMPLETED session from the Dashboard history (explicit opt-in). */
export async function deleteCompletedSession(sessionId: string): Promise<void> {
  await deleteSessionRow(sessionId, true);
}

export async function finishWorkout(
  sessionId: string
): Promise<{ prs: number; durationMinutes: number; totalSets: number }> {
  const sb = getSupabase();
  const session = await row<RowSession>(
    sb.from('workout_sessions').select(SESSION_NESTED_SELECT).eq('id', sessionId).maybeSingle()
  );
  if (!session) throw new Error('Session not found.');
  if (session.status === 'completed') throw new Error('Session already completed.');

  // Historical maxes per exercise name (from PRIOR completed sessions only)
  const history = await rows<RowSession>(
    sb
      .from('workout_sessions')
      .select(
        'id, session_exercises(exercise_name, set_logs(weight, reps))'
      )
      .eq('user_id', session.user_id)
      .eq('status', 'completed')
      .neq('id', sessionId)
      .order('workout_date', { ascending: false })
      .limit(120)
  );

  const histMax = new Map<string, { weight: number; e1rm: number }>();
  for (const h of history) {
    for (const ex of h.session_exercises ?? []) {
      const key = ex.exercise_name.trim().toLowerCase();
      for (const log of ex.set_logs ?? []) {
        const w = Number(log.weight) || 0;
        const e = calcE1rm(w, Number(log.reps) || 0);
        const cur = histMax.get(key) || { weight: 0, e1rm: 0 };
        cur.weight = Math.max(cur.weight, w);
        cur.e1rm = Math.max(cur.e1rm, e);
        histMax.set(key, cur);
      }
    }
  }

  let prCount = 0;
  let totalSets = 0;
  const prIds: string[] = [];
  const now = new Date();
  const durationMinutes = Math.max(
    1,
    Math.round((now.getTime() - new Date(session.started_at).getTime()) / 60000)
  );

  for (const ex of session.session_exercises ?? []) {
    const key = ex.exercise_name.trim().toLowerCase();
    const h = histMax.get(key) || { weight: 0, e1rm: 0 };
    for (const log of ex.set_logs ?? []) {
      totalSets += 1;
      if (!log.is_completed) continue;
      const w = Number(log.weight) || 0;
      if (w <= 0) continue;
      const e = calcE1rm(w, Number(log.reps) || 0);
      if (w > h.weight || e > h.e1rm) {
        prCount += 1;
        prIds.push(log.id);
      }
    }
  }
  if (prIds.length > 0) {
    const { error } = await sb.from('set_logs').update({ is_pr: true }).in('id', prIds);
    if (error) throw new Error(error.message);
  }

  const { error } = await sb
    .from('workout_sessions')
    .update({
      status: 'completed',
      completed_at: now.toISOString(),
      duration_minutes: durationMinutes,
      workout_date: session.workout_date || localDateStr(now),
    })
    .eq('id', sessionId);
  if (error) throw new Error(error.message);

  return { prs: prCount, durationMinutes, totalSets };
}

// ---------- session exercises ----------

/** Add (or Swap) an exercise from the library into today's session. */
export async function addSessionExercise(
  sessionId: string,
  payload: { exerciseId: string; entryTag: 'Added' | 'Swapped'; swapSessionExerciseId?: string }
): Promise<{ session: WorkoutSession; removedId?: string }> {
  const sb = getSupabase();
  const session = await row<{ id: string; user_id: string; status: string }>(
    sb.from('workout_sessions').select('id, user_id, status').eq('id', sessionId).maybeSingle()
  );
  if (!session || session.status !== 'in_progress') {
    throw new Error('Active session not found.');
  }

  const lib = await row<{
    id: string;
    user_id: string;
    name: string;
    muscle_group: string;
    default_sets: number | null;
    default_reps: string | null;
    default_rir: string | null;
    default_remark: string | null;
  }>(sb.from('exercises').select().eq('id', payload.exerciseId).maybeSingle());
  if (!lib || lib.user_id !== session.user_id) {
    throw new Error('Exercise not found in library.');
  }

  let sortOrder: number;
  let removedId: string | undefined;
  if (payload.entryTag === 'Swapped' && payload.swapSessionExerciseId) {
    const old = await row<{ id: string; sort_order: number }>(
      sb
        .from('session_exercises')
        .select('id, sort_order')
        .eq('id', payload.swapSessionExerciseId)
        .maybeSingle()
    );
    sortOrder = old?.sort_order ?? 0;
    if (old) {
      await sb.from('set_logs').delete().eq('session_exercise_id', old.id);
      await sb.from('session_exercises').delete().eq('id', old.id);
      removedId = old.id;
    }
  } else {
    const maxSort = await rows<{ sort_order: number }>(
      sb.from('session_exercises').select('sort_order').eq('session_id', sessionId)
        .order('sort_order', { ascending: false }).limit(1)
    );
    sortOrder = (maxSort[0]?.sort_order ?? 0) + 1;
  }

  // Pre-fill from library defaults + last performance
  const prevMap = await buildPrevPerformanceMap(session.user_id, [lib.name], session.id);
  const prev = prevMap.get(lib.name.trim().toLowerCase());
  const startingWeight = prev && prev.weight > 0 ? prev.weight : 0;
  const count = Math.max(1, lib.default_sets ?? 3);
  const targetRepsVal = firstTarget(lib.default_reps, '8');
  const targetRirVal = firstTarget(lib.default_rir, '1');

  const added = await row<RowSessionExercise>(
    sb
      .from('session_exercises')
      .insert({
        user_id: session.user_id,
        session_id: sessionId,
        exercise_id: lib.id,
        exercise_name: lib.name,
        muscle_group: lib.muscle_group,
        target_reps: lib.default_reps,
        target_rir: lib.default_rir,
        superset_tag: null,
        remark: lib.default_remark,
        entry_tag: payload.entryTag,
        sort_order: sortOrder,
      })
      .select('id')
      .single()
  );
  if (!added) throw new Error('Failed to add exercise.');

  const setRows = Array.from({ length: count }).map((_, sIdx) => ({
    user_id: session.user_id,
    session_id: sessionId,
    session_exercise_id: added.id,
    set_number: sIdx + 1,
    weight: startingWeight,
    reps: Number(targetRepsVal) || 8,
    rir: Number(targetRirVal) || 1,
    is_completed: false,
  }));
  const { error: setErr } = await sb.from('set_logs').insert(setRows);
  if (setErr) throw new Error(`Failed to create sets: ${setErr.message}`);

  const full = await loadSessionFull(sessionId, true);
  if (!full) throw new Error('Failed to add exercise.');
  return { session: full, removedId };
}

export async function updateSessionExerciseRemark(id: string, remark: string): Promise<void> {
  const sb = getSupabase();
  const { error } = await sb
    .from('session_exercises')
    .update({ remark: remark ?? null })
    .eq('id', id);
  if (error) throw new Error(error.message);
}

export async function removeSessionExercise(id: string): Promise<void> {
  const sb = getSupabase();
  await sb.from('set_logs').delete().eq('session_exercise_id', id);
  const { error } = await sb.from('session_exercises').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

// ---------- sets ----------

/** +1 Set: clones the last set's weight / reps / RIR (is_completed = false). */
export async function addSet(sessionExerciseId: string): Promise<SetLog> {
  const sb = getSupabase();
  const ex = await row<{ id: string; user_id: string; session_id: string }>(
    sb
      .from('session_exercises')
      .select('id, user_id, session_id')
      .eq('id', sessionExerciseId)
      .maybeSingle()
  );
  if (!ex) throw new Error('Exercise not found.');

  const last = await row<RowSetLog>(
    sb
      .from('set_logs')
      .select('id, session_exercise_id, set_number, weight, reps, rir, is_completed, is_pr')
      .eq('session_exercise_id', sessionExerciseId)
      .order('set_number', { ascending: false })
      .limit(1)
      .maybeSingle()
  );

  const created = await row<RowSetLog>(
    sb
      .from('set_logs')
      .insert({
        user_id: ex.user_id,
        session_id: ex.session_id,
        session_exercise_id: ex.id,
        set_number: (last?.set_number ?? 0) + 1,
        weight: last?.weight ?? 0,
        reps: last?.reps ?? 8,
        rir: last?.rir ?? 1,
        is_completed: false,
      })
      .select()
      .single()
  );
  if (!created) throw new Error('Failed to add set.');
  return mapSet(created);
}

/** Live syncing: weight / reps / rir / is_completed edits. */
export async function updateSet(
  id: string,
  patch: Partial<{ weight: number; reps: number; rir: number | null; isCompleted: boolean }>
): Promise<SetLog> {
  const sb = getSupabase();
  const data: Record<string, unknown> = {};
  if (patch.weight !== undefined) data.weight = Math.max(0, Number(patch.weight) || 0);
  if (patch.reps !== undefined) data.reps = Math.max(0, Math.round(Number(patch.reps) || 0));
  if (patch.rir !== undefined) {
    data.rir =
      patch.rir === null || (patch.rir as unknown as string) === ''
        ? null
        : Math.max(0, Math.min(10, Math.round(Number(patch.rir) || 0)));
  }
  if (typeof patch.isCompleted === 'boolean') data.is_completed = patch.isCompleted;

  const updated = await row<RowSetLog>(
    sb.from('set_logs').update(data).eq('id', id).select().single()
  );
  if (!updated) throw new Error('Failed to save set.');
  return mapSet(updated);
}

/** -Set: removes a specific set row. */
export async function deleteSet(id: string): Promise<void> {
  const sb = getSupabase();
  const { error } = await sb.from('set_logs').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

// ---------- dashboard ----------

// ---- local-timezone Mon–Sun week helpers ----

function mondayOf(d: Date): Date {
  const date = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = date.getDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? 6 : day - 1;
  date.setDate(date.getDate() - diff);
  return date;
}

function addDays(d: Date, n: number): Date {
  const c = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  c.setDate(c.getDate() + n);
  return c;
}

function fmtShort(d: Date): string {
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** "6–10" -> 10, "8" -> 8, "8-12" -> 12 (last number in the string) */
function upperRepBound(target: string): number | null {
  const nums = target.match(/\d+/g);
  if (!nums || nums.length === 0) return null;
  const n = Number(nums[nums.length - 1]);
  return Number.isFinite(n) ? n : null;
}

async function computeStatsFromTables(
  userId: string,
  startStr: string,
  endStr: string,
  prevStartStr: string,
  prevEndStr: string
): Promise<{ exerciseStats: ExerciseDailyStat[]; muscleVolume: MuscleVolumeRow[]; totalSets: number; lastWeekSets: number }> {
  // Fallback for projects without the SQL views: aggregate from raw tables.
  const sb = getSupabase();
  const sessions = await rows<RowSession>(
    sb
      .from('workout_sessions')
      .select(
        'id, workout_date, session_exercises(exercise_name, muscle_group, sort_order, set_logs(weight, reps, rir, is_completed, is_pr))'
      )
      .eq('user_id', userId)
      .eq('status', 'completed')
      .order('workout_date', { ascending: true })
      .limit(400)
  );

  const inRange = (d: string, a: string, b: string) => d >= a && d <= b;
  let totalSets = 0;
  let lastWeekSets = 0;
  const muscleMap = new Map<string, number>();
  const statMap = new Map<string, ExerciseDailyStat>();

  for (const s of sessions) {
    const thisWeek = inRange(s.workout_date, startStr, endStr);
    const prevWeek = inRange(s.workout_date, prevStartStr, prevEndStr);
    for (const ex of s.session_exercises ?? []) {
      const logs = ex.set_logs ?? [];
      const done = logs.filter((l) => l.is_completed);

      if (thisWeek) {
        totalSets += done.length;
        const mg = ex.muscle_group || 'Other';
        muscleMap.set(mg, (muscleMap.get(mg) ?? 0) + done.length);
      } else if (prevWeek) {
        lastWeekSets += done.length;
      }

      // v_exercise_daily_stats equivalent (completed sets only)
      if (done.length === 0) continue;
      const key = `${s.workout_date}|${ex.exercise_name.trim().toLowerCase()}`;
      let acc = statMap.get(key);
      if (!acc) {
        acc = {
          workoutDate: s.workout_date,
          exerciseName: ex.exercise_name.trim(),
          muscleGroup: ex.muscle_group || 'Other',
          topSetWeight: 0,
          topSetReps: 0,
          topSetRir: null,
          maxE1rm: 0,
          totalVolume: 0,
          completedSets: 0,
          hasPr: false,
        };
        statMap.set(key, acc);
      }
      for (const log of done) {
        const w = Number(log.weight) || 0;
        const r = Number(log.reps) || 0;
        const e = calcE1rm(w, r);
        acc.completedSets += 1;
        acc.totalVolume += Math.round(w * r * 100) / 100;
        if (e > acc.maxE1rm) acc.maxE1rm = Math.round(e * 100) / 100;
        const better = w > acc.topSetWeight || (w === acc.topSetWeight && r > acc.topSetReps);
        if (better) {
          acc.topSetWeight = w;
          acc.topSetReps = r;
          acc.topSetRir = log.rir;
        }
        if (log.is_pr) acc.hasPr = true;
      }
    }
  }

  const exerciseStats = [...statMap.values()].sort((a, b) =>
    a.workoutDate.localeCompare(b.workoutDate)
  );
  const muscleVolume: MuscleVolumeRow[] = [...muscleMap.entries()]
    .map(([muscleGroup, completedSets]) => ({ muscleGroup, completedSets }))
    .sort((a, b) => b.completedSets - a.completedSets);

  return { exerciseStats, muscleVolume, totalSets, lastWeekSets };
}

/**
 * Dashboard analytics — built on the existing Supabase views:
 *   - v_exercise_daily_stats  (per workout_date + exercise_name)
 *   - v_weekly_muscle_volume  (per week_start + muscle_group)
 * plus the weekly KPI snapshot from workout_sessions / set_logs.
 * Falls back to raw-table aggregation if the views are missing.
 */
export async function fetchDashboard(userId: string): Promise<DashboardData> {
  const sb = getSupabase();

  const settings = await row<RowSettings>(
    sb
      .from('user_settings')
      .select('weekly_session_target')
      .eq('user_id', userId)
      .maybeSingle()
  );
  const weeklyTarget = settings?.weekly_session_target ?? 4;

  const now = new Date();
  const weekStart = mondayOf(now);
  const weekEnd = addDays(weekStart, 6);
  const prevStart = addDays(weekStart, -7);
  const prevEnd = addDays(prevStart, 6);
  const startStr = localDateStr(weekStart);
  const endStr = localDateStr(weekEnd);
  const prevStartStr = localDateStr(prevStart);

  // ---- KPIs: sessions done this week + new PRs ----
  const sessionRows = await rows<{ id: string; program_name: string; workout_date: string }>(
    sb
      .from('workout_sessions')
      .select('id, program_name, workout_date')
      .eq('user_id', userId)
      .eq('status', 'completed')
      .order('workout_date', { ascending: false })
      .limit(400)
  );
  const weekSessions = sessionRows.filter(
    (s) => s.workout_date >= startStr && s.workout_date <= endStr
  );
  const sessionsDone = weekSessions.length;

  let newPrs = 0;
  const prProgramNames: string[] = [];
  if (weekSessions.length > 0) {
    const prRows = await rows<{ session_id: string }>(
      sb
        .from('set_logs')
        .select('session_id')
        .eq('user_id', userId)
        .eq('is_pr', true)
        .in('session_id', weekSessions.map((s) => s.id))
    );
    newPrs = prRows.length;
    for (const pr of prRows) {
      const name = weekSessions.find((s) => s.id === pr.session_id)?.program_name;
      if (name && !prProgramNames.includes(name)) prProgramNames.push(name);
    }
  }

  // ---- view-backed stats (with raw-table fallback) ----
  let exerciseStats: ExerciseDailyStat[];
  let muscleVolume: MuscleVolumeRow[];
  let totalSets: number;
  let lastWeekSets: number;
  try {
    const statRows = await rows<{
      workout_date: string;
      exercise_name: string;
      muscle_group: string;
      top_set_weight: number;
      top_set_reps: number;
      top_set_rir: number | null;
      max_e1rm: number;
      total_volume: number;
      completed_sets: number;
      has_pr: boolean;
    }>(
      sb
        .from('v_exercise_daily_stats')
        .select(
          'workout_date, exercise_name, muscle_group, top_set_weight, top_set_reps, top_set_rir, max_e1rm, total_volume, completed_sets, has_pr'
        )
        .eq('user_id', userId)
        .order('workout_date', { ascending: true })
    );
    exerciseStats = statRows.map((r) => ({
      workoutDate: r.workout_date,
      exerciseName: r.exercise_name,
      muscleGroup: r.muscle_group,
      topSetWeight: Number(r.top_set_weight) || 0,
      topSetReps: Number(r.top_set_reps) || 0,
      topSetRir: r.top_set_rir,
      maxE1rm: Number(r.max_e1rm) || 0,
      totalVolume: Number(r.total_volume) || 0,
      completedSets: Number(r.completed_sets) || 0,
      hasPr: Boolean(r.has_pr),
    }));

    const volRows = await rows<{
      week_start: string;
      muscle_group: string;
      completed_sets: number;
    }>(
      sb
        .from('v_weekly_muscle_volume')
        .select('week_start, muscle_group, completed_sets')
        .eq('user_id', userId)
        .in('week_start', [startStr, prevStartStr])
    );
    totalSets = volRows
      .filter((r) => r.week_start === startStr)
      .reduce((acc, r) => acc + (Number(r.completed_sets) || 0), 0);
    lastWeekSets = volRows
      .filter((r) => r.week_start === prevStartStr)
      .reduce((acc, r) => acc + (Number(r.completed_sets) || 0), 0);
    muscleVolume = volRows
      .filter((r) => r.week_start === startStr)
      .map((r) => ({ muscleGroup: r.muscle_group, completedSets: Number(r.completed_sets) || 0 }))
      .sort((a, b) => b.completedSets - a.completedSets);
  } catch {
    // Views missing/unreachable — compute the same numbers from raw tables.
    const fallback = await computeStatsFromTables(
      userId,
      startStr,
      endStr,
      prevStartStr,
      localDateStr(prevEnd)
    );
    exerciseStats = fallback.exerciseStats;
    muscleVolume = fallback.muscleVolume;
    totalSets = fallback.totalSets;
    lastWeekSets = fallback.lastWeekSets;
  }

  // target_reps upper bounds from program_exercises (for "Ready to progress")
  const pex = await rows<{ name: string; target_reps: string }>(
    sb.from('program_exercises').select('name, target_reps').eq('user_id', userId)
  );
  const repTargets: Record<string, number | null> = {};
  for (const p of pex) {
    const k = p.name.trim().toLowerCase();
    const bound = upperRepBound(p.target_reps ?? '');
    if (bound == null) continue;
    repTargets[k] = Math.max(repTargets[k] ?? 0, bound);
  }

  return {
    weekStart: startStr,
    weekEnd: endStr,
    weekLabel: `${fmtShort(weekStart)} – ${fmtShort(weekEnd)}`,
    sessionsDone,
    weeklyTarget,
    totalSets,
    lastWeekSets,
    setsDelta: totalSets - lastWeekSets,
    newPrs,
    prPrograms: prProgramNames.slice(0, 2).join(' & ') || 'No PRs yet',
    muscleVolume,
    exerciseStats,
    repTargets,
  };
}

// ---------- history ----------

/** Completed workout history for the Dashboard tab (latest 30 sessions). */
export async function fetchHistory(userId: string): Promise<HistorySession[]> {
  const sb = getSupabase();
  const sessions = await rows<RowSession>(
    sb
      .from('workout_sessions')
      .select(
        'id, program_name, workout_date, duration_minutes, ' +
          'session_exercises(id, exercise_name, muscle_group, sort_order, ' +
          'set_logs(id, set_number, weight, reps, rir, is_completed, is_pr))'
      )
      .eq('user_id', userId)
      .eq('status', 'completed')
      .order('workout_date', { ascending: false })
      .limit(30)
  );

  return sessions.map((s) => {
    const exercises = (s.session_exercises ?? [])
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((ex) => ({
        id: ex.id,
        exerciseName: ex.exercise_name,
        muscleGroup: ex.muscle_group,
        setLogs: (ex.set_logs ?? [])
          .sort((a, b) => a.set_number - b.set_number)
          .map(mapSet),
      }));

    let completedSets = 0;
    let hasPr = false;
    let bestSet: HistorySession['bestSet'] = null;
    for (const ex of exercises) {
      for (const l of ex.setLogs) {
        if (l.isPr) hasPr = true;
        if (!l.isCompleted) continue;
        completedSets += 1;
        const w = Number(l.weight) || 0;
        if (w <= 0) continue;
        if (!bestSet || w > bestSet.weight || (w === bestSet.weight && l.reps > bestSet.reps)) {
          bestSet = { exerciseName: ex.exerciseName, weight: w, reps: l.reps, rir: l.rir };
        }
      }
    }

    return {
      id: s.id,
      programName: s.program_name,
      workoutDate: s.workout_date,
      durationMinutes: s.duration_minutes,
      completedSets,
      hasPr,
      bestSet,
      exercises,
    };
  });
}
