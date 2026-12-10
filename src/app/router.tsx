import type { ReactNode } from 'react';
import { createBrowserRouter, Navigate, useParams } from 'react-router';
import { AuthCallback } from '@/features/auth/AuthCallback';
import { RequireAuth } from '@/features/auth/RequireAuth';
import { SignInPage } from '@/features/auth/SignInPage';
import { AccountPage } from '@/features/account/AccountPage';
import { MemberLedgerPage } from '@/features/desk/MemberLedgerPage';
import { DeskHubPage } from '@/features/desk/DeskHubPage';
import { DeclarePage } from '@/features/declare/DeclarePage';
import { CreateGroupPage } from '@/features/group/CreateGroupPage';
import { GroupHubPage } from '@/features/group/GroupHubPage';
import { MyMoneyPage } from '@/features/passbook/MyMoneyPage';
import { RequireMembership } from '@/features/group/RequireMembership';
import { HomePage } from '@/features/home/HomePage';
import { InvitePage } from '@/features/invite/InvitePage';
import { TermsPage } from '@/features/legal/TermsPage';
import { SettingsPage } from '@/features/settings/SettingsPage';
import { NotFound } from '@/features/shells/NotFound';
import { AppShell } from './AppShell';
import { RouteError } from './RouteError';

function ReportRedirect() {
  const { month } = useParams();
  return <Navigate to={month ? `/group/report/${month}` : '/group/report'} replace />;
}

const page = (path: string, title: string, element: ReactNode) => ({ path, element, handle: { title } });

export const router = createBrowserRouter([
  {
    errorElement: <RouteError />,
    children: [
      { path: '/sign-in', element: <SignInPage /> },
      { path: '/auth/callback', element: <AuthCallback /> },
      { path: '/invite/:token', element: <InvitePage /> },
      { path: '/terms', element: <TermsPage /> },
      {
        element: <RequireAuth />,
        children: [
          { path: '/create-group', element: <CreateGroupPage /> },
          {
            element: <RequireMembership />,
            children: [
              {
                element: <AppShell />,
                errorElement: <RouteError />,
                children: [
                  { index: true, element: <HomePage />, handle: { title: 'Home' } },
                  page('passbook/:tab?', 'Passbook', <MyMoneyPage />),
                  page('declare', 'Declare', <DeclarePage />),
                  // Old addresses (bookmarks, the installed app's links) land on the matching tab.
                  { path: 'plan', element: <Navigate to="/passbook/plan" replace /> },
                  { path: 'record', element: <Navigate to="/passbook/history" replace /> },
                  page('group/:tab?/:month?', 'Group', <GroupHubPage />),
                  page('desk/members/:memberId', 'Member ledger', <MemberLedgerPage />),
                  page('desk/:tab?', 'Desk', <DeskHubPage />),
                  { path: 'rules', element: <Navigate to="/group/rules" replace /> },
                  { path: 'report/:month?', element: <ReportRedirect /> },
                  page('account', 'Account', <AccountPage />),
                  page('settings/:tab?', 'Group settings', <SettingsPage />),
                  page('*', 'Not found', <NotFound />),
                ],
              },
            ],
          },
        ],
      },
    ],
  },
]);
