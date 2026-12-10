import { Navigate, useParams } from 'react-router';
import { PlanPage } from '@/features/plan/PlanPage';
import { RecordPage } from '@/features/record/RecordPage';
import { HeaderOwned, PageHeader, TabBar } from '@/ui';
import { PassbookPage } from './PassbookPage';

const TABS = [
  { slug: undefined, label: 'Statement', Panel: PassbookPage },
  { slug: 'plan', label: 'Plan', Panel: PlanPage },
  { slug: 'history', label: 'History', Panel: RecordPage },
] as const;

/** Passbook, Plan and My record as tabs of one page: one header, one tab bar, only the panel swaps. */
export function MyMoneyPage() {
  const { tab } = useParams();
  const current = TABS.find((t) => t.slug === tab);
  if (!current) return <Navigate to="/passbook" replace />;
  const { Panel } = current;
  return (
    <HeaderOwned.Provider value>
      <PageHeader title="Passbook" phoneTitleInBar />
      <TabBar label="Your money" tabs={TABS.map((t) => ({ to: t.slug ? `/passbook/${t.slug}` : '/passbook', label: t.label, end: !t.slug }))} />
      <Panel />
    </HeaderOwned.Provider>
  );
}
