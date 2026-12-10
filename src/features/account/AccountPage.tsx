import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, LogOut } from 'lucide-react';
import { ThemeChoice } from '@/app/ThemeChoice';
import { useSession } from '@/features/auth/SessionProvider';
import { useSignOut } from '@/features/auth/useSignOut';
import { useGroup } from '@/features/group/GroupContext';
import { friendlyError } from '@/lib/errors';
import { haptic } from '@/lib/haptics';
import { supabase } from '@/lib/supabase';
import { Alert, Badge, Button, Card, CardHeader, PageHeader, Skeleton, TextField, useToast } from '@/ui';
import { checkPassword } from './password';

const PROVIDER_LABEL: Record<string, string> = { email: 'Email', google: 'Google' };
const providerLabel = (p: string) => PROVIDER_LABEL[p] ?? p.charAt(0).toUpperCase() + p.slice(1);

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');

type Field ='password' | 'confirm' | 'code';
type FormError = { text: string; field?: Field };

function SignInMethodsCard() {
  const { session } = useSession();
  const methods = useQuery({
    queryKey: ['identities', session?.user.id],
    // Only the provider names are kept: the identity rows carry emails and profile data that don't belong in the offline cache.
    queryFn: async () => {
      const { data, error } = await supabase.auth.getUserIdentities();
      if (error) throw error;
      return data.identities.map((i) => i.provider);
    },
    staleTime: 0, // coming back from Google must show it linked, not a copy from a minute ago
  });

  const providers = methods.data;
  return (
    <Card>
      <CardHeader title="Ways to sign in" />
      {providers ? (
        <>
          <ul role="list" aria-label="Ways to sign in" className="grid gap-2">
            {providers.map((p) => (
              <li key={p} className="flex min-h-12 items-center justify-between gap-3">
                <span className="text-base text-fg">{providerLabel(p)}</span>
                <Badge tone="success">On</Badge>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-sm text-muted">Sign in with Google using this email and it links automatically.</p>
        </>
      ) : methods.isError ? (
        <Alert tone="danger" action={<Button size="sm" variant="secondary" onClick={() => void methods.refetch()}>Try again</Button>}>
          {friendlyError(methods.error)}
        </Alert>
      ) : (
        <div key="loading" role="status" className="grid gap-2">
          <span className="sr-only">Loading sign-in methods…</span>
          <Skeleton className="h-12" />
        </div>
      )}
    </Card>
  );
}

function PasswordCard({ resetting, onSaved }: { resetting: boolean; onSaved: () => void }) {
  const toast = useToast();
  const formRef = useRef<HTMLFormElement>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'password' | 'code'>('password');
  const [error, setError] = useState<FormError | null>(null);
  const [busy, setBusy] = useState(false);

  // A field error sits on the field (aria-invalid / aria-describedby) and takes focus; each step puts focus on its first field.
  useEffect(() => {
    if (error?.field) formRef.current?.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus();
  }, [error]);
  const shownStep = useRef(step);
  useEffect(() => {
    if (shownStep.current === step) return; // not on first render, and not twice under StrictMode
    shownStep.current = step;
    formRef.current?.querySelector('input')?.focus();
  }, [step]);

  const fail = (err: unknown, field?: Field) => setError({ text: friendlyError(err), field });
  // The server checks the code first, then the password rules: a refused password belongs on the password field, on either step.
  const refusedPassword = (err: { code?: string }) => err.code === 'weak_password' || err.code === 'same_password';
  const clear = (field: Field) => setError((e) => (e?.field === field ? null : e));

  const saved = () => {
    haptic();
    setPassword('');
    setConfirm('');
    setCode('');
    setStep('password');
    toast('Password saved', { tone: 'success' });
    onSaved();
  };

  const run = async (action: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await action();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const savePassword = (e: FormEvent) => {
    e.preventDefault();
    const problem = checkPassword(password, confirm);
    if (problem) return fail({ code: problem }, problem === 'password_mismatch' ? 'confirm' : 'password');
    void run(async () => {
      const { error: err } = await supabase.auth.updateUser({ password });
      if (!err) return saved();
      // A sign-in older than a day needs a one-time code from the member's email before the password may change.
      if (err.code !== 'reauthentication_needed') return fail(err, refusedPassword(err) ? 'password' : undefined);
      const sent = await supabase.auth.reauthenticate();
      if (sent.error) return fail(sent.error);
      setStep('code');
    });
  };

  const confirmCode = (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return fail({ code: 'reauthentication_needed' }, 'code');
    void run(async () => {
      const { error: err } = await supabase.auth.updateUser({ password, nonce: code.trim() });
      if (!err) return saved();
      if (refusedPassword(err)) {
        setCode('');
        setStep('password');
        return fail(err, 'password');
      }
      fail(err, 'code');
    });
  };

  const text = (field: Field) => (error?.field === field ? error.text : undefined);

  return (
    <Card>
      <CardHeader title={resetting ? 'Set a new password' : 'Password'} subtitle="Optional. Lets you sign in without waiting for an email." />
      {step === 'password' ? (
        <form ref={formRef} className="grid gap-3" onSubmit={savePassword} noValidate>
          <TextField
            label="New password"
            type="password"
            autoComplete="new-password"
            hint="At least 12 characters, with letters and numbers."
            value={password}
            error={text('password')}
            onChange={(e) => {
              setPassword(e.target.value);
              clear('password');
            }}
          />
          <TextField
            label="Confirm password"
            type="password"
            autoComplete="new-password"
            value={confirm}
            error={text('confirm')}
            onChange={(e) => {
              setConfirm(e.target.value);
              clear('confirm');
            }}
          />
          {error && !error.field ? <Alert tone="danger">{error.text}</Alert> : null}
          <Button type="submit" isLoading={busy}>Save password</Button>
        </form>
      ) : (
        <form ref={formRef} className="grid gap-3" onSubmit={confirmCode} noValidate>
          <Alert tone="info">We sent a code to your email. Enter it to confirm.</Alert>
          <TextField
            label="Code from your email"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            error={text('code')}
            onChange={(e) => {
              setCode(e.target.value);
              clear('code');
            }}
          />
          {error && !error.field ? <Alert tone="danger">{error.text}</Alert> : null}
          <Button type="submit" isLoading={busy}>Confirm</Button>
          <Button variant="secondary" disabled={busy} onClick={() => { setError(null); setCode(''); setStep('password'); }}>Back</Button>
        </form>
      )}
    </Card>
  );
}

export function AccountPage() {
  const { session } = useSession();
  const { member, group } = useGroup();
  const { signOut, pending } = useSignOut();
  const [params, setParams] = useSearchParams();
  const resetting = params.get('reset') === '1';
  const name = member?.full_name ?? 'Group owner';

  return (
    <>
      <PageHeader title="Account" subtitle={group.name} />
      {resetting ? <div className="mb-4"><Alert tone="info">Choose a new password below.</Alert></div> : null}
      <div className="grid gap-4 md:grid-cols-[minmax(16rem,22rem)_1fr]">
        <div className="contents md:col-start-1 md:row-span-2 md:flex md:flex-col md:gap-4">
        <Card className="flex items-center gap-3 max-md:order-1">
          <span aria-hidden className="grid size-12 shrink-0 place-items-center rounded-full bg-accent-solid text-lg font-bold text-on-accent">
            {initials(name)}
          </span>
          <dl className="min-w-0">
            <dt className="sr-only">Name</dt>
            <dd className="truncate text-lg font-semibold text-fg">{name}</dd>
            <dt className="sr-only">Email address</dt>
            <dd className="break-all text-sm text-muted">{session?.user.email}</dd>
          </dl>
        </Card>

        <Card className="grid gap-3 max-md:order-4">
          <h2 className="text-lg font-semibold text-fg">Appearance</h2>
          <ThemeChoice />
          <Link to="/terms" className="-mx-2 mt-1 flex min-h-12 items-center justify-between gap-3 rounded-xl px-2 text-base font-medium text-fg transition duration-150 hover:bg-surface-2 active:scale-[.98]">
            Terms and privacy
            <ChevronRight aria-hidden className="size-5 text-muted" />
          </Link>
        </Card>
        <Button className="max-md:order-5 md:mt-auto" variant="secondary" fullWidth isLoading={pending} leftIcon={<LogOut className="size-5" />} onClick={() => void signOut()}>
          Sign out
        </Button>
        </div>

        <div className="max-md:order-2 md:col-start-2 md:row-start-1"><SignInMethodsCard /></div>
        <div className="max-md:order-3 md:col-start-2 md:row-start-2">
          <PasswordCard
            resetting={resetting}
            onSaved={() => setParams((p) => { const next = new URLSearchParams(p); next.delete('reset'); return next; }, { replace: true })}
          />
        </div>
      </div>
    </>
  );
}
