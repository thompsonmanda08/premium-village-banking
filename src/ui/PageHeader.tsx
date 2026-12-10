import { createContext, useContext, type ReactNode } from 'react';

/** A tabbed page renders the page title and tabs once; a panel inside it keeps only its subtitle and actions. */
export const HeaderOwned = createContext(false);

/** `phoneTitleInBar`: the sticky phone top bar already shows this exact title, so the h1 stays for screen readers only. */
export function PageHeader({ title, subtitle, actions, phoneTitleInBar }: { title: string; subtitle?: ReactNode; actions?: ReactNode; phoneTitleInBar?: boolean }) {
  const owned = useContext(HeaderOwned);
  if (owned && !subtitle && !actions) return null;
  return (
    <header className={`flex flex-wrap items-end justify-between gap-3 md:mb-8 ${phoneTitleInBar && !subtitle && !actions ? 'max-md:mb-0' : 'mb-6'}`}>
      <div className="min-w-0">
        {owned ? null : <h1 className={`${phoneTitleInBar ? 'max-md:sr-only ' : ''}text-2xl font-semibold tracking-tight text-balance text-fg md:text-[2rem] md:leading-tight`}>{title}</h1>}
        {subtitle ? <p className="mt-1 text-base text-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex gap-2">{actions}</div> : null}
    </header>
  );
}
