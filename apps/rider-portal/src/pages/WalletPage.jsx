import React, { useState } from 'react';
import { CreditCard, Tag, Plus, CheckCircle2, X } from 'lucide-react';
import SmoothButton from '../components/SmoothButton';
import { useApp } from '../context/AppContext';

export default function WalletPage() {
  const { addToast, activePromo, applyPromo, removePromo } = useApp();
  const [promo, setPromo] = useState('');

  function handleApplyPromo(e) {
    e.preventDefault();
    if (applyPromo(promo)) {
      setPromo('');
    }
  }

  return (
    <main className="rb-panel-in max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <h1 className="text-2xl font-bold text-neutral-900 tracking-tight">Wallet</h1>

      <div className="rounded-2xl bg-neutral-900 text-white p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-wider text-neutral-400 font-semibold">
            RideBook Cash
          </p>
          <p className="text-3xl font-bold mt-1">₹450.00</p>
        </div>
        <SmoothButton
          type="button"
          onClick={() => addToast('Add funds', 'Top-up modal coming soon.', 'info')}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white text-black text-sm font-semibold hover:bg-neutral-200 self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>Add funds</span>
        </SmoothButton>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="rounded-2xl bg-white border border-neutral-200 p-5 space-y-3">
          <h2 className="text-base font-bold text-neutral-900 flex items-center gap-2">
            <CreditCard className="w-4 h-4" /> Payment Methods
          </h2>
          <div className="p-3.5 rounded-xl bg-neutral-50 border border-neutral-200 flex items-center justify-between">
            <div>
              <p className="text-sm font-semibold text-neutral-900">UPI · surya@okaxis</p>
              <p className="text-xs text-neutral-500">Default payment method</p>
            </div>
            <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full">
              Active
            </span>
          </div>
          <div className="p-3.5 rounded-xl bg-neutral-50 border border-neutral-200 flex items-center justify-between">
            <div>
              <p className="text-sm font-semibold text-neutral-900">Cash</p>
              <p className="text-xs text-neutral-500">Pay driver directly</p>
            </div>
          </div>
        </div>

        <form
          onSubmit={handleApplyPromo}
          className="rounded-2xl bg-white border border-neutral-200 p-5 space-y-3"
        >
          <h2 className="text-base font-bold text-neutral-900 flex items-center gap-2">
            <Tag className="w-4 h-4" /> Promotions
          </h2>
          <p className="text-xs text-neutral-500">
            Enter a promo code (e.g. RIDEBOOK100, JAIPUR20, WELCOME50) to discount your rides.
          </p>
          {activePromo && (
            <div className="rb-panel-in p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-emerald-900">{activePromo.code}</p>
                  <p className="text-[11px] text-emerald-700 truncate">{activePromo.label}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={removePromo}
                className="rb-btn-smooth p-1 rounded-lg text-emerald-800 hover:bg-emerald-100"
                aria-label="Remove active promo"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          <div className="flex gap-2 items-end">
            <input
              type="text"
              value={promo}
              onChange={(e) => setPromo(e.target.value)}
              placeholder="e.g. JAIPUR20"
              className="flex-1 px-3.5 py-2.5 rounded-xl bg-neutral-100 text-sm font-medium focus:outline-none focus:ring-1 focus:ring-black transition-all"
            />
            <SmoothButton
              type="submit"
              className="px-4 py-2.5 rounded-xl bg-black text-white text-sm font-semibold hover:bg-neutral-800 shrink-0"
            >
              Apply
            </SmoothButton>
          </div>
        </form>
      </div>
    </main>
  );
}
