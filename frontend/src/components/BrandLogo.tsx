import React, { useId } from 'react';

interface BrandLogoProps {
  className?: string;
}

/** Luminous Cloud Cinema emblem: glowing indigo-violet-sky cloud silhouette with cinema play cutout. */
export const BrandLogo: React.FC<BrandLogoProps> = ({ className = 'w-5 h-5' }) => {
  const uid = useId().replace(/:/g, '');
  const gradId = `ccLogoGrad-${uid}`;
  return (
    <svg viewBox="0 0 64 64" className={className} fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="6" y1="10" x2="58" y2="52" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#818cf8" />
          <stop offset="52%" stopColor="#a855f7" />
          <stop offset="100%" stopColor="#38bdf8" />
        </linearGradient>
      </defs>
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        fill={`url(#${gradId})`}
        d="M 18 48 A 10 10 0 0 1 16.06 28.2 A 15 15 0 0 1 45.8 24.0 A 12 12 0 0 1 46 48 Z M 27.5 27.4 C 27.5 26.2 28.8 25.45 29.85 26.1 L 41.3 33.15 C 42.25 33.75 42.25 35.15 41.3 35.75 L 29.85 42.8 C 28.8 43.45 27.5 42.7 27.5 41.5 Z"
      />
    </svg>
  );
};
