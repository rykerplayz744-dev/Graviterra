import React from 'react';

export const GraviterraLogo: React.FC<{ size?: 'lg' | 'sm' }> = ({ size = 'lg' }) => {
  if (size === 'sm') {
    return (
      <div className="flex items-center gap-2.5 shrink-0 select-none">
        <svg
          width="28"
          height="28"
          viewBox="0 0 32 32"
          fill="none"
          aria-hidden="true"
          className="shrink-0"
        >
          <rect x="2" y="2" width="28" height="28" rx="7" fill="#0f172a" stroke="#334155" strokeWidth="1.5" />
          {/* Top floating grass slab */}
          <rect x="6" y="16" width="20" height="5" rx="2" fill="#7c4d2d" />
          <rect x="6" y="15" width="20" height="3.2" rx="1.5" fill="#34d399" />
          {/* Opposing gravity chevrons */}
          <path d="M12 11L16 7L20 11" stroke="#22d3ee" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M12 24L16 28L20 24" stroke="#fbbf24" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="font-display text-lg font-extrabold tracking-tight text-white whitespace-nowrap">
          GRAVITERRA
        </span>
      </div>
    );
  }

  return (
    <div className="select-none">
      <svg
        viewBox="0 0 420 92"
        className="w-full max-w-[400px] h-auto"
        role="img"
        aria-label="Graviterra"
      >
        <defs>
          <linearGradient id="gt-title-grad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="55%" stopColor="#e2f8ef" />
            <stop offset="100%" stopColor="#94e2c6" />
          </linearGradient>
          <linearGradient id="gt-beam-up" x1="0%" y1="100%" x2="0%" y2="0%">
            <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.1" />
            <stop offset="100%" stopColor="#67e8f9" stopOpacity="0.95" />
          </linearGradient>
          <linearGradient id="gt-beam-down" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#fbbf24" stopOpacity="0.1" />
            <stop offset="100%" stopColor="#fde047" stopOpacity="0.95" />
          </linearGradient>
        </defs>

        {/* Emblem Icon */}
        <g transform="translate(4, 12)">
          <rect x="0" y="0" width="66" height="66" rx="14" fill="#0f172a" fillOpacity="0.88" stroke="#38bdf8" strokeOpacity="0.45" strokeWidth="2" />
          {/* Rising Cyan Gravity Beam */}
          <rect x="19" y="10" width="8" height="22" rx="4" fill="url(#gt-beam-up)" />
          <path d="M17 17L23 11L29 17" stroke="#67e8f9" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          {/* Falling Amber Gravity Beam */}
          <rect x="39" y="34" width="8" height="22" rx="4" fill="url(#gt-beam-down)" />
          <path d="M37 49L43 55L49 49" stroke="#fde047" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          {/* Center Auto-Tiled Floating Grass Island */}
          <rect x="11" y="29" width="44" height="12" rx="4" fill="#7c4d2d" />
          <rect x="11" y="27" width="44" height="6.5" rx="3" fill="#2ec964" />
          <rect x="14" y="27" width="38" height="2" rx="1" fill="#a7f3a0" />
        </g>

        {/* Wordmark */}
        <text
          x="86"
          y="58"
          fontFamily="'Outfit', system-ui, sans-serif"
          fontSize="48"
          fontWeight="800"
          letterSpacing="-1.2"
          fill="#0f172a"
          opacity="0.65"
          transform="translate(0, 3)"
        >
          GRAVITERRA
        </text>
        <text
          x="86"
          y="58"
          fontFamily="'Outfit', system-ui, sans-serif"
          fontSize="48"
          fontWeight="800"
          letterSpacing="-1.2"
          fill="url(#gt-title-grad)"
        >
          GRAVITERRA
        </text>

        {/* Clean Accent Underline */}
        <rect x="88" y="68" width="96" height="3.5" rx="1.75" fill="#34d399" />
        <rect x="190" y="68" width="44" height="3.5" rx="1.75" fill="#22d3ee" />
        <rect x="240" y="68" width="24" height="3.5" rx="1.75" fill="#fbbf24" />
      </svg>
    </div>
  );
};
