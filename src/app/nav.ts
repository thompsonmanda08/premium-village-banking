import { BookOpen, ClipboardCheck, Home, PlusCircle, Settings, UserCircle, Users, type LucideIcon } from 'lucide-react';

export type NavKey = 'home' | 'passbook' | 'declare' | 'desk' | 'group' | 'account' | 'settings';
export type NavItem = { key: NavKey; label: string; to: string; icon: LucideIcon };

export const NAV: Record<NavKey, NavItem> = {
  home: { key: 'home', label: 'Home', to: '/', icon: Home },
  passbook: { key: 'passbook', label: 'Passbook', to: '/passbook', icon: BookOpen },
  declare: { key: 'declare', label: 'Declare', to: '/declare', icon: PlusCircle },
  desk: { key: 'desk', label: 'Desk', to: '/desk', icon: ClipboardCheck },
  group: { key: 'group', label: 'Group', to: '/group', icon: Users },
  account: { key: 'account', label: 'Account', to: '/account', icon: UserCircle },
  settings: { key: 'settings', label: 'Group settings', to: '/settings', icon: Settings },
};

const pick = (keys: NavKey[]) => keys.map((k) => NAV[k]);

export const bottomNav = (isAdmin: boolean) => pick(isAdmin ? ['home', 'passbook', 'declare', 'desk'] : ['home', 'passbook', 'declare', 'group']);
export const moreItems = (isAdmin: boolean) => pick(isAdmin ? ['group', 'settings', 'account'] : ['account']);
// Desktop: these sit in the pill nav; Group settings and Account are the round buttons beside it.
export const topNavItems = (isAdmin: boolean) =>
  pick(isAdmin
    ? ['home', 'passbook', 'declare', 'group', 'desk']
    : ['home', 'passbook', 'declare', 'group']);
