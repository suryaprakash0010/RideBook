import React, { useState } from 'react';
import SmoothButton from './SmoothButton';
import { useApp } from '../context/AppContext';

export default function CookieBanner() {
  const { cookieConsent, saveCookieConsent } = useApp();
  const [showSettings, setShowSettings] = useState(false);

  if (cookieConsent) return null;

  return (
    <div className="rb-panel-in fixed bottom-4 left-4 right-4 z-[90] mx-auto max-w-2xl rounded-2xl bg-white p-6 shadow-2xl border border-neutral-200">
      <h3 className="text-xl font-bold text-neutral-900 tracking-tight">We use cookies</h3>
      <p className="mt-2 text-sm text-neutral-600 leading-relaxed">
        Select &ldquo;Accept&rdquo; to enable RideBook to use cookies to personalize this site. We
        use cookies to remember your location, improve pickup accuracy, and measure service
        performance. Customize your preferences in your Cookie Settings, or select Reject if you
        only want us to use essential cookies.
      </p>

      {showSettings && (
        <div className="rb-panel-in mt-4 rounded-xl bg-neutral-50 border border-neutral-200 p-3.5 text-xs text-neutral-700 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-neutral-900">Essential Cookies</span>
            <span className="text-neutral-500">Always active</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="font-semibold text-neutral-900">Location &amp; Personalization</span>
            <span className="text-amber-800 font-medium">Optional</span>
          </div>
        </div>
      )}

      <div className="mt-5 flex flex-wrap items-center justify-end gap-2.5">
        <SmoothButton
          type="button"
          showTopSpinner={false}
          wrapperClassName="shrink-0"
          onClick={() => setShowSettings((s) => !s)}
          className="px-4 py-2.5 text-sm font-semibold text-neutral-900 hover:bg-neutral-100 rounded-xl"
        >
          Cookie settings
        </SmoothButton>
        <SmoothButton
          type="button"
          showTopSpinner={false}
          wrapperClassName="shrink-0"
          onClick={() => saveCookieConsent('rejected')}
          className="px-5 py-2.5 text-sm font-semibold text-neutral-900 bg-neutral-100 hover:bg-neutral-200 rounded-xl"
        >
          Reject
        </SmoothButton>
        <SmoothButton
          type="button"
          showTopSpinner={false}
          wrapperClassName="shrink-0"
          onClick={() => saveCookieConsent('accepted')}
          className="px-5 py-2.5 text-sm font-semibold text-white bg-black hover:bg-neutral-800 rounded-xl"
        >
          Accept
        </SmoothButton>
      </div>
    </div>
  );
}
