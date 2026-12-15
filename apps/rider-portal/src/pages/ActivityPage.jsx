import React, { useState } from 'react';
import { Car, Package, ArrowRight } from 'lucide-react';
import { useApp } from '../context/AppContext';

export default function ActivityPage() {
  const { history } = useApp();
  const [filter, setFilter] = useState('ALL');

  const isCourierType = (type) => ['COURIER', 'DELIVERY', 'PARCEL'].includes(type);
  const items = history.filter((item) =>
    filter === 'ALL' ? true : filter === 'COURIER' ? isCourierType(item.type) : item.type === filter
  );

  return (
    <main className="max-w-4xl mx-auto px-4 sm:px-6 py-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-neutral-900 tracking-tight">Activity</h1>
          <p className="text-sm text-neutral-500 mt-1">Your recent rides, couriers, and rentals.</p>
        </div>
        <div className="flex items-center gap-1.5 bg-neutral-100 p-1 rounded-xl self-start">
          {['ALL', 'RIDE', 'COURIER'].map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                filter === f ? 'bg-white text-black shadow-sm' : 'text-neutral-600 hover:text-black'
              }`}
            >
              {f === 'ALL' ? 'All' : f === 'RIDE' ? 'Rides' : 'Courier'}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-3">
        {items.map((item) => (
          <div
            key={item.id}
            className="rounded-2xl bg-white border border-neutral-200 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:border-neutral-300 transition-colors"
          >
            <div className="flex items-start gap-4">
              <div className="w-11 h-11 rounded-xl bg-neutral-100 flex items-center justify-center shrink-0">
                {isCourierType(item.type) ? (
                  <Package className="w-5 h-5 text-amber-900" />
                ) : (
                  <Car className="w-5 h-5 text-neutral-900" />
                )}
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-bold text-neutral-900">{item.vehicle}</span>
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-neutral-100 text-neutral-700">
                    {item.status}
                  </span>
                </div>
                <p className="text-xs text-neutral-600 mt-1 flex items-center gap-1.5 flex-wrap">
                  <span>{item.pickup}</span>
                  <ArrowRight className="w-3 h-3 text-neutral-400" />
                  <span>{item.dropoff}</span>
                </p>
                <p className="text-[11px] text-neutral-400 mt-1">
                  {item.date} · {item.id}
                </p>
              </div>
            </div>
            <div className="text-left sm:text-right">
              <p className="text-base font-bold text-neutral-900">₹{item.fare}</p>
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}
