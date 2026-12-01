import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../lib/api';

type Step = { kind: 'phone' } | { kind: 'pin'; phone: string; registered: boolean };

const pretty = (p: string) => p.replace(/^\+91(\d{5})(\d{5})$/, '+91 $1 $2');

export function SignIn({ onSignedIn, notice }: { onSignedIn: (phone: string) => void; notice?: string }) {
  const [step, setStep] = useState<Step>({ kind: 'phone' });
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [error, setError] = useState(notice ?? '');
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function submitPhone(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      const r = await api.check(phone);
      setPin('');
      setPin2('');
      setStep({ kind: 'pin', phone: r.phone, registered: r.registered });
    });
  }

  function submitPin(e: FormEvent) {
    e.preventDefault();
    if (step.kind !== 'pin') return;
    if (!step.registered && pin !== pin2) {
      setError("The two PINs don't match.");
      return;
    }
    void run(async () => {
      const r = step.registered ? await api.login(step.phone, pin) : await api.register(step.phone, pin);
      onSignedIn(r.phone);
    });
  }

  const phoneDigits = phone.replace(/\D/g, '');
  const pinOk = /^\d{4,6}$/.test(pin) && (step.kind !== 'pin' || step.registered || pin2.length === pin.length);

  return (
    <div className="onboard">
      <div className="onboard-top">
        <button className="back-btn" disabled={step.kind === 'phone'} onClick={() => { setStep({ kind: 'phone' }); setError(''); }} aria-label="Change phone number">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" />
          </svg>
          Back
        </button>
      </div>

      {step.kind === 'phone' ? (
        <form className="onboard-body" onSubmit={submitPhone}>
          <h1 className="onboard-q">Sign in with your phone number</h1>
          <p className="lede">Your journal is saved on your Mac under this number, so your phone and laptop see the same trades.</p>
          <label className="field big">
            Mobile number
            <div className="phone-input">
              <span>+91</span>
              <input
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                autoFocus
                maxLength={14}
                placeholder="98765 43210"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </div>
          </label>
          {error && <p className="callout stop">{error}</p>}
          <div className="onboard-foot">
            <button className="btn primary block" disabled={busy || phoneDigits.length < 10}>
              {busy ? 'Checking…' : 'Continue'}
            </button>
          </div>
        </form>
      ) : (
        <form className="onboard-body" onSubmit={submitPin}>
          <h1 className="onboard-q">{step.registered ? 'Enter your PIN' : 'Create a PIN'}</h1>
          <p className="lede">
            {step.registered
              ? `Welcome back, ${pretty(step.phone)}.`
              : `New account for ${pretty(step.phone)}. Pick 4 to 6 digits; you'll use it to sign in on your phone and laptop.`}
          </p>
          <label className="field big">
            PIN
            <input
              type="password"
              inputMode="numeric"
              autoComplete={step.registered ? 'current-password' : 'new-password'}
              autoFocus
              maxLength={6}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
            />
          </label>
          {!step.registered && (
            <label className="field big">
              Same PIN again
              <input type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} value={pin2} onChange={(e) => setPin2(e.target.value.replace(/\D/g, ''))} />
            </label>
          )}
          {error && <p className="callout stop">{error}</p>}
          {step.registered && (
            <p className="tiny ink-3">
              Forgot it? On your Mac, run <code>npm run reset-pin -- {step.phone.slice(3)} 1234</code> in the journal folder, with your new PIN in place of 1234.
            </p>
          )}
          <div className="onboard-foot">
            <button className="btn primary block" disabled={busy || !pinOk}>
              {busy ? 'Signing in…' : step.registered ? 'Sign in' : 'Create account'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
