import React from 'react';

/**
 * RideBook brand mark displaying the project car logo alongside the wordmark.
 */
export default function BrandLogo({
  label = 'RideBook',
  imgClassName = 'h-7 w-auto',
  textClassName = 'text-xl font-bold tracking-tight text-black',
  className = 'flex items-center gap-2',
}) {
  return (
    <span className={className}>
      <img
        src="/logo.png"
        alt={label}
        className={`${imgClassName} object-contain shrink-0`}
      />
      <span className={textClassName}>{label}</span>
    </span>
  );
}
