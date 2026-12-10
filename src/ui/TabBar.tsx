import { NavLink } from 'react-router';
import { cn } from './cn';

export type Tab = { to: string; label: string; end?: boolean };

/** Route-driven segmented tabs. Sticky under the phone top bar so the way to the sibling views never scrolls off. */
export function TabBar({ label, tabs }: { label: string; tabs: Tab[] }) {
  return (
    <nav aria-label={label} className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-20 -mx-4 mb-4 bg-canvas px-4 py-2 md:static md:z-auto md:mx-0 md:mb-6 md:bg-transparent md:p-0">
      <ul className="grid gap-1 rounded-full border border-line bg-surface p-1 md:inline-grid" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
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
    </nav>
  );
}
