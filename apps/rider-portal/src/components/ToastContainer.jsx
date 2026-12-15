import React from 'react';
import { CheckCircle2, Info, AlertCircle, X } from 'lucide-react';
import { useApp } from '../context/AppContext';

export default function ToastContainer() {
  const { toasts, dismissToast } = useApp();

  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-5 right-5 z-[100] flex flex-col gap-2.5 max-w-sm w-full pointer-events-none px-4 sm:px-0">
      {toasts.map((toast) => {
        const barColor =
          toast.type === 'success'
            ? 'bg-emerald-500'
            : toast.type === 'error'
              ? 'bg-rose-500'
              : 'bg-amber-500';
        return (
          <div
            key={toast.id}
            className={`pointer-events-auto relative overflow-hidden flex items-start gap-3 rounded-2xl bg-white/95 backdrop-blur-md text-neutral-900 px-4 py-3.5 shadow-xl border border-neutral-200/90 ${
              toast.leaving ? 'rb-toast-exit' : 'rb-toast-enter'
            }`}
          >
            <div className="mt-0.5 shrink-0">
              {toast.type === 'success' && <CheckCircle2 className="w-5 h-5 text-emerald-600" />}
              {toast.type === 'error' && <AlertCircle className="w-5 h-5 text-rose-600" />}
              {toast.type === 'info' && <Info className="w-5 h-5 text-amber-600" />}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold leading-tight text-neutral-900">{toast.title}</p>
              {toast.message && (
                <p className="text-xs text-neutral-600 mt-1 leading-relaxed">{toast.message}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              className="rb-btn-smooth text-neutral-400 hover:text-neutral-900 p-1 rounded-lg hover:bg-neutral-100"
              aria-label="Dismiss notification"
            >
              <X className="w-4 h-4" />
            </button>
            {!toast.leaving && (
              <span
                className={`rb-toast-progress absolute bottom-0 left-0 right-0 h-[2.5px] ${barColor} opacity-80`}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
