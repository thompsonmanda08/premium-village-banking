import { friendlyError } from '@/lib/errors';
import { money } from '@/lib/format';
import { useMinimumBreakdown } from '@/features/queries/queryHooks';
import { Alert, InfoTip, Skeleton } from '@/ui';

type Props = { memberId: string; periodId: string };

/** Why the next minimum is what it is: the three parts, from the database. Nothing for a member with no statement. */
export function BreakdownPanel({ memberId, periodId }: Props) {
  const q = useMinimumBreakdown(memberId, periodId);
  if (q.isError) return <Alert tone="danger">{friendlyError(q.error)}</Alert>;
  if (!q.data) return <div key="loading" role="status"><span className="sr-only">Loading why this figure</span><Skeleton className="h-36" /></div>;
  const b = q.data;
  if ('none' in b) return null;
  if ('imported' in b) return <p className="rounded-xl bg-surface-2 px-4 py-3 text-sm text-muted">From the treasurer’s workbook; not itemised</p>;
  const parts = [
    { label: 'Instalments due', value: b.instalments },
    { label: 'Interest on idle cash', value: b.excess },
    { label: 'Unpaid from earlier months', value: b.earlier_shortfall },
  ];
  return (
    <div className="rounded-xl bg-surface-2 px-4 py-3">
      <p className="flex items-center gap-1 text-sm font-semibold text-fg">Why this figure <InfoTip label="Why this figure">Instalments due are loan repayments for the month. Interest on idle cash and anything unpaid from earlier months are added.</InfoTip></p>
      <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 text-sm">
        {parts.map((p) => (
          <div key={p.label} className="col-span-2 grid grid-cols-subgrid">
            <dt className="text-muted">{p.label}</dt>
            <dd className="tabular text-right text-fg">{money(p.value)}</dd>
          </div>
        ))}
        <div className="col-span-2 grid grid-cols-subgrid font-semibold">
          <dt className="text-fg">Minimum to pay next month</dt>
          <dd className="tabular text-right text-fg">{money(b.minimum)}</dd>
        </div>
      </dl>
      {b.capped_to_owed ? <p className="mt-2 text-sm text-muted">{b.minimum === 0 ? 'Nothing owed' : 'Capped to what you owe'}</p> : null}
    </div>
  );
}
