import React, { useEffect, useRef, useState } from 'react';

/**
 * Interactive button with smooth click feedback:
 * 1) Renders a centered inline spinner directly in place of the button text while busy (without shifting size)
 * 2) Plays a slight smooth blink pulse after click/completion for tactile confirmation
 */
export default function SmoothButton({
  children,
  onClick,
  type = 'button',
  disabled = false,
  loading: controlledLoading = false,
  showLoader = true,
  showTopSpinner, // accepted & ignored for backwards compatibility
  spinnerText = '',
  minFeedbackMs = 260,
  className = '',
  wrapperClassName = '',
  ...rest
}) {
  const [internalBusy, setInternalBusy] = useState(false);
  const [blinking, setBlinking] = useState(false);
  const blinkTimerRef = useRef(null);
  const mountedRef = useRef(true);

  const shouldShowLoader = showTopSpinner !== undefined ? showTopSpinner : showLoader;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (blinkTimerRef.current) clearTimeout(blinkTimerRef.current);
    };
  }, []);

  const triggerBlink = () => {
    setBlinking(false);
    requestAnimationFrame(() => {
      if (!mountedRef.current) return;
      setBlinking(true);
      if (blinkTimerRef.current) clearTimeout(blinkTimerRef.current);
      blinkTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setBlinking(false);
      }, 540);
    });
  };

  async function handleClick(e) {
    if (disabled || controlledLoading || internalBusy) return;

    if (!onClick) {
      triggerBlink();
      return;
    }

    const maybePromise = onClick(e);
    if (maybePromise && typeof maybePromise.then === 'function') {
      setInternalBusy(true);
      try {
        await Promise.all([
          maybePromise,
          new Promise((r) => setTimeout(r, minFeedbackMs)),
        ]);
      } finally {
        if (mountedRef.current) {
          setInternalBusy(false);
          triggerBlink();
        }
      }
    } else if (shouldShowLoader && minFeedbackMs > 0) {
      setInternalBusy(true);
      setTimeout(() => {
        if (mountedRef.current) {
          setInternalBusy(false);
          triggerBlink();
        }
      }, minFeedbackMs);
    } else {
      triggerBlink();
    }
  }

  const isBusy = controlledLoading || internalBusy;

  return (
    <button
      type={type}
      disabled={disabled || isBusy}
      onClick={handleClick}
      className={`rb-btn-smooth relative ${blinking ? 'rb-blink' : ''} ${wrapperClassName} ${className}`}
      {...rest}
    >
      <span
        className={`inline-flex items-center justify-center gap-2 transition-opacity duration-150 ${
          isBusy ? 'opacity-0' : 'opacity-100'
        }`}
      >
        {children}
      </span>

      {isBusy && (
        <span className="absolute inset-0 flex items-center justify-center">
          <span
            aria-label="Loading"
            className="w-4 h-4 rounded-full border-2 border-current border-t-transparent animate-spin opacity-90"
          />
        </span>
      )}
    </button>
  );
}
