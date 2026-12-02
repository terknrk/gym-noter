'use client';

import { useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { MUSCLE_GROUPS, type ProgramExercise } from '@/lib/gymlog/types';

export type ExerciseFormPayload = {
  name: string;
  muscleGroup: string;
  targetSets: number;
  targetReps: string;
  targetRir: string;
  supersetTag: string;
  remark: string;
};

const emptyForm: ExerciseFormPayload = {
  name: '',
  muscleGroup: 'Back',
  targetSets: 4,
  targetReps: '6–10',
  targetRir: '1–2',
  supersetTag: '',
  remark: '',
};

export default function ExerciseModal({
  open,
  editing,
  saving,
  onClose,
  onSave,
}: {
  open: boolean;
  editing: ProgramExercise | null;
  saving: boolean;
  onClose: () => void;
  onSave: (payload: ExerciseFormPayload) => void;
}) {
  const [form, setForm] = useState<ExerciseFormPayload>(emptyForm);
  const [initializedFor, setInitializedFor] = useState<string | null>(null);

  // Re-initialize the form whenever the modal opens for a different target
  // (adjusting state during render — recommended over setState-in-effect).
  const modalKey = open ? editing?.id ?? 'new' : null;
  if (open && modalKey !== initializedFor) {
    setInitializedFor(modalKey);
    setForm(
      editing
        ? {
            name: editing.name,
            muscleGroup: editing.muscleGroup,
            targetSets: editing.targetSets,
            targetReps: editing.targetReps,
            targetRir: editing.targetRir,
            supersetTag: editing.supersetTag || '',
            remark: editing.remark || '',
          }
        : emptyForm
    );
  }

  if (!open) return null;

  const field =
    'w-full rounded-xl border border-[#222222]/15 bg-white px-3 py-2 text-sm font-bold text-[#222222] placeholder:font-normal placeholder:text-[#222222]/40 focus:border-[#FBAB57] focus:outline-none';
  const fieldSm =
    'w-full rounded-xl border border-[#222222]/15 bg-white px-3 py-2.5 text-sm text-[#222222] placeholder:text-[#222222]/40 focus:border-[#FBAB57] focus:outline-none';

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#222222]/75 p-3 backdrop-blur-sm sm:items-center">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!form.name.trim() || saving) return;
          onSave(form);
        }}
        className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-3xl border border-[#222222]/20 bg-[#FFF3E2] p-5 text-[#222222] shadow-2xl"
      >
        <div className="mb-4 flex items-start justify-between">
          <div>
            <h2 className="text-lg font-bold">{editing ? 'Edit exercise' : 'Add exercise'}</h2>
            <p className="text-xs text-[#222222]/65">Set the targets. Make it your own.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-[#222222]/15 bg-white text-[#222222] transition hover:bg-[#FEC674]/40 cursor-pointer"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3.5">
          <div>
            <label htmlFor="ex-name" className="mb-1.5 block text-xs font-bold">
              Exercise name
            </label>
            <input
              id="ex-name"
              type="text"
              required
              placeholder="e.g. Wide Lat Pulldown"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className={fieldSm}
            />
          </div>

          <div>
            <label htmlFor="ex-muscle" className="mb-1.5 block text-xs font-bold">
              Muscle group
            </label>
            <div className="relative">
              <select
                id="ex-muscle"
                value={form.muscleGroup}
                onChange={(e) => setForm({ ...form, muscleGroup: e.target.value })}
                className={`${fieldSm} appearance-none pr-9 font-medium`}
              >
                {MUSCLE_GROUPS.map((mg) => (
                  <option key={mg} value={mg}>
                    {mg}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#222222]/60" />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5 tabular-nums">
            <div>
              <label htmlFor="ex-sets" className="mb-1.5 block text-[11px] font-bold">
                Target sets
              </label>
              <input
                id="ex-sets"
                type="number"
                min={1}
                max={20}
                value={form.targetSets}
                onChange={(e) => setForm({ ...form, targetSets: Number(e.target.value) })}
                className={field}
              />
            </div>
            <div>
              <label htmlFor="ex-reps" className="mb-1.5 block text-[11px] font-bold">
                Rep range
              </label>
              <input
                id="ex-reps"
                type="text"
                value={form.targetReps}
                onChange={(e) => setForm({ ...form, targetReps: e.target.value })}
                className={field}
              />
            </div>
            <div>
              <label htmlFor="ex-rir" className="mb-1.5 block text-[11px] font-bold">
                Target RIR
              </label>
              <input
                id="ex-rir"
                type="text"
                value={form.targetRir}
                onChange={(e) => setForm({ ...form, targetRir: e.target.value })}
                className={field}
              />
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label htmlFor="ex-superset" className="text-xs font-bold">
                Superset tag
              </label>
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#222222]/50">
                Optional
              </span>
            </div>
            <input
              id="ex-superset"
              type="text"
              placeholder="e.g. 3A"
              value={form.supersetTag}
              onChange={(e) => setForm({ ...form, supersetTag: e.target.value })}
              className={fieldSm}
            />
            <p className="mt-1 text-[11px] text-[#222222]/60">
              Match tags to group exercises into a superset.
            </p>
          </div>

          <div>
            <label htmlFor="ex-remark" className="mb-1.5 block text-xs font-bold">
              Remark / strategy
            </label>
            <textarea
              id="ex-remark"
              rows={3}
              placeholder="Add your cues, tempo, equipment setup, or anything you want to remember..."
              value={form.remark}
              onChange={(e) => setForm({ ...form, remark: e.target.value })}
              className={`${fieldSm} resize-none text-xs`}
            />
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[#222222]/15 bg-white py-2.5 text-xs font-bold text-[#222222] transition hover:bg-[#FEC674]/30 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl border border-[#222222]/10 bg-[#FBAB57] py-2.5 text-xs font-bold text-[#222222] transition hover:bg-[#FEC674] active:scale-[0.98] disabled:opacity-60 cursor-pointer"
          >
            {editing ? 'Save changes' : 'Add exercise'}
          </button>
        </div>
      </form>
    </div>
  );
}
