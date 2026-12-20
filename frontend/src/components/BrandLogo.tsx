import React, { useId } from 'react';

interface BrandLogoProps {
  className?: string;
}

/** Luminous Lumio crystal prism-play emblem matching the app launcher icon & favicon. */
export const BrandLogo: React.FC<BrandLogoProps> = ({ className = 'w-5 h-5' }) => {
  const uid = useId().replace(/:/g, '');
  const gradA = `lumioGradA-${uid}`;
  const gradB = `lumioGradB-${uid}`;
  return (
    <svg viewBox="0 0 64 64" className={className} fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={gradA} x1="12%" y1="8%" x2="88%" y2="92%">
          <stop offset="0%" stopColor="#e9d5ff" />
          <stop offset="45%" stopColor="#a78bfa" />
          <stop offset="100%" stopColor="#7c3aed" />
        </linearGradient>
        <linearGradient id={gradB} x1="15%" y1="78%" x2="95%" y2="22%">
          <stop offset="0%" stopColor="#a855f7" />
          <stop offset="52%" stopColor="#60a5fa" />
          <stop offset="100%" stopColor="#67e8f9" />
        </linearGradient>
      </defs>
      <path
        d="M17 13.5 C17 10.3 20.5 8.3 23.3 9.9 L50.2 25.4 C51.8 26.3 51.8 28.7 50.2 29.6 L27.6 42.6 L27.6 20.5 L42.2 28.9 L23.3 39.8 C20.5 41.4 17 39.4 17 36.2 Z"
        fill={`url(#${gradA})`}
        fillOpacity="0.92"
      />
      <path
        d="M17 50.5 C17 53.7 20.5 55.7 23.3 54.1 L51.0 38.1 C53.8 36.5 53.8 32.5 51.0 30.9 L39.5 24.3 L25.6 32.4 L41.9 34.4 L23.3 45.1 C20.5 46.7 17 44.7 17 41.5 Z"
        fill={`url(#${gradB})`}
        fillOpacity="0.88"
      />
      <path
        d="M19.2 14.0 C19.2 11.7 21.7 10.2 23.7 11.4 L50.4 26.8 C52.4 28.0 52.4 30.9 50.4 32.1 L23.7 47.5 C21.7 48.7 19.2 47.2 19.2 44.9 Z"
        stroke="rgba(255,255,255,0.45)"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
};
