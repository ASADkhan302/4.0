import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ShieldCheck, Lock, X, AlertCircle } from 'lucide-react';
import { verifyAdminPin } from '../../utils/circulationRules';
import { getSanitizedShortCode } from '../../utils/themeTransition';
import { Button } from '../ui/cnippet-button';

interface AdminPinModalProps {
  isOpen: boolean;
  title?: string;
  description?: string;
  expectedPinHash: string;
  confirmLabel?: string;
  onVerified: () => void;
  onCancel: () => void;
}

export const AdminPinModal: React.FC<AdminPinModalProps> = ({
  isOpen,
  title = 'Librarian Admin PIN Required',
  description = 'Enter your 4–8 digit Librarian Admin PIN to authorize this protected action.',
  expectedPinHash,
  confirmLabel = 'Verify & Continue',
  onVerified,
  onCancel,
}) => {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [isChecking, setIsChecking] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setPin('');
      setError('');
      setIsChecking(false);
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [isOpen]);

  if (!isOpen || typeof document === 'undefined') return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pin.trim()) {
      setError('Please enter your Admin PIN.');
      return;
    }
    setIsChecking(true);
    setError('');
    try {
      const ok = await verifyAdminPin(pin.trim(), expectedPinHash);
      if (ok) {
        setPin('');
        onVerified();
      } else {
        setError('Incorrect Admin PIN. Please try again.');
        setPin('');
        inputRef.current?.focus();
      }
    } finally {
      setIsChecking(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[100000] flex items-center justify-center p-4 bg-slate-900/20 dark:bg-[#060410]/55 backdrop-blur-md ulm-glass-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-pin-modal-title"
    >
      <div className="ulm-glass-modal-65 w-full max-w-md rounded-[26px] overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-300/70 dark:border-white/12">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" strokeWidth={2} />
            </div>
            <div>
              <h3
                id="admin-pin-modal-title"
                className="text-sm font-bold text-slate-900 dark:text-white"
              >
                {title}
              </h3>
              <p className="text-[11px] text-slate-600 dark:text-slate-300">
                {getSanitizedShortCode()} Library Security Gate
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onCancel}
            aria-label="Close PIN modal"
          >
            <X className="w-4 h-4" strokeWidth={2} />
          </Button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-200">
            {description}
          </p>

          <div>
            <label
              htmlFor="ulm-admin-pin-input"
              className="block text-[10.5px] font-bold uppercase tracking-[0.06em] text-slate-700 dark:text-slate-200 mb-1.5"
            >
              Admin PIN
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 dark:text-slate-400" strokeWidth={2} />
              <input
                ref={inputRef}
                id="ulm-admin-pin-input"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={12}
                value={pin}
                onChange={(e) => {
                  setPin(e.target.value);
                  if (error) setError('');
                }}
                placeholder="Enter PIN..."
                className="w-full h-10 pl-9 pr-3.5 rounded-xl text-[13px] font-mono tracking-widest font-medium outline-none transition-all bg-white/88 border border-slate-300/90 text-slate-900 placeholder:text-slate-400 focus:border-violet-600 focus:ring-4 focus:ring-violet-500/15 dark:bg-[#0b071b]/80 dark:border-white/15 dark:text-white dark:placeholder:text-slate-400 dark:focus:border-amber-400/80 dark:focus:ring-4 dark:focus:ring-amber-400/15"
              />
            </div>
          </div>

          {error && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-rose-500/12 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
              <AlertCircle className="w-4 h-4 shrink-0" strokeWidth={2} />
              <span>{error}</span>
            </div>
          )}

          <div className="mt-5 pt-4 border-t border-slate-300/70 dark:border-white/12 flex items-center justify-end gap-2.5">
            <Button type="button" variant="light-white" onClick={onCancel}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="default"
              loading={isChecking}
              disabled={isChecking || !pin.trim()}
            >
              <ShieldCheck className="w-4 h-4" strokeWidth={2} />
              <span>{isChecking ? 'Verifying...' : confirmLabel}</span>
            </Button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
};
