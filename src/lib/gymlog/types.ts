// GymLog shared types — these mirror the Supabase schema column-for-column.

export type Settings = {
  weeklySessionTarget: number;
  defaultRestSeconds: number;
  autoStartRest: boolean;
};

export type ProgramExercise = {
  id: string;
  programId: string;
  exerciseId: string | null;
  name: string;
  muscleGroup: string;
  targetSets: number;
  targetReps: string;
  targetRir: string;
  supersetTag: string | null;
  remark: string | null;
  sortOrder: number;
};

export type Program = {
  id: string;
  name: string;
  sortOrder: number;
  exercises: ProgramExercise[];
};

export type SetLog = {
  id: string;
  sessionExerciseId: string;
  setNumber: number;
  weight: number;
  reps: number;
  rir: number | null;
  isCompleted: boolean;
  isPr: boolean;
};

export type PrevPerformance = {
  weight: number;
  reps: number;
  rir: number | null;
  date: string; // YYYY-MM-DD
};

export type SessionExercise = {
  id: string;
  sessionId: string;
  exerciseId: string | null;
  exerciseName: string;
  muscleGroup: string;
  targetReps: string | null;
  targetRir: string | null;
  supersetTag: string | null;
  remark: string | null;
  entryTag: 'Added' | 'Swapped' | null;
  sortOrder: number;
  prev: PrevPerformance | null;
  setLogs: SetLog[];
};

export type WorkoutSession = {
  id: string;
  programId: string | null;
  programName: string;
  workoutDate: string;
  status: 'in_progress' | 'completed';
  startedAt: string;
  sessionRemark: string | null;
  exercises: SessionExercise[];
};

export type LibraryExercise = {
  id: string;
  name: string;
  muscleGroup: string;
  defaultSets: number | null;
  defaultReps: string | null;
  defaultRir: string | null;
  defaultRemark: string | null;
};

export type Bootstrap = {
  settings: Settings;
  programs: Program[];
  activeSession: WorkoutSession | null;
};

export type ExerciseDailyStat = {
  workoutDate: string;
  exerciseName: string;
  muscleGroup: string;
  topSetWeight: number;
  topSetReps: number;
  topSetRir: number | null;
  maxE1rm: number;
  totalVolume: number;
  completedSets: number;
  hasPr: boolean;
};

export type MuscleVolumeRow = { muscleGroup: string; completedSets: number };

export type DashboardData = {
  weekStart: string;
  weekEnd: string;
  weekLabel: string;
  sessionsDone: number;
  weeklyTarget: number;
  totalSets: number;
  lastWeekSets: number;
  setsDelta: number;
  newPrs: number;
  prPrograms: string;
  muscleVolume: MuscleVolumeRow[];
  exerciseStats: ExerciseDailyStat[];
  repTargets: Record<string, number | null>;
};

export type HistorySet = {
  id: string;
  setNumber: number;
  weight: number;
  reps: number;
  rir: number | null;
  isCompleted: boolean;
  isPr: boolean;
};

export type HistoryExercise = {
  id: string;
  exerciseName: string;
  muscleGroup: string;
  setLogs: HistorySet[];
};

export type HistorySession = {
  id: string;
  programName: string;
  workoutDate: string;
  durationMinutes: number | null;
  completedSets: number;
  hasPr: boolean;
  bestSet: { exerciseName: string; weight: number; reps: number; rir: number | null } | null;
  exercises: HistoryExercise[];
};

export const MUSCLE_GROUPS = [
  'Back',
  'Chest',
  'Shoulders',
  'Quads',
  'Hamstrings',
  'Glutes',
  'Calves',
  'Arms',
] as const;

export type AuthUser = { userId: string; email: string };
