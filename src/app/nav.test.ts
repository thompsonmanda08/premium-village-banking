import { expect, test } from 'vitest';
import { bottomNav, moreItems, topNavItems } from './nav';

const keys = (items: { key: string }[]) => items.map((i) => i.key);

test('members: Home, Passbook, Declare, Group in the bottom nav', () => {
  expect(keys(bottomNav(false))).toEqual(['home', 'passbook', 'declare', 'group']);
  expect(keys(moreItems(false))).toEqual(['account']);
});

test('admins: Desk replaces Group, Group moves into More', () => {
  expect(keys(bottomNav(true))).toEqual(['home', 'passbook', 'declare', 'desk']);
  expect(keys(moreItems(true))).toEqual(['group', 'settings', 'account']);
});

test('desktop nav shows Desk only to admins', () => {
  expect(keys(topNavItems(false))).not.toContain('desk');
  expect(keys(topNavItems(true))).toContain('desk');
});
