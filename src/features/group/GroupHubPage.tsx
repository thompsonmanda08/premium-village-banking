import { Navigate, useParams } from 'react-router';
import { ReportPage } from '@/features/report/ReportPage';
import { RulesPage } from '@/features/rules/RulesPage';
import { HeaderOwned, PageHeader, TabBar } from '@/ui';
import { GroupPage } from './GroupPage';

const TABS = [
  { slug: undefined, label: 'Members', Panel: GroupPage },
  { slug: 'rules', label: 'Rules', Panel: RulesPage },
  { slug: 'report', label: 'Report', Panel: ReportPage },
] as const;

/** Group, Rules and the monthly report as tabs of one page. The report tab keeps a month: /group/report/2026-05. */
export function GroupHubPage() {
  const { tab } = useParams();
  const current = TABS.find((t) => t.slug === tab);
  if (!current) return <Navigate to="/group" replace />;
  const { Panel } = current;
  return (
    <HeaderOwned.Provider value>
      <PageHeader title="Group" phoneTitleInBar />
      <TabBar label="Group" tabs={TABS.map((t) => ({ to: t.slug ? `/group/${t.slug}` : '/group', label: t.label, end: !t.slug }))} />
      <Panel />
    </HeaderOwned.Provider>
  );
}
