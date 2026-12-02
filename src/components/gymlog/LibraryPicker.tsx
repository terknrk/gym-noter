'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowLeftRight, Loader2, Plus, Search, X } from 'lucide-react';
import { fetchLibrary } from '@/lib/gymlog/api';
import { MUSCLE_GROUPS, type LibraryExercise } from '@/lib/gymlog/types';

export default function LibraryPicker({
  userId,
  mode,
  targetName,
  picking,
  onClose,
  onPick,
}: {
  userId: string;
  mode: 'add' | 'swap';
  targetName?: string;
  picking: boolean;
  onClose: () => void;
  onPick: (ex: LibraryExercise) => void;
}) {
  const [search, setSearch] = useState('');
  const [muscle, setMuscle] = useState<string>('All');
  const [items, setItems] = useState<LibraryExercise[]>([]);
  const [loading, setLoading] = useState(true);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const rows = await fetchLibrary(userId, { q: search, muscle });
        setItems(rows);
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    };
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(load, 250);
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, [userId, search, muscle]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#222222]/75 p-3 backdrop-blur-sm sm:items-center">
      <div className="flex max-h-[82dvh] w-full max-w-md flex-col rounded-3xl border border-[#222222]/20 bg-[#FFF3E2] p-4 text-[#222222] shadow-2xl">
        {/* Header */}
        <div className="mb-3 flex shrink-0 items-start justify-between">
          <div className="min-w-0">
            <h2 className="text-base font-bold">
              {mode === 'swap' ? `Swap "${targetName}"` : 'Add Exercise to Today'}
            </h2>
            <p className="text-[11px] text-[#222222]/65">
              Pulls directly from exercises saved in your programs & logs.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#222222]/15 bg-white text-[#222222] transition hover:bg-[#FEC674]/40 cursor-pointer"
            aria-label="Close picker"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search bar */}
        <div className="relative mb-2.5 shrink-0">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#222222]/45" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search saved exercises..."
            aria-label="Search exercises"
            className="w-full rounded-xl border border-[#222222]/15 bg-white py-2 pl-9 pr-3 text-xs text-[#222222] placeholder:text-[#222222]/45 focus:border-[#FBAB57] focus:outline-none"
          />
        </div>

        {/* Muscle filter pills */}
        <div className="no-scrollbar mb-2 flex shrink-0 items-center gap-1.5 overflow-x-auto pb-2">
          {['All', ...MUSCLE_GROUPS].map((mg) => (
            <button
              key={mg}
              type="button"
              onClick={() => setMuscle(mg)}
              className={`whitespace-nowrap rounded-lg px-2.5 py-1 text-[11px] font-bold transition cursor-pointer ${
                muscle === mg
                  ? 'bg-[#222222] text-[#FEC674]'
                  : 'border border-[#222222]/12 bg-white text-[#222222]/70 hover:text-[#222222]'
              }`}
            >
              {mg}
            </button>
          ))}
        </div>

        {/* Saved exercises list */}
        <div className="flex-1 space-y-2 overflow-y-auto">
          {loading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="h-5 w-5 animate-spin text-[#FBAB57]" />
            </div>
          ) : items.length === 0 ? (
            <div className="py-8 text-center text-xs leading-relaxed text-[#222222]/55">
              No matching exercises found.
              <br />
              Exercises you add to programs appear here automatically.
            </div>
          ) : (
            items.map((libEx) => (
              <button
                key={libEx.id}
                type="button"
                disabled={picking}
                onClick={() => onPick(libEx)}
                className="group flex w-full items-center justify-between gap-2 rounded-2xl border border-[#222222]/12 bg-white/95 p-3 text-left transition hover:border-[#FBAB57] hover:bg-white disabled:opacity-60 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-bold text-[#222222]">{libEx.name}</span>
                    <span className="shrink-0 rounded border border-[#FBAB57]/40 bg-[#FEC674]/45 px-2 py-0.5 text-[10px] font-bold text-[#222222]">
                      {libEx.muscleGroup}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] tabular-nums text-[#222222]/65">
                    {libEx.defaultSets ?? 3} sets × {libEx.defaultReps ?? '8–10'} reps · RIR{' '}
                    {libEx.defaultRir ?? '1–2'}
                  </div>
                  {libEx.defaultRemark && (
                    <p className="mt-1 truncate text-[10.5px] text-[#222222]/55">
                      {libEx.defaultRemark}
                    </p>
                  )}
                </div>

                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#FFF3E2] text-[#222222] transition group-hover:bg-[#FBAB57]">
                  {mode === 'swap' ? (
                    <ArrowLeftRight className="h-4 w-4" />
                  ) : (
                    <Plus className="h-4 w-4" />
                  )}
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
