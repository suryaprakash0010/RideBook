import React from 'react';
import { HelpCircle, PhoneCall, ShieldAlert } from 'lucide-react';

export default function HelpPage() {
  const faqs = [
    {
      q: 'How do I book a ride for someone else?',
      a: 'On the Ride tab, click the "For me" pill below the Pickup time dropdown and switch it to "For someone else".',
    },
    {
      q: 'How does Courier delivery work?',
      a: 'Switch to the Courier tab, choose Send or Receive, enter the pickup and recipient details, and track your package live on the map.',
    },
    {
      q: 'Can I set my pickup or dropoff directly on the map?',
      a: 'Yes! Click either location input and select "Set location on map", then click anywhere on the map.',
    },
  ];

  return (
    <main className="max-w-3xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-neutral-900 tracking-tight">Help &amp; Support</h1>
        <p className="text-sm text-neutral-500 mt-1">Find answers or reach our 24/7 safety team.</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="rounded-2xl bg-white border border-neutral-200 p-5 flex items-start gap-3">
          <PhoneCall className="w-5 h-5 text-neutral-900 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-bold text-neutral-900">24/7 Rider Support</p>
            <p className="text-xs text-neutral-500 mt-1">support@ridebook.io</p>
          </div>
        </div>
        <div className="rounded-2xl bg-white border border-neutral-200 p-5 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-amber-800 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-bold text-neutral-900">Safety &amp; Emergency</p>
            <p className="text-xs text-neutral-500 mt-1">In-app SOS &amp; live trip sharing</p>
          </div>
        </div>
      </div>

      <div className="rounded-2xl bg-white border border-neutral-200 p-5 space-y-4">
        <h2 className="text-base font-bold text-neutral-900 flex items-center gap-2">
          <HelpCircle className="w-4 h-4" /> Frequently Asked Questions
        </h2>
        <div className="divide-y divide-neutral-100">
          {faqs.map((f) => (
            <div key={f.q} className="py-3.5 first:pt-0 last:pb-0">
              <p className="text-sm font-semibold text-neutral-900">{f.q}</p>
              <p className="text-xs text-neutral-600 mt-1 leading-relaxed">{f.a}</p>
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
