import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { renderLedger, statement, year } from '@/features/ledger/testFixtures';

vi.mock('@/features/ledger/queries', () => ({
  useLedgerCycle: () => ({ data: { cycle: { id: 'c1', label: 'Cycle 2026' }, periods: year(8) } }),
  useMyStatements: () => ({ data: [statement({ period_id: 'p8' })] }),
}));
vi.mock('./PassbookPage', () => ({ PassbookPage: () => <p>statement panel</p> }));
vi.mock('@/features/plan/PlanPage', () => ({ PlanPage: () => <p>plan panel</p> }));
vi.mock('@/features/record/RecordPage', () => ({ RecordPage: () => <p>history panel</p> }));
vi.mock('@/features/queries/QueryFigureSheet', () => ({ QueryFigureSheet: ({ periodId }: { periodId: string }) => <p>report sheet for {periodId}</p> }));
const { MyMoneyPage } = await import('./MyMoneyPage');

test('Report a figure is in the header of the tabbed page and opens the sheet for the latest closed month', async () => {
  renderLedger(<MyMoneyPage />);
  expect(screen.getByText('statement panel')).toBeInTheDocument();
  expect(screen.queryByText(/^report sheet/)).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Report a figure' }));
  expect(screen.getByText('report sheet for p8')).toBeInTheDocument();
});
