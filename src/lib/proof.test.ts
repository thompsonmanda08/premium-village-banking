import { beforeEach, expect, test, vi } from 'vitest';

const session = vi.hoisted(() => ({ value: { access_token: 'tok' } as { access_token: string } | null }));
vi.mock('./supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: session.value } }) } } }));
const { prepareProof, uploadProof, fetchProof, MAX_PROOF_BYTES } = await import('./proof');

const fetchMock = vi.fn();
beforeEach(() => {
  session.value = { access_token: 'tok' };
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

const file = (type: string, size = 10) => new File([new Uint8Array(size)], 'f', { type });

test('only photos and PDFs are accepted; a PDF over 4 MB is too large; a small PDF goes as it is', async () => {
  await expect(prepareProof(file('text/plain'))).rejects.toMatchObject({ code: 'invalid_file' });
  await expect(prepareProof(file('application/pdf', MAX_PROOF_BYTES + 1))).rejects.toMatchObject({ code: 'file_too_large' });
  const pdf = file('application/pdf');
  expect(await prepareProof(pdf)).toBe(pdf);
});

test('a photo the browser cannot shrink is sent as it is when small, and refused when large', async () => {
  const small = file('image/jpeg');
  expect(await prepareProof(small)).toBe(small); // no canvas in the test browser
  await expect(prepareProof(file('image/jpeg', MAX_PROOF_BYTES + 1))).rejects.toMatchObject({ code: 'file_too_large' });
});

test('upload sends the file to the month with the member’s token and returns its id', async () => {
  fetchMock.mockResolvedValue(Response.json({ id: 'proof-1' }));
  expect(await uploadProof('p1', 'm1', file('image/jpeg'))).toBe('proof-1');
  const [url, init] = fetchMock.mock.calls[0]!;
  expect(url).toBe('/api/proof?period=p1&member=m1');
  expect(init.headers).toMatchObject({ Authorization: 'Bearer tok', 'Content-Type': 'image/jpeg' });
});

test('upload failures keep the server’s code, and a dropped connection is upload_failed', async () => {
  fetchMock.mockResolvedValue(Response.json({ error: 'too_many_files' }, { status: 409 }));
  await expect(uploadProof('p1', 'm1', file('image/jpeg'))).rejects.toMatchObject({ code: 'too_many_files' });
  fetchMock.mockRejectedValue(new TypeError('network'));
  await expect(uploadProof('p1', 'm1', file('image/jpeg'))).rejects.toMatchObject({ code: 'upload_failed' });
  session.value = null;
  await expect(uploadProof('p1', 'm1', file('image/jpeg'))).rejects.toMatchObject({ code: 'not_signed_in' });
});

test('a photo is shrunk to a 1600px JPEG on the long side', async () => {
  const draw = vi.fn();
  vi.stubGlobal('createImageBitmap', async () => ({ width: 3200, height: 1600 }));
  const jpeg = new Blob(['j'], { type: 'image/jpeg' });
  const spy = vi.spyOn(document, 'createElement').mockImplementation(
    () => ({ getContext: () => ({ drawImage: draw }), toBlob: (cb: (b: Blob) => void) => cb(jpeg) }) as unknown as HTMLCanvasElement,
  );
  try {
    expect(await prepareProof(file('image/png'))).toBe(jpeg);
    expect(draw).toHaveBeenCalledWith(expect.anything(), 0, 0, 1600, 800);
  } finally {
    spy.mockRestore();
    vi.unstubAllGlobals();
  }
});

test('fetchProof returns a blob URL, and a refused fetch is proof_failed', async () => {
  URL.createObjectURL = vi.fn(() => 'blob:x');
  fetchMock.mockResolvedValue(new Response('%PDF', { headers: { 'Content-Type': 'application/pdf' } }));
  expect(await fetchProof('id 1')).toEqual({ url: 'blob:x', type: 'application/pdf' });
  expect(fetchMock.mock.calls[0]![0]).toBe('/api/proof?id=id%201');
  fetchMock.mockResolvedValue(new Response(null, { status: 403 }));
  await expect(fetchProof('id')).rejects.toMatchObject({ code: 'proof_failed' });
});
