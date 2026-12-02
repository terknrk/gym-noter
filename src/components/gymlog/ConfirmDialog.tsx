'use client';

import { AlertTriangle } from 'lucide-react';

export default function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Delete',
  loading = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#222222]/75 p-4 backdrop-blur-sm">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-sm rounded-3xl border border-[#222222]/20 bg-[#FFF3E2] p-5 text-[#222222] shadow-2xl"
      >
        <div className="mb-3 flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#FBAB57]/30">
            <AlertTriangle className="h-4.5 w-4.5 text-[#222222]" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-bold">{title}</h2>
            <p className="mt-0.5 text-xs leading-relaxed text-[#222222]/65">{message}</p>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-xl border border-[#222222]/15 bg-white py-2.5 text-xs font-bold text-[#222222] transition hover:bg-[#FEC674]/30 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={loading}
            className="rounded-xl bg-[#222222] py-2.5 text-xs font-bold text-[#FEC674] transition hover:bg-[#222222]/85 active:scale-[0.98] disabled:opacity-60 cursor-pointer"
          >
            {loading ? 'Deleting…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
