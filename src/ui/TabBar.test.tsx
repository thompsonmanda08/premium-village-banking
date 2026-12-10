import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { expect, test } from 'vitest';
import { TabBar } from './TabBar';

const tabs = [{ to: '/p', label: 'One', end: true }, { to: '/p/two', label: 'Two' }];

test('marks the current tab and moves on a tap', async () => {
  render(
    <MemoryRouter initialEntries={['/p']}>
      <TabBar label="Test" tabs={tabs} />
      <Routes><Route path="*" element={null} /></Routes>
    </MemoryRouter>,
  );
  expect(screen.getByRole('link', { name: 'One' })).toHaveAttribute('aria-current', 'page');
  await userEvent.click(screen.getByRole('link', { name: 'Two' }));
  expect(screen.getByRole('link', { name: 'Two' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('link', { name: 'One' })).not.toHaveAttribute('aria-current');
});
