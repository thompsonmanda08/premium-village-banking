import { useState } from 'react';
import { useGroup } from '@/features/group/GroupContext';
import { Button, SelectField, Sheet, TextField } from '@/ui';
import { QUERY_FIELDS, useMyQueries, useRaiseQuery } from './queryHooks';

type Props = { periodId: string; /** The figure picked when the sheet opens; the member can change it inside. */ field: string; open: boolean; onClose: () => void };

/** Report a figure on a closed statement to the treasurer. Earlier questions on the chosen figure, and any reply, show above the box. */
export function QueryFigureSheet({ periodId, field: initial, open, onClose }: Props) {
  const [field, setField] = useState(initial);
  const { member } = useGroup();
  const mine = useMyQueries(member?.id);
  const raise = useRaiseQuery();
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();
  // Closing mid-request would let the same question be sent twice.
  const close = () => {
    if (!raise.isPending) onClose();
  };
  const earlier = (mine.data ?? []).filter((q) => q.period_id === periodId && q.field === field);

  const submit = () => {
    const text = note.trim();
    if (!text) return setError('Say what looks wrong.');
    if (text.length > 500) return setError('Keep it to 500 characters or fewer.');
    setError(undefined);
    if (!raise.isPending) raise.mutate({ periodId, field, note: text }, { onSuccess: onClose });
  };

  return (
    <Sheet
      open={open}
      onClose={close}
      title="Report a figure"
      description="The treasurer will read this and reply. You can have up to 3 open questions."
      footer={<Button fullWidth isLoading={raise.isPending} onClick={submit}>Send question</Button>}
    >
      <form className="grid gap-4" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <SelectField label="Which figure?" value={field} onChange={(e) => setField(e.target.value)} disabled={raise.isPending}>
          {Object.entries(QUERY_FIELDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </SelectField>
        {earlier.length > 0 ? (
          <ul role="list" aria-label="Your earlier questions" className="grid gap-2 text-sm">
            {earlier.map((q) => (
              <li key={q.id} className="rounded-xl bg-surface-2 px-4 py-3">
                <p className="text-fg"><span className="sr-only">Your question: </span>{q.note}</p>
                {q.reply ? <p className="mt-1 text-muted"><span className="sr-only">Reply: </span>{q.reply}</p> : <p className="mt-1 text-muted">Waiting for a reply</p>}
              </li>
            ))}
          </ul>
        ) : null}
        <TextField label="What looks wrong?" maxLength={500} autoComplete="off" error={error} value={note} onChange={(e) => setNote(e.target.value)} />
      </form>
    </Sheet>
  );
}
