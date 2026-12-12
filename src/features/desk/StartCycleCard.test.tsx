import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { renderLedger } from '@/features/ledger/testFixtures';
import { defaultStartValues, toRulesPayload } from '@/features/settings/rulesForm';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc } }));
const { StartCycleCard } = await import('./StartCycleCard');

const defaults = () => defaultStartValues(new Date());

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: 'c1', error: null });
});

test('shows the cycle fields and wallets, with the rules folded away', () => {
  renderLedger(<StartCycleCard groupId="g1" />, { isAdmin: true });
  expect(screen.getByRole('heading', { name: 'Start your first cycle' })).toBeInTheDocument();
  expect(screen.getByLabelText('Cycle name')).toHaveValue(defaults().label);
  expect(screen.getByLabelText('Wallets')).toHaveValue('Airtel, MTN');
  expect(screen.getByText('Rules').closest('details')).not.toHaveAttribute('open');
});

test('starting with the defaults sends them to start_cycle', async () => {
  renderLedger(<StartCycleCard groupId="g1" />, { isAdmin: true });
  await userEvent.click(screen.getByRole('button', { name: 'Start cycle' }));
  const v = defaults();
  expect(rpc).toHaveBeenCalledWith('start_cycle', {
    p_group: 'g1', p_label: v.label, p_starts_on: v.starts_on, p_ends_on: v.ends_on, p_payout_on: v.payout_on,
    p_rules: toRulesPayload(v), p_wallets: ['Airtel', 'MTN'],
  });
});

test('a blank cycle name is refused before any request', async () => {
  renderLedger(<StartCycleCard groupId="g1" />, { isAdmin: true });
  await userEvent.clear(screen.getByLabelText('Cycle name'));
  await userEvent.click(screen.getByRole('button', { name: 'Start cycle' }));
  expect(screen.getByText('Enter a name for the cycle.')).toBeInTheDocument();
  expect(rpc).not.toHaveBeenCalled();
});

test('wallets need at least one name', async () => {
  renderLedger(<StartCycleCard groupId="g1" />, { isAdmin: true });
  await userEvent.clear(screen.getByLabelText('Wallets'));
  await userEvent.type(screen.getByLabelText('Wallets'), ' , ');
  await userEvent.click(screen.getByRole('button', { name: 'Start cycle' }));
  expect(screen.getByText('Enter at least one wallet.')).toBeInTheDocument();
  expect(rpc).not.toHaveBeenCalled();
});

test('a group that already has a cycle is told so', async () => {
  rpc.mockResolvedValue({ data: null, error: { message: 'cycle_already_active', code: 'P0001' } });
  renderLedger(<StartCycleCard groupId="g1" />, { isAdmin: true });
  await userEvent.click(screen.getByRole('button', { name: 'Start cycle' }));
  expect(await screen.findByText('This group already has a running cycle.')).toBeInTheDocument();
});

test('success refreshes the desk cycle', async () => {
  const invalidate = vi.spyOn(QueryClient.prototype, 'invalidateQueries');
  renderLedger(<StartCycleCard groupId="g1" />, { isAdmin: true });
  await userEvent.click(screen.getByRole('button', { name: 'Start cycle' }));
  await vi.waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['ledger-cycle', 'g1'] }));
  invalidate.mockRestore();
});

test('success also refreshes the wallets the desk already fetched as empty', async () => {
  const invalidate = vi.spyOn(QueryClient.prototype, 'invalidateQueries');
  renderLedger(<StartCycleCard groupId="g1" />, { isAdmin: true });
  await userEvent.click(screen.getByRole('button', { name: 'Start cycle' }));
  await vi.waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['wallets', 'g1'] }));
  invalidate.mockRestore();
});

const setDate = async (label: string, value: string) => {
  const input = screen.getByLabelText(label);
  await userEvent.clear(input);
  await userEvent.type(input, value);
};

test('a cycle longer than twelve months is refused before any request', async () => {
  renderLedger(<StartCycleCard groupId="g1" />, { isAdmin: true });
  const v = defaults();
  const [y, m] = v.starts_on.split('-').map(Number);
  const end = new Date(y!, m! - 1 + 13, 1);
  await setDate('Ends on', `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, '0')}-01`);
  await userEvent.click(screen.getByRole('button', { name: 'Start cycle' }));
  expect(screen.getByText('A first cycle runs 3 to 12 months.')).toBeInTheDocument();
  expect(rpc).not.toHaveBeenCalled();
});

test('a cycle no longer than its closing months is refused', async () => {
  renderLedger(<StartCycleCard groupId="g1" />, { isAdmin: true });
  const v = defaults();
  const [y, m] = v.starts_on.split('-').map(Number);
  const end = new Date(y!, m! - 1 + 3, 1);
  await setDate('Ends on', `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, '0')}-01`);
  await setDate('Payout day', v.starts_on);
  await userEvent.click(screen.getByRole('button', { name: 'Start cycle' }));
  expect(screen.getByText('The cycle must be longer than its closing months.')).toBeInTheDocument();
  expect(rpc).not.toHaveBeenCalled();
});

test('a start more than two months back is refused', async () => {
  renderLedger(<StartCycleCard groupId="g1" />, { isAdmin: true });
  const back = new Date();
  back.setMonth(back.getMonth() - 4, 1);
  await setDate('Starts on', `${back.getFullYear()}-${String(back.getMonth() + 1).padStart(2, '0')}-01`);
  await userEvent.click(screen.getByRole('button', { name: 'Start cycle' }));
  expect(screen.getByText('Start no more than 2 months back.')).toBeInTheDocument();
  expect(rpc).not.toHaveBeenCalled();
});

test('a wallet name over 40 characters is refused', async () => {
  renderLedger(<StartCycleCard groupId="g1" />, { isAdmin: true });
  await userEvent.clear(screen.getByLabelText('Wallets'));
  await userEvent.type(screen.getByLabelText('Wallets'), 'x'.repeat(41));
  await userEvent.click(screen.getByRole('button', { name: 'Start cycle' }));
  expect(screen.getByText('Keep each wallet name to 40 characters.')).toBeInTheDocument();
  expect(rpc).not.toHaveBeenCalled();
});
