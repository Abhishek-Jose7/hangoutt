import React from 'react';
import { cn } from '@/lib/utils';

interface HangoutLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
  className?: string;
}

export function HangoutLogo({
  size = 'md',
  showWordmark = true,
  className,
}: HangoutLogoProps) {
  const iconBoxClass =
    size === 'sm'
      ? 'h-7 w-7 rounded-[8px]'
      : size === 'lg'
        ? 'h-10 w-10 rounded-[11px]'
        : 'h-8 w-8 rounded-[9px]';

  const textClass =
    size === 'sm'
      ? 'text-[15px]'
      : size === 'lg'
        ? 'text-[26px] sm:text-[30px]'
        : 'text-[18px]';

  const uid = React.useId().replace(/[^a-zA-Z0-9_-]/g, '');

  return (
    <span className={cn('inline-flex items-center gap-2.5 group select-none', className)}>
      <span
        className={cn(
          'relative inline-flex shrink-0 items-center justify-center overflow-hidden border border-white/15 bg-[#0C0C0F] shadow-[0_6px_22px_rgba(220,20,60,0.28)] transition-transform duration-200 group-hover:scale-[1.04]',
          iconBoxClass,
        )}
      >
        <svg
          viewBox="0 0 64 64"
          className="h-full w-full"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <defs>
            <radialGradient id={`bg_${uid}`} cx="50%" cy="20%" r="80%">
              <stop offset="0%" stopColor="#261018" />
              <stop offset="65%" stopColor="#101014" />
              <stop offset="100%" stopColor="#08080A" />
            </radialGradient>
            <linearGradient id={`pin_${uid}`} x1="16" y1="10" x2="48" y2="56" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FF526D" />
              <stop offset="55%" stopColor="#DC143C" />
              <stop offset="100%" stopColor="#930A25" />
            </linearGradient>
          </defs>
          <rect width="64" height="64" fill={`url(#bg_${uid})`} />
          {/* Crimson map pinpoint silhouette */}
          <path
            d="M32 9C20.4 9 11 18.2 11 29.5C11 43.1 26.8 53.3 30.8 55.9C31.5 56.4 32.5 56.4 33.2 55.9C37.2 53.3 53 43.1 53 29.5C53 18.2 43.6 9 32 9Z"
            fill={`url(#pin_${uid})`}
          />
          <path
            d="M32 10.2C21.1 10.2 12.2 18.8 12.2 29.5C12.2 42 26.7 51.6 31.4 54.8C31.8 55 32.2 55 32.6 54.8C37.3 51.6 51.8 42 51.8 29.5C51.8 18.8 42.9 10.2 32 10.2Z"
            stroke="#FFFFFF"
            strokeOpacity="0.18"
            strokeWidth="1.2"
          />
          {/* Crisp geometric 'H' monogram centered inside pin */}
          <path
            d="M23.5 21.5V38.5M40.5 21.5V38.5M23.5 30H40.5"
            stroke="#FFF9FA"
            strokeWidth="4.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      {showWordmark && (
        <span className={cn('font-campus font-extrabold uppercase tracking-[0.12em] text-white leading-none flex items-baseline', textClass)}>
          <span>HANG</span>
          <span className="text-[#FB4E68] font-serif-display lowercase italic font-normal tracking-normal ml-[1px]">
            out
          </span>
        </span>
      )}
    </span>
  );
}
