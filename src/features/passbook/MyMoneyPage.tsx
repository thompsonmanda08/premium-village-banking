import { useState } from 'react';
import { Flag } from 'lucide-react';
import { Navigate, useParams } from 'react-router';
import { useGroup } from '@/features/group/GroupContext';
import { latestStatement } from '@/features/ledger/memberViews';
import { useLedgerCycle, useMyStatements } from '@/features/ledger/queries';
import { PlanPage } from '@/features/plan/PlanPage';
import { QueryFigureSheet } from '@/features/queries/QueryFigureSheet';
import { RecordPage } from '@/features/record/RecordPage';
import { Button, HeaderOwned, PageHeader, TabBar } from '@/ui';
import { PassbookPage } from './PassbookPage';

const TABS = [
  { slug: undefined, label: 'Statement', Panel: PassbookPage },
  { slug: 'plan', label: 'Plan', Panel: PlanPage },
  { slug: 'history', label: 'History', Panel: RecordPage },
] as const;

/** Passbook, Plan and My record as tabs of one page: one header, one tab bar, only the panel swaps. */
export function MyMoneyPage() {
  const { tab } = useParams();
  const { group, member } = useGroup();
  const cycle = useLedgerCycle(group.id);
  const statements = useMyStatements(member?.id);
  const latest = latestStatement(statements.data ?? [], cycle.data?.periods ?? []);
  const [reporting, setReporting] = useState(false);
  const current = TABS.find((t) => t.slug === tab);
  if (!current) return <Navigate to="/passbook" replace />;
  const { Panel } = current;
  return (
    <HeaderOwned.Provider value>
      {/* On every tab: a wrong figure is noticed on Plan and History as often as on the Statement. */}
      <PageHeader title="Passbook" phoneTitleInBar />
      <TabBar
        label="Your money"
        tabs={TABS.map((t) => ({ to: t.slug ? `/passbook/${t.slug}` : '/passbook', label: t.label, end: !t.slug }))}
        actions={latest ? (
          <Button variant="danger" onClick={() => setReporting(true)} leftIcon={<Flag className="size-4" />} aria-label="Report a figure">
            <span className="max-md:sr-only">Report a figure</span>
          </Button>
        ) : undefined}
      />
      <Panel />
      {reporting && latest ? <QueryFigureSheet periodId={latest.period.id} field="cum_savings" open onClose={() => setReporting(false)} /> : null}
    </HeaderOwned.Provider>
  );
}
