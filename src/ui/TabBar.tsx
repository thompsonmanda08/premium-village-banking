import type { ReactNode } from 'react';
import { NavLink } from 'react-router';
import { cn } from './cn';

export type Tab = { to: string; label: string; end?: boolean };

/** Route-driven segmented tabs. Sticky under the phone top bar so the way to the sibling views never scrolls off. */
export function TabBar({ label, tabs, actions }: { label: string; tabs: Tab[]; actions?: ReactNode }) {
  return (
    <nav aria-label={label} className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-20 -mx-4 mb-4 flex items-center gap-2 bg-canvas px-4 py-2 md:static md:justify-between md:z-auto md:mx-0 md:mb-6 md:bg-transparent md:p-0">
      <ul className="grid min-w-0 flex-1 gap-1 rounded-full md:flex-none border border-line bg-surface p-1 md:inline-grid" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
        {tabs.map((t) => (
          <li key={t.to}>
            <NavLink
              to={t.to}
              end={t.end}
              replace
              className={({ isActive }) =>
                cn(
                  'flex h-11 items-center justify-center rounded-full px-2 text-sm font-medium transition duration-150 active:scale-[.97] md:h-10 md:px-5',
                  isActive ? 'bg-accent-solid text-on-accent' : 'text-muted hover:bg-surface-2 hover:text-fg',
                )
              }
            >
              {t.label}
            </NavLink>
          </li>
        ))}
      </ul>
      {actions ? <div className="shrink-0">{actions}</div> : null}
    </nav>
  );
}
