'use client';

import { getAllShells } from '@/lib/os/shells';
import type { ShellId } from '@/lib/os/types';

interface ShellPickerProps {
  currentShell: ShellId;
  onSelect: (shell: ShellId) => void;
  onClose: () => void;
}

export function ShellPicker({ currentShell, onSelect, onClose }: ShellPickerProps) {
  const shells = getAllShells();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Choose a layout"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center"
    >
      <div className="max-h-[100dvh] w-full max-w-lg overflow-y-auto rounded-t-[28px] bg-[#13243a] p-5 sm:rounded-[28px] sm:p-7">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[22px] font-bold tracking-tight text-white">Choose a layout</h2>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] text-base font-medium text-[#f5a623] hover:text-[#ffd700]"
          >
            Close
          </button>
        </div>
        <ul className="flex flex-col gap-2">
          {shells.map((shell) => (
            <li key={shell.id}>
              <button
                type="button"
                aria-pressed={currentShell === shell.id}
                onClick={() => {
                  onSelect(shell.id);
                  onClose();
                }}
                className={`w-full rounded-2xl px-4 py-3 text-left transition-colors ${
                  currentShell === shell.id
                    ? 'bg-[#f5a623] text-[#0a1628]'
                    : 'bg-white/[0.07] text-white hover:bg-white/15'
                }`}
              >
                <span className="block text-base font-semibold">{shell.name}</span>
                <span className="block text-sm opacity-85">{shell.description}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
