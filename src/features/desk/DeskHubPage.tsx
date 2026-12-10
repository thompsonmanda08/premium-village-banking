import { Navigate, useParams } from 'react-router';
import { useGroup } from '@/features/group/GroupContext';
import { NotFound } from '@/features/shells/NotFound';
import { HeaderOwned, PageHeader, TabBar } from '@/ui';
import { ClosePage } from './ClosePage';
import { DeskPage } from './DeskPage';
import { LedgerCheckPage } from './LedgerCheckPage';
import { MembersPage } from './MembersPage';
import { PoolPage } from './PoolPage';
import { ReportsPage } from './ReportsPage';

const TABS = [
  { slug: undefined, label: 'Month', Panel: DeskPage },
  { slug: 'members', label: 'Members', Panel: MembersPage },
  { slug: 'pool', label: 'Payouts', Panel: PoolPage },
  { slug: 'close', label: 'Month end', Panel: ClosePage },
  { slug: 'reports', label: 'Reports', Panel: ReportsPage },
] as const;

/** The treasurer's desk as tabs of one page. The ledger check is reached from the Month tab and keeps the tab bar. */
export function DeskHubPage() {
  const { isAdmin } = useGroup();
  const { tab } = useParams();
  if (!isAdmin) return <NotFound title="This page is for admins" body="Ask your treasurer if you think you should have access." />;
  const Panel = tab === 'ledger-check' ? LedgerCheckPage : TABS.find((t) => t.slug === tab)?.Panel;
  if (!Panel) return <Navigate to="/desk" replace />;
  return (
    <HeaderOwned.Provider value>
      <PageHeader title="Treasurer desk" phoneTitleInBar />
      <TabBar label="Desk" tabs={TABS.map((t) => ({ to: t.slug ? `/desk/${t.slug}` : '/desk', label: t.label, end: !t.slug }))} />
      <Panel />
    </HeaderOwned.Provider>
  );
}
