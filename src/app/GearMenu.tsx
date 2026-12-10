import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { LogOut, Settings, User } from 'lucide-react';
import { useSignOut } from '@/features/auth/useSignOut';
import { useGroup } from '@/features/group/GroupContext';
import { cn } from '@/ui';

const item = 'flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-medium text-fg transition duration-150 hover:bg-surface-2';

/** The header gear: a small menu with Group settings (admins), Account and Sign out. */
export function GearMenu({ className }: { className?: string }) {
  const { isAdmin } = useGroup();
  const { signOut, pending } = useSignOut();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-label="Settings menu"
        title="Settings"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={cn(className, open ? 'border-transparent bg-accent-solid text-on-accent' : 'border-line bg-surface text-muted hover:text-fg')}
      >
        <Settings aria-hidden className="size-5" />
      </button>
      {open ? (
        <div role="menu" aria-label="Settings" className="absolute right-0 top-full z-40 mt-2 w-56 rounded-2xl border border-line bg-surface p-1.5 shadow-lg">
          {isAdmin ? (
            <Link role="menuitem" to="/settings" viewTransition className={item}>
              <Settings aria-hidden className="size-5 text-muted" />
              Group settings
            </Link>
          ) : null}
          <Link role="menuitem" to="/account" viewTransition className={item}>
            <User aria-hidden className="size-5 text-muted" />
            Account
          </Link>
          <button type="button" role="menuitem" disabled={pending} onClick={() => void signOut()} className={cn(item, 'disabled:opacity-60')}>
            <LogOut aria-hidden className="size-5 text-muted" />
            Sign out
          </button>
        </div>
      ) : null}
    </div>
  );
}
