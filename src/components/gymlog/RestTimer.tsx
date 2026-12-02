'use client';

import { Pause, Play, RotateCcw, Timer } from 'lucide-react';
import { formatSeconds } from '@/lib/gymlog/utils';

const PRESETS = [60, 90, 120, 180];

export default function RestTimer({
  restDuration,
  restRemaining,
  isRunning,
  autoStart,
  onSelectPreset,
  onAdjust,
  onToggleRun,
  onReset,
  onToggleAuto,
}: {
  restDuration: number;
  restRemaining: number;
  isRunning: boolean;
  autoStart: boolean;
  onSelectPreset: (sec: number) => void;
  onAdjust: (delta: number) => void;
  onToggleRun: () => void;
  onReset: () => void;
  onToggleAuto: () => void;
}) {
  const done = restRemaining === 0;
  const pct = Math.min(
    100,
    Math.round((restRemaining / Math.max(1, restDuration)) * 100)
  );

  return (
    <div
      className={`rounded-2xl border p-2.5 transition ${
        done
          ? 'border-[#222222] bg-[#FBAB57] text-[#222222]'
          : 'border-[#222222] bg-[#222222] text-[#FFF3E2]'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        {/* Countdown readout */}
        <div className="flex items-center gap-2">
          <div
            className={`flex h-8 w-8 items-center justify-center rounded-xl ${
              done
                ? 'bg-[#222222] text-[#FEC674]'
                : isRunning
                  ? 'bg-[#FBAB57]/20 text-[#FBAB57]'
                  : 'bg-[#FFF3E2]/10 text-[#FEC674]'
            }`}
          >
            <Timer className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span
                className={`text-base font-bold leading-none tabular-nums ${
                  done ? 'text-[#222222]' : isRunning ? 'text-[#FBAB57]' : 'text-[#FFF3E2]'
                }`}
              >
                {formatSeconds(restRemaining)}
              </span>
              <button
                type="button"
                onClick={onToggleAuto}
                className={`rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider transition cursor-pointer ${
                  done
                    ? 'border-[#222222] bg-[#222222] text-[#FFF3E2]'
                    : autoStart
                      ? 'border-[#FBAB57]/40 bg-[#FBAB57]/20 text-[#FEC674]'
                      : 'border-[#FFF3E2]/15 bg-[#FFF3E2]/10 text-[#FFF3E2]/60'
                }`}
                title="Auto-start rest timer when completing a set"
              >
                Auto {autoStart ? 'On' : 'Off'}
              </button>
            </div>
            <span
              className={`mt-0.5 block text-[10px] ${
                done ? 'font-semibold text-[#222222]/80' : 'text-[#FFF3E2]/65'
              }`}
            >
              {done ? 'Rest complete · Next set!' : isRunning ? 'Resting...' : 'Rest timer ready'}
            </span>
          </div>
        </div>

        {/* Quick time step & play/pause/reset controls */}
        <div className="flex items-center gap-1 tabular-nums">
          <button
            type="button"
            onClick={() => onAdjust(-15)}
            className={`rounded-lg border px-2 py-1.5 text-[11px] font-semibold cursor-pointer ${
              done
                ? 'border-[#222222]/20 bg-[#FFF3E2]/80 text-[#222222]'
                : 'border-[#FFF3E2]/15 bg-[#FFF3E2]/10 text-[#FFF3E2] hover:bg-[#FFF3E2]/20'
            }`}
          >
            -15s
          </button>
          <button
            type="button"
            onClick={() => onAdjust(15)}
            className={`rounded-lg border px-2 py-1.5 text-[11px] font-semibold cursor-pointer ${
              done
                ? 'border-[#222222]/20 bg-[#FFF3E2]/80 text-[#222222]'
                : 'border-[#FFF3E2]/15 bg-[#FFF3E2]/10 text-[#FFF3E2] hover:bg-[#FFF3E2]/20'
            }`}
          >
            +15s
          </button>
          <button
            type="button"
            onClick={onToggleRun}
            className={`flex h-8 w-8 items-center justify-center rounded-lg transition cursor-pointer ${
              done
                ? 'bg-[#222222] text-[#FBAB57]'
                : isRunning
                  ? 'bg-[#FEC674] text-[#222222]'
                  : 'bg-[#FBAB57] text-[#222222]'
            }`}
            aria-label={isRunning ? 'Pause rest' : 'Start rest'}
          >
            {isRunning ? (
              <Pause className="h-3.5 w-3.5 fill-current" />
            ) : (
              <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
            )}
          </button>
          <button
            type="button"
            onClick={onReset}
            className={`flex h-8 w-8 items-center justify-center rounded-lg border cursor-pointer ${
              done
                ? 'border-[#222222]/20 bg-[#FFF3E2]/80 text-[#222222]'
                : 'border-[#FFF3E2]/15 bg-[#FFF3E2]/10 text-[#FFF3E2]/70 hover:text-white'
            }`}
            aria-label="Reset rest timer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Preset duration pills & progress bar */}
      <div
        className={`mt-2 flex items-center justify-between gap-2 border-t pt-2 ${
          done ? 'border-[#222222]/15' : 'border-[#FFF3E2]/12'
        }`}
      >
        <div className="flex items-center gap-1 tabular-nums">
          {PRESETS.map((sec) => (
            <button
              key={sec}
              type="button"
              onClick={() => onSelectPreset(sec)}
              className={`rounded-md px-2 py-0.5 text-[10px] font-bold transition cursor-pointer ${
                restDuration === sec
                  ? 'bg-[#FBAB57] text-[#222222]'
                  : done
                    ? 'bg-[#FFF3E2]/70 text-[#222222]'
                    : 'bg-[#FFF3E2]/10 text-[#FFF3E2]/75 hover:text-[#FFF3E2]'
              }`}
            >
              {sec < 120 ? `${sec}s` : `${sec / 60}m`}
            </button>
          ))}
        </div>
        <div
          className={`h-1.5 max-w-[110px] flex-1 overflow-hidden rounded-full ${
            done ? 'bg-[#222222]/20' : 'bg-[#FFF3E2]/15'
          }`}
        >
          <div
            className={`h-full transition-all duration-300 ${done ? 'bg-[#222222]' : 'bg-[#FEC674]'}`}
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>
    </div>
  );
}
