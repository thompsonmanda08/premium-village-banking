import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { RULE_FIELD_GROUPS } from '@/features/settings/RulesSection';
import { defaultStartValues, toRulesPayload, validateRules, type RulesFormValues } from '@/features/settings/rulesForm';
import { localISODate } from '@/lib/format';
import { friendlyError } from '@/lib/errors';
import { haptic } from '@/lib/haptics';
import { supabase } from '@/lib/supabase';
import { Alert, Button, Card, CardHeader, TextField } from '@/ui';

const walletNames = (text: string) => text.split(',').map((w) => w.trim()).filter(Boolean);

// Calendar months from the start month up to the end month, as private.cycle_months counts them.
const monthsBetween = (from: string, to: string) => {
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  return (ty! * 12 + tm!) - (fy! * 12 + fm!);
};

/** The limits start_cycle enforces on top of the rules form, so the form can point at the field. */
function startLimits(v: RulesFormValues, today: Date): Partial<Record<keyof RulesFormValues, string>> {
  const e: Partial<Record<keyof RulesFormValues, string>> = {};
  if (v.starts_on && v.starts_on < localISODate(new Date(today.getFullYear(), today.getMonth() - 2, today.getDate()))) {
    e.starts_on = 'Start no more than 2 months back.';
  }
  if (v.starts_on && v.ends_on > v.starts_on) {
    const months = monthsBetween(v.starts_on, v.ends_on);
    if (months < 3 || months > 12) e.ends_on = 'A first cycle runs 3 to 12 months.';
    else if (months <= Number(v.closing_months)) e.ends_on = 'The cycle must be longer than its closing months.';
  }
  return e;
}

/** A group with no active cycle starts its first one here: dates, wallets and rules, then month 1 opens. */
export function StartCycleCard({ groupId }: { groupId: string }) {
  const qc = useQueryClient();
  const [values, setValues] = useState(() => defaultStartValues(new Date()));
  const [wallets, setWallets] = useState('Airtel, MTN');
  const [showErrors, setShowErrors] = useState(false);

  const errors = { ...startLimits(values, new Date()), ...validateRules(values) };
  const names = walletNames(wallets);
  const walletError =
    names.length === 0 ? 'Enter at least one wallet.'
    : names.length > 5 ? 'Use 5 wallets or fewer.'
    : names.some((w) => w.length > 40) ? 'Keep each wallet name to 40 characters.'
    : undefined;

  const start = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc('start_cycle', {
        p_group: groupId,
        p_label: values.label.trim(),
        p_starts_on: values.starts_on,
        p_ends_on: values.ends_on,
        p_payout_on: values.payout_on,
        p_rules: toRulesPayload(values),
        p_wallets: names,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      haptic();
      void qc.invalidateQueries({ queryKey: ['ledger-cycle', groupId] });
      // The desk fetched the wallets before the cycle existed; start_cycle just made them.
      void qc.invalidateQueries({ queryKey: ['wallets', groupId] });
    },
  });

  const [cycle, ...rules] = RULE_FIELD_GROUPS;
  const field = (f: (typeof RULE_FIELD_GROUPS)[number]['fields'][number]) => (
    <TextField
      key={f.key}
      label={f.label}
      hint={f.hint}
      type={f.type ?? 'text'}
      inputMode={f.inputMode}
      maxLength={f.maxLength}
      value={values[f.key]}
      onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
      error={showErrors ? errors[f.key] : undefined}
    />
  );

  return (
    <Card>
      <CardHeader title="Start your first cycle" subtitle="Set the dates and the wallets members pay into. Rules lock once the cycle starts." />
      <form
        className="grid gap-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          setShowErrors(true);
          if (Object.keys(errors).length === 0 && !walletError) start.mutate();
        }}
      >
        {start.isError ? <Alert tone="danger">{friendlyError(start.error)}</Alert> : null}
        <div className="grid gap-3 sm:grid-cols-2">{cycle!.fields.map(field)}</div>
        <TextField
          label="Wallets"
          hint="Mobile money wallets, separated by commas."
          value={wallets}
          onChange={(e) => setWallets(e.target.value)}
          error={showErrors ? walletError : undefined}
        />
        <details className="rounded-xl border border-line p-3">
          <summary className="cursor-pointer text-sm font-semibold text-fg">Rules</summary>
          <div className="mt-3 grid gap-4">
            {rules.map((g) => (
              <section key={g.title} aria-label={g.title} className="grid gap-3">
                <h3 className="text-sm font-semibold text-muted">{g.title}</h3>
                <div className="grid gap-3 sm:grid-cols-2">{g.fields.map(field)}</div>
              </section>
            ))}
          </div>
        </details>
        <Button type="submit" isLoading={start.isPending}>Start cycle</Button>
      </form>
    </Card>
  );
}
