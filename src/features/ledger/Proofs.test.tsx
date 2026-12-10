import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, expect, test, vi } from 'vitest';

const rows = vi.fn();
vi.mock('@/lib/supabase', () => {
  const q = { select: () => q, eq: () => q, order: () => rows() };
  return { supabase: { from: () => q } };
});
const fetchProof = vi.fn();
vi.mock('@/lib/proof', () => ({ PROOF_ACCEPT: 'image/*', fetchProof: (id: string) => fetchProof(id) }));
const { ProofLinks, ProofPicker } = await import('./Proofs');

const wrap = (ui: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

beforeEach(() => {
  rows.mockReset();
  fetchProof.mockReset();
  URL.revokeObjectURL = vi.fn();
});

test('picker hands the chosen file up, and Remove clears it', async () => {
  const seen: (File | null)[] = [];
  function Host() {
    const [f, setF] = useState<File | null>(null);
    return <ProofPicker file={f} onChange={(x) => { seen.push(x); setF(x); }} />;
  }
  wrap(<Host />);
  const input = screen.getByLabelText('Proof of payment (optional)') as HTMLInputElement;
  await userEvent.upload(input, new File(['x'], 'pay.png', { type: 'image/png' }));
  expect(seen.at(-1)?.name).toBe('pay.png');
  await userEvent.click(screen.getByRole('button', { name: 'Remove the file' }));
  expect(seen.at(-1)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Remove the file' })).toBeNull();
});

test('picker shows its error and points the input at it', () => {
  wrap(<ProofPicker file={null} onChange={() => {}} error="Too big" />);
  expect(screen.getByRole('alert')).toHaveTextContent('Too big');
  expect(screen.getByLabelText('Proof of payment (optional)')).toHaveAttribute('aria-describedby', 'proof-error');
});

test('no proofs: nothing rendered', async () => {
  rows.mockResolvedValue({ data: [], error: null });
  const { container } = wrap(<ProofLinks periodId="p1" memberId="m1" />);
  await vi.waitFor(() => expect(rows).toHaveBeenCalled());
  expect(container).toBeEmptyDOMElement();
});

test('opens a photo, then a PDF link, and revokes the blob URL on close', async () => {
  rows.mockResolvedValue({
    data: [
      { id: 'a', content_type: 'image/jpeg', created_at: '2026-11-05T10:00:00Z' },
      { id: 'b', content_type: 'application/pdf', created_at: '2026-11-06T10:00:00Z' },
    ],
    error: null,
  });
  fetchProof.mockImplementation(async (id: string) => (id === 'a' ? { url: 'blob:a', type: 'image/jpeg' } : { url: 'blob:b', type: 'application/pdf' }));
  wrap(<ProofLinks periodId="p1" memberId="m1" />);
  await userEvent.click(await screen.findByRole('button', { name: /View proof of payment: Photo 1/ }));
  expect(await screen.findByAltText('The proof of payment')).toHaveAttribute('src', 'blob:a');
  await userEvent.keyboard('{Escape}');
  await vi.waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:a'));
  await userEvent.click(screen.getByRole('button', { name: /View proof of payment: PDF 2/ }));
  expect(await screen.findByRole('link', { name: 'Open the PDF' })).toHaveAttribute('href', 'blob:b');
});

test('a proof that fails to load shows an error', async () => {
  rows.mockResolvedValue({ data: [{ id: 'a', content_type: 'image/png', created_at: '2026-11-05T10:00:00Z' }], error: null });
  fetchProof.mockRejectedValue(Object.assign(new Error('proof_failed'), { code: 'proof_failed' }));
  wrap(<ProofLinks periodId="p1" memberId="m1" />);
  await userEvent.click(await screen.findByRole('button', { name: /View proof/ }));
  expect(await screen.findByText(/could not be saved or loaded/)).toBeInTheDocument();
});
