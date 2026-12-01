import React from 'react';

interface BrandLogoProps {
  className?: string;
}

/** Unified Cloud Cinema emblem: monochrome cloud silhouette with a centered cinema play cutout. */
export const BrandLogo: React.FC<BrandLogoProps> = ({ className = 'w-5 h-5 text-white' }) => (
  <svg viewBox="0 0 64 64" className={className} fill="none" aria-hidden="true">
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      fill="currentColor"
      d="M 18 48 A 10 10 0 0 1 16.06 28.2 A 15 15 0 0 1 45.8 24.0 A 12 12 0 0 1 46 48 Z M 27.5 27.4 C 27.5 26.2 28.8 25.45 29.85 26.1 L 41.3 33.15 C 42.25 33.75 42.25 35.15 41.3 35.75 L 29.85 42.8 C 28.8 43.45 27.5 42.7 27.5 41.5 Z"
    />
  </svg>
);
