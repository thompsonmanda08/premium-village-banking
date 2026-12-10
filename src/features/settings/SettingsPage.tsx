import { Navigate, useParams } from 'react-router';
import { useGroup } from '@/features/group/GroupContext';
import { PageHeader, TabBar } from '@/ui';
import { GroupDetailsSection } from './GroupDetailsSection';
import { PeopleSection } from './PeopleSection';
import { RulesSection } from './RulesSection';
import { VisibilitySection } from './VisibilitySection';

export const SETTINGS_TABS = [
  { slug: 'general', label: 'General', Panel: GroupDetailsSection },
  { slug: 'privacy', label: 'Privacy', Panel: VisibilitySection },
  { slug: 'members', label: 'Members', Panel: PeopleSection },
  { slug: 'rules', label: 'Rules', Panel: RulesSection },
] as const;

export function SettingsPage() {
  const { isAdmin, group } = useGroup();
  const { tab } = useParams();
  // RLS is the real gate; this only keeps a member who types the URL from seeing a page of refusals.
  if (!isAdmin) return <Navigate to="/" replace />;
  const current = SETTINGS_TABS.find((t) => t.slug === tab);
  if (!current) return <Navigate to="/settings/general" replace />;
  const { Panel } = current;

  return (
    <div>
      <PageHeader title="Group settings" subtitle={group.name} />
      <TabBar label="Settings sections" tabs={SETTINGS_TABS.map((t) => ({ to: `/settings/${t.slug}`, label: t.label }))} />
      <Panel />
    </div>
  );
}
