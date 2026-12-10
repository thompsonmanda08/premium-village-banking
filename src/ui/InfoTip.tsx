import { Info } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

/**
 * An "i" beside a label. Hover, focus or a tap shows the explanation; a second tap, a tap elsewhere or Escape closes it.
 * The explanation is `fixed` and clamped to the viewport, so no card edge or `overflow-hidden` clips it and it works anywhere a label does.
 */
export function InfoTip({ label, children }: { label: string; children: string }) {
  const [open, setOpen] = useState(false);
  const hovered = useRef(false); // a mouse is over it, so the tip is already showing
  const root = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const id = useId();

  useLayoutEffect(() => {
    if (!open || !root.current) return setPos(null);
    const place = () => {
      const r = root.current!.getBoundingClientRect();
      const width = Math.min(256, window.innerWidth - 16);
      setPos({ top: r.bottom + 6, left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)) });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place); };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  return (
    <span
      ref={root}
      className="inline-flex"
      onPointerEnter={(e) => { if (e.pointerType === 'mouse') { hovered.current = true; setOpen(true); } }}
      onPointerLeave={(e) => { if (e.pointerType === 'mouse') { hovered.current = false; setOpen(false); } }}
    >
      <button
        type="button"
        aria-label={`What is ${label}?`}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        // A tap or Enter toggles it; a click under a mouse that is already showing it does nothing.
        onClick={() => { if (!hovered.current) setOpen((o) => !o); }}
        onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}
        className="-m-3 inline-flex size-11 items-center justify-center rounded-full text-muted transition duration-150 hover:text-fg"
      >
        <Info aria-hidden className="size-4" />
      </button>
      {open ? (
        <span id={id} role="tooltip" style={pos ?? { visibility: 'hidden' }} className="fixed z-[80] w-[min(16rem,calc(100vw-1rem))] rounded-xl bg-fg px-3 py-2 text-sm font-normal text-canvas shadow-lg">
          {children}
        </span>
      ) : null}
    </span>
  );
}
