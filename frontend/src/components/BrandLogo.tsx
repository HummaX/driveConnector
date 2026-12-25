import React, { useId } from 'react';

interface BrandLogoProps {
  className?: string;
}

/** Crisp Lumio matte-black & fresh light-green prism emblem. */
export const BrandLogo: React.FC<BrandLogoProps> = ({ className = 'w-5 h-5' }) => {
  const uid = useId().replace(/:/g, '');
  const gradA = `lumioMintA-${uid}`;
  const gradB = `lumioMintB-${uid}`;
  return (
    <svg viewBox="0 0 64 64" className={className} fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={gradA} x1="10%" y1="6%" x2="90%" y2="94%">
          <stop offset="0%" stopColor="#dcfce7" />
          <stop offset="48%" stopColor="#86efac" />
          <stop offset="100%" stopColor="#22c55e" />
        </linearGradient>
        <linearGradient id={gradB} x1="12%" y1="84%" x2="94%" y2="18%">
          <stop offset="0%" stopColor="#15803d" />
          <stop offset="52%" stopColor="#4ade80" />
          <stop offset="100%" stopColor="#bbf7d0" />
        </linearGradient>
      </defs>
      <path
        d="M17 13.5 C17 10.3 20.5 8.3 23.3 9.9 L50.2 25.4 C51.8 26.3 51.8 28.7 50.2 29.6 L27.6 42.6 L27.6 20.5 L42.2 28.9 L23.3 39.8 C20.5 41.4 17 39.4 17 36.2 Z"
        fill={`url(#${gradA})`}
        fillOpacity="0.96"
      />
      <path
        d="M17 50.5 C17 53.7 20.5 55.7 23.3 54.1 L51.0 38.1 C53.8 36.5 53.8 32.5 51.0 30.9 L39.5 24.3 L25.6 32.4 L41.9 34.4 L23.3 45.1 C20.5 46.7 17 44.7 17 41.5 Z"
        fill={`url(#${gradB})`}
        fillOpacity="0.9"
      />
      <path
        d="M19.2 14.0 C19.2 11.7 21.7 10.2 23.7 11.4 L50.4 26.8 C52.4 28.0 52.4 30.9 50.4 32.1 L23.7 47.5 C21.7 48.7 19.2 47.2 19.2 44.9 Z"
        stroke="rgba(255,255,255,0.48)"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
    </svg>
  );
};
