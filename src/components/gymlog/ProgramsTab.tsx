'use client';

import { useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  FileText,
  GripVertical,
  Loader2,
  LogOut,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { Program, ProgramExercise } from '@/lib/gymlog/types';
import { programMuscles } from '@/lib/gymlog/utils';
import {
  addProgramExercise,
  createProgram,
  deleteProgram,
  deleteProgramExercise,
  loadSampleTemplate,
  renameProgram,
  reorderProgramExercises,
  updateProgramExercise,
} from '@/lib/gymlog/api';
import ExerciseModal, { type ExerciseFormPayload } from './ExerciseModal';
import ConfirmDialog from './ConfirmDialog';

export default function ProgramsTab({
  userId,
  programs,
  setPrograms,
  editingProgramId,
  setEditingProgramId,
  onStartProgram,
  onSignOut,
  onError,
}: {
  userId: string;
  programs: Program[];
  setPrograms: React.Dispatch<React.SetStateAction<Program[]>>;
  editingProgramId: string | null;
  setEditingProgramId: (id: string | null) => void;
  onStartProgram: (programId: string) => void;
  onSignOut: () => void;
  onError: (message: string) => void;
}) {
  const msgOf = (err: unknown, fallback: string) =>
    err instanceof Error && err.message ? err.message : fallback;
  const [creating, setCreating] = useState(false);
  const [loadingTemplate, setLoadingTemplate] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingExercise, setEditingExercise] = useState<ProgramExercise | null>(null);
  const [savingExercise, setSavingExercise] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Program | null>(null);
  const [deleting, setDeleting] = useState(false);

  const renameTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const currentProgram = useMemo(
    () => programs.find((p) => p.id === editingProgramId) || null,
    [programs, editingProgramId]
  );

  const getTotalSets = (program: Program) =>
    program.exercises.reduce((sum, ex) => sum + Number(ex.targetSets || 0), 0);

  // Create a new custom training day and open it in the editor
  const handleCreateDay = async () => {
    if (creating) return;
    setCreating(true);
    try {
      const created = await createProgram(
        userId,
        `Custom Day ${programs.length + 1}`
      );
      setPrograms((prev) => [...prev, created]);
      setEditingProgramId(created.id);
    } catch (err) {
      console.error(err);
      onError(`Could not create program: ${msgOf(err, 'unknown error')}`);
    } finally {
      setCreating(false);
    }
  };

  // Load Sample Upper/Lower Template (1-tap, only when list is empty)
  const handleLoadTemplate = async () => {
    if (loadingTemplate) return;
    setLoadingTemplate(true);
    try {
      const created = await loadSampleTemplate(userId);
      setPrograms((prev) => [...prev, ...created]);
    } catch (err) {
      console.error(err);
      onError(`Could not load template: ${msgOf(err, 'unknown error')}`);
    } finally {
      setLoadingTemplate(false);
    }
  };

  // Inline rename — optimistic + debounced PATCH
  const handleRename = (name: string) => {
    if (!currentProgram) return;
    const id = currentProgram.id;
    setPrograms((prev) => prev.map((p) => (p.id === id ? { ...p, name } : p)));
    const timers = renameTimers.current;
    const existing = timers.get(id);
    if (existing) clearTimeout(existing);
    timers.set(
      id,
      setTimeout(() => {
        renameProgram(id, name).catch((err) => {
          console.error(err);
          onError(`Rename failed: ${msgOf(err, 'unknown error')}`);
        });
        timers.delete(id);
      }, 500)
    );
  };

  // Reorder exercises up / down within a program
  const handleMoveExercise = async (index: number, direction: -1 | 1) => {
    if (!currentProgram) return;
    const target = index + direction;
    if (target < 0 || target >= currentProgram.exercises.length) return;
    const ordered = [...currentProgram.exercises];
    const [moved] = ordered.splice(index, 1);
    ordered.splice(target, 0, moved);
    const id = currentProgram.id;
    setPrograms((prev) =>
      prev.map((p) => (p.id === id ? { ...p, exercises: ordered } : p))
    );
    try {
      await reorderProgramExercises(id, ordered.map((ex) => ex.id));
    } catch (err) {
      console.error(err);
      onError(`Reorder failed: ${msgOf(err, 'unknown error')}`);
    }
  };

  const handleDeleteExercise = async (exId: string) => {
    if (!currentProgram) return;
    const id = currentProgram.id;
    setPrograms((prev) =>
      prev.map((p) =>
        p.id === id ? { ...p, exercises: p.exercises.filter((ex) => ex.id !== exId) } : p
      )
    );
    try {
      await deleteProgramExercise(exId);
    } catch (err) {
      console.error(err);
      onError(`Could not delete exercise: ${msgOf(err, 'unknown error')}`);
    }
  };

  const openAddModal = () => {
    setEditingExercise(null);
    setModalOpen(true);
  };

  const openEditModal = (ex: ProgramExercise) => {
    setEditingExercise(ex);
    setModalOpen(true);
  };

  const handleSaveExercise = async (payload: ExerciseFormPayload) => {
    if (!currentProgram || savingExercise) return;
    setSavingExercise(true);
    try {
      if (editingExercise) {
        const updated = await updateProgramExercise(editingExercise.id, payload);
        setPrograms((prev) =>
          prev.map((p) =>
            p.id !== currentProgram.id
              ? p
              : {
                  ...p,
                  exercises: p.exercises.map((ex) =>
                    ex.id === updated.id ? { ...ex, ...updated } : ex
                  ),
                }
          )
        );
      } else {
        const added = await addProgramExercise(currentProgram.id, payload);
        setPrograms((prev) =>
          prev.map((p) =>
            p.id !== currentProgram.id
              ? p
              : { ...p, exercises: [...p.exercises, added] }
          )
        );
      }
      setModalOpen(false);
      setEditingExercise(null);
    } catch (err) {
      console.error(err);
      onError(`Could not save exercise: ${msgOf(err, 'unknown error')}`);
    } finally {
      setSavingExercise(false);
    }
  };

  const handleDeleteProgram = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await deleteProgram(deleteTarget.id);
      setPrograms((prev) => prev.filter((p) => p.id !== deleteTarget.id));
      if (editingProgramId === deleteTarget.id) setEditingProgramId(null);
      setDeleteTarget(null);
    } catch (err) {
      console.error(err);
      onError(`Could not delete program: ${msgOf(err, 'unknown error')}`);
    } finally {
      setDeleting(false);
    }
  };

  // ---------- SCREEN A: MY PROGRAMS LIST ----------
  if (!currentProgram) {
    return (
      <div className="flex-1 space-y-4 overflow-y-auto px-4 pb-28 pt-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h1 className="text-[28px] font-bold tracking-tight text-[#222222]">Programs</h1>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onSignOut}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#222222]/12 bg-white/90 text-[#222222]/55 transition hover:bg-[#FEC674]/30 hover:text-[#222222] cursor-pointer"
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut className="h-4 w-4" />
            </button>
            <button
              onClick={handleCreateDay}
              disabled={creating}
              className="flex items-center gap-1.5 rounded-full border border-[#222222]/10 bg-[#FBAB57] px-3.5 py-2 text-xs font-bold text-[#222222] shadow-sm transition hover:bg-[#FEC674] active:scale-95 disabled:opacity-60 cursor-pointer"
            >
              {creating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4 stroke-[2.5]" />
              )}
              <span>Create Day</span>
            </button>
          </div>
        </div>

        <p className="text-xs leading-relaxed text-[#222222]/65">
          Build any split you want (Upper/Lower, PPL, Full Body).
        </p>

        {programs.length === 0 ? (
          <div className="flex flex-col items-center rounded-2xl border border-[#222222]/12 bg-white/90 px-5 py-10 text-center shadow-xs">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FFF3E2]">
              <GripVertical className="h-5 w-5 text-[#FBAB57]" />
            </div>
            <p className="text-sm font-bold text-[#222222]">No programs yet</p>
            <p className="mt-1 text-xs leading-relaxed text-[#222222]/60">
              Create your first training day from scratch, or load a proven Upper/Lower split in one tap.
            </p>
            <button
              onClick={handleLoadTemplate}
              disabled={loadingTemplate}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-[#222222]/10 bg-[#FBAB57] px-4 py-2.5 text-xs font-bold text-[#222222] shadow-sm transition hover:bg-[#FEC674] active:scale-95 disabled:opacity-60 cursor-pointer"
            >
              {loadingTemplate ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              <span>Load Sample Upper/Lower Template</span>
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {programs.map((program) => (
              <div
                key={program.id}
                onClick={() => setEditingProgramId(program.id)}
                className="group cursor-pointer rounded-2xl border border-[#222222]/12 bg-white/90 p-4 shadow-xs transition hover:border-[#FBAB57]"
              >
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-2">
                    <GripVertical className="h-4 w-4 shrink-0 text-[#222222]/35" />
                    <h2 className="text-base font-bold text-[#222222] transition group-hover:text-[#D97706]">
                      {program.name}
                    </h2>
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingProgramId(program.id);
                    }}
                    className="rounded-lg p-1 text-[#222222]/50 transition hover:text-[#222222]"
                    aria-label={`Options for ${program.name}`}
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </button>
                </div>

                <div className="mt-2.5 flex flex-wrap gap-1.5 pl-6">
                  {programMuscles(program.exercises).map((muscle) => (
                    <span
                      key={muscle}
                      className="rounded-md border border-[#222222]/10 bg-[#FFF3E2] px-2.5 py-0.5 text-[11px] font-semibold text-[#222222]/85"
                    >
                      {muscle}
                    </span>
                  ))}
                </div>

                <div className="mt-3.5 flex items-center justify-between pl-6">
                  <div className="text-xs tabular-nums text-[#222222]/70">
                    <span className="rounded bg-[#FEC674]/40 px-1.5 py-0.5 font-bold text-[#222222]">
                      {getTotalSets(program)}
                    </span>{' '}
                    target sets <span className="mx-1 text-[#222222]/30">·</span>{' '}
                    {program.exercises.length} exercises
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onStartProgram(program.id);
                    }}
                    className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#222222]/10 bg-[#FBAB57] text-[#222222] shadow-sm transition hover:bg-[#FEC674] active:scale-95 cursor-pointer"
                    aria-label={`Start ${program.name}`}
                  >
                    <Play className="ml-0.5 h-4 w-4 fill-current" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="mt-5 flex items-center justify-center gap-1.5 text-[11px] text-[#222222]/50">
          <GripVertical className="h-3.5 w-3.5" />
          <span>Your split. Your rules.</span>
        </div>
      </div>
    );
  }

  // ---------- SCREEN B: PROGRAM EDITOR ----------
  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 items-center justify-between border-b border-[#222222]/12 bg-[#FFF3E2]/95 px-4 py-3 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setEditingProgramId(null)}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#222222]/12 bg-white/90 text-[#222222] transition hover:bg-[#FEC674]/30 cursor-pointer"
            aria-label="Back to programs"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={currentProgram.name}
                onChange={(e) => handleRename(e.target.value)}
                aria-label="Program name"
                className="w-36 bg-transparent text-lg font-bold text-[#222222] focus:border-b-2 focus:border-[#FBAB57] focus:outline-none"
              />
              <Pencil className="h-3.5 w-3.5 text-[#222222]/50" />
            </div>
            <span className="block text-[10px] font-bold uppercase tracking-wider text-[#222222]/55">
              Program Name
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setDeleteTarget(currentProgram)}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#222222]/12 bg-white/90 text-[#222222]/60 transition hover:bg-[#FBAB57]/25 hover:text-red-600 cursor-pointer"
            aria-label="Delete program"
          >
            <Trash2 className="h-4 w-4" />
          </button>
          <button
            onClick={() => setEditingProgramId(null)}
            className="rounded-full border border-[#222222]/10 bg-[#FBAB57] px-4 py-2 text-xs font-bold text-[#222222] transition hover:bg-[#FEC674] active:scale-95 cursor-pointer"
          >
            Save
          </button>
        </div>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto px-4 pb-28 pt-3">
        <div className="mb-1 flex items-center gap-2.5 text-xs tabular-nums text-[#222222]/70">
          <span className="rounded border border-[#FBAB57]/50 bg-[#FEC674]/45 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#222222]">
            Custom Day
          </span>
          <span>{currentProgram.exercises.length} exercises</span>
          <span className="text-[#222222]/30">·</span>
          <span>{getTotalSets(currentProgram)} target sets</span>
        </div>

        {currentProgram.exercises.length === 0 && (
          <div className="rounded-2xl border border-dashed border-[#222222]/20 bg-white/70 px-4 py-6 text-center text-xs text-[#222222]/60">
            No exercises yet. Add your first movement below.
          </div>
        )}

        {currentProgram.exercises.map((exercise, index) => (
          <div
            key={exercise.id}
            className="rounded-2xl border border-[#222222]/12 bg-white/90 p-3.5 shadow-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <div className="flex flex-col text-[#222222]/45">
                  <button
                    onClick={() => handleMoveExercise(index, -1)}
                    disabled={index === 0}
                    className="cursor-pointer transition hover:text-[#222222] disabled:opacity-25"
                    aria-label="Move exercise up"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={() => handleMoveExercise(index, 1)}
                    disabled={index === currentProgram.exercises.length - 1}
                    className="cursor-pointer transition hover:text-[#222222] disabled:opacity-25"
                    aria-label="Move exercise down"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                </div>

                <h3 className="truncate text-sm font-bold text-[#222222]">{exercise.name}</h3>

                {exercise.supersetTag && (
                  <span className="shrink-0 rounded border border-[#FBAB57] bg-[#FBAB57]/30 px-1.5 py-0.5 text-[10px] font-bold text-[#222222]">
                    {exercise.supersetTag}
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  onClick={() => openEditModal(exercise)}
                  className="rounded-lg p-1.5 text-[#222222]/55 transition hover:bg-[#FFF3E2] hover:text-[#222222] cursor-pointer"
                  aria-label={`Edit ${exercise.name}`}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => handleDeleteExercise(exercise.id)}
                  className="rounded-lg p-1.5 text-[#222222]/55 transition hover:bg-[#FFF3E2] hover:text-red-600 cursor-pointer"
                  aria-label={`Remove ${exercise.name}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-1.5 tabular-nums">
              <span className="rounded-lg border border-[#222222]/12 bg-[#FFF3E2] px-2.5 py-1 text-[11px] font-semibold text-[#222222]">
                {exercise.targetSets} Sets
              </span>
              <span className="rounded-lg border border-[#222222]/12 bg-[#FFF3E2] px-2.5 py-1 text-[11px] font-semibold text-[#222222]">
                {exercise.targetReps} Reps
              </span>
              <span className="rounded-lg border border-[#222222]/12 bg-[#FFF3E2] px-2.5 py-1 text-[11px] font-semibold text-[#222222]">
                RIR {exercise.targetRir}
              </span>
              <span className="rounded-lg border border-[#FBAB57]/50 bg-[#FEC674]/45 px-2.5 py-1 text-[11px] font-bold text-[#222222]">
                {exercise.muscleGroup}
              </span>
            </div>

            {exercise.remark && (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-[#222222]/10 bg-[#FFF3E2] p-2.5">
                <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#FBAB57]" />
                <p className="text-[11px] leading-relaxed text-[#222222]/75">{exercise.remark}</p>
              </div>
            )}
          </div>
        ))}

        <button
          onClick={openAddModal}
          className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-[#FBAB57] bg-[#FBAB57]/15 py-3.5 text-xs font-bold text-[#222222] transition hover:bg-[#FBAB57]/25 cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          <span>Add Exercise</span>
        </button>
      </div>

      <ExerciseModal
        open={modalOpen}
        editing={editingExercise}
        saving={savingExercise}
        onClose={() => {
          setModalOpen(false);
          setEditingExercise(null);
        }}
        onSave={handleSaveExercise}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title={`Delete "${deleteTarget?.name ?? ''}"?`}
        message="This removes the training day and its exercises. Logged workout history is kept."
        confirmLabel="Delete Day"
        loading={deleting}
        onConfirm={handleDeleteProgram}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
