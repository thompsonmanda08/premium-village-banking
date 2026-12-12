import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, expect, test, vi } from 'vitest';
import { ToastProvider } from '@/ui/Toast';

vi.mock('@/features/auth/SessionProvider', () => ({ useSession: () => ({ session: { user: { id: 'u1' } } }) }));
const membership = vi.hoisted(() => ({ value: { isPending: false, data: null as unknown } }));
vi.mock('./useMembership', () => ({ useMembership: () => membership.value }));
const rpc = vi.fn();
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));
const { CreateGroupPage } = await import('./CreateGroupPage');

const renderPage = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
      <ToastProvider>
        <MemoryRouter initialEntries={['/create']}>
          <Routes>
            <Route path="/create" element={<CreateGroupPage />} />
            <Route path="/" element={<p>Home</p>} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );

beforeEach(() => {
  rpc.mockReset();
  membership.value = { isPending: false, data: null };
});

test('waits for membership, and sends someone who already has a group home', () => {
  membership.value = { isPending: true, data: null };
  const { unmount } = renderPage();
  expect(screen.queryByRole('button', { name: 'Create group' })).toBeNull();
  unmount();
  membership.value = { isPending: false, data: { group: { id: 'g1' } } };
  renderPage();
  expect(screen.getByText('Home')).toBeInTheDocument();
});

test('a blank form shows errors and calls nothing', async () => {
  renderPage();
  await userEvent.click(screen.getByRole('button', { name: 'Create group' }));
  expect(screen.getByText('Enter a name for your group.')).toBeInTheDocument();
  expect(screen.getByText('Enter your full name.')).toBeInTheDocument();
  expect(rpc).not.toHaveBeenCalled();
});

test('creates a ZMW group with trimmed values and a default short name, then goes home', async () => {
  rpc.mockResolvedValue({ data: 'g1', error: null });
  renderPage();
  await userEvent.type(screen.getByLabelText('Group name'), '  Premium VB ');
  await userEvent.type(screen.getByLabelText('Full name'), 'Tafara Banda');
  expect(screen.getByLabelText(/Short name/)).toHaveAttribute('placeholder', 'Tafara');
  await userEvent.click(screen.getByRole('button', { name: 'Create group' }));
  expect(await screen.findByText('Home')).toBeInTheDocument();
  expect(rpc).toHaveBeenCalledWith('create_group', { p_name: 'Premium VB', p_currency: 'ZMW', p_full_name: 'Tafara Banda', p_short_name: 'Tafara' });
});

test('a default short name over 40 characters is refused', async () => {
  renderPage();
  await userEvent.type(screen.getByLabelText('Group name'), 'G');
  // The short name field caps typing at 40, so reach the limit through the default taken from a long first name.
  await userEvent.type(screen.getByLabelText('Full name'), 'A'.repeat(41));
  await userEvent.click(screen.getByRole('button', { name: 'Create group' }));
  expect(screen.getByText('Use 40 characters or fewer.')).toBeInTheDocument();
  expect(rpc).not.toHaveBeenCalled();
});

test('already in a group: warns and offers a way home', async () => {
  rpc.mockResolvedValue({ data: null, error: { message: 'already_in_group' } });
  renderPage();
  await userEvent.type(screen.getByLabelText('Group name'), 'G');
  await userEvent.type(screen.getByLabelText('Full name'), 'Tafara');
  await userEvent.click(screen.getByRole('button', { name: 'Create group' }));
  expect(await screen.findByText(/already a member of a group/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Go home' }));
  expect(screen.getByText('Home')).toBeInTheDocument();
});

test('another failure shows the error without the way home', async () => {
  rpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
  renderPage();
  await userEvent.type(screen.getByLabelText('Group name'), 'G');
  await userEvent.type(screen.getByLabelText('Full name'), 'Tafara');
  await userEvent.click(screen.getByRole('button', { name: 'Create group' }));
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Go home' })).toBeNull();
});

test('offers no currency choice: every group keeps its books in ZMW for now', () => {
  renderPage();
  expect(screen.queryByLabelText('Currency')).toBeNull();
});
