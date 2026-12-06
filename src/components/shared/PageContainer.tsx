import React from 'react';

interface PageContainerProps {
  children: React.ReactNode;
  title?: string;
  subtitle?: string;
  actions?: React.ReactNode;
}

export default function PageContainer({
  children,
  title,
  subtitle,
  actions,
}: PageContainerProps) {
  return (
    <div className="w-full max-w-[1320px] mx-auto px-3 sm:px-6 lg:px-10 py-3 sm:py-7 pb-24 sm:pb-10 flex flex-col gap-4 sm:gap-6 relative z-10">
      {(title || subtitle || actions) && (
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2.5 sm:gap-4 border-b border-white/10 pb-3.5 sm:pb-5">
          <div className="flex-1 min-w-0">
            {title && (
              <h1 className="text-xl sm:text-4xl font-normal font-heading tracking-[-0.03em] text-white leading-tight">
                {title}
              </h1>
            )}
            {subtitle && (
              <p className="mt-1 sm:mt-2.5 text-[10px] sm:text-[11px] tracking-[0.12em] text-neutral-500 uppercase truncate">
                {subtitle}
              </p>
            )}
          </div>
          {actions && (
            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
              {actions}
            </div>
          )}
        </div>
      )}
      <div className="flex-1">
        {children}
      </div>
    </div>
  );
}
