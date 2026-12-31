import React from 'react';
import { Search, X } from 'lucide-react';

interface FindBarProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  matchCount?: number;
  totalCount?: number;
  compact?: boolean;
  className?: string;
}

export function FindBar({
  value,
  onChange,
  placeholder = 'Find records...',
  matchCount,
  totalCount,
  compact = false,
  className = '',
}: FindBarProps) {
  const hasQuery = value.trim().length > 0;
  const showCounts =
    typeof matchCount === 'number' && typeof totalCount === 'number';

  return (
    <div
      className={`flex flex-wrap items-center gap-2.5 ${className}`}
    >
      <div className="relative flex-1 min-w-0 sm:min-w-[200px] w-full sm:w-auto">
        <Search
          className={`text-slate-400 pointer-events-none absolute left-3 ${
            compact ? 'w-3.5 h-3.5 top-2.5' : 'w-4 h-4 top-2.5'
          }`}
        />
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          className={`w-full bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700/15 focus:border-blue-700 transition-colors ${
            compact
              ? 'pl-8 pr-8 py-1.5 text-xs'
              : 'pl-9 pr-9 py-2 text-xs sm:text-sm'
          }`}
        />
        {hasQuery && (
          <button
            type="button"
            onClick={() => onChange('')}
            aria-label="Clear search"
            className={`absolute right-2.5 text-slate-400 hover:text-slate-700 cursor-pointer ${
              compact ? 'top-2' : 'top-2.5'
            }`}
          >
            <X className={compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
          </button>
        )}
      </div>

      {showCounts && (
        <span className="text-[11px] font-mono tabular-nums text-slate-500 whitespace-nowrap shrink-0">
          {hasQuery
            ? `${matchCount} of ${totalCount} matched`
            : `${totalCount} total`}
        </span>
      )}
    </div>
  );
}
