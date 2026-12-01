import { useEffect, useRef, type ReactNode } from 'react';
import type { Trade } from '../lib/types';

const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

export function rupees(n: number, opts: { sign?: boolean } = {}): string {
  if (!Number.isFinite(n)) return '–';
  const r = Math.round(n);
  const s = `₹${inr.format(Math.abs(r))}`;
  if (r < 0) return `−${s}`;
  return opts.sign && r > 0 ? `+${s}` : s;
}

export function pct(n: number, digits = 0): string {
  if (!Number.isFinite(n)) return '–';
  return `${(n * 100).toFixed(digits)}%`;
}

export function fx(n: number | undefined, digits = 2): string {
  if (n === undefined || !Number.isFinite(n)) return '–';
  return n.toFixed(digits);
}

export const tone = (n: number) => (n > 0.5 ? 'go' : n < -0.5 ? 'stop' : '');

export function Money({ v, sign = true, className = '' }: { v: number; sign?: boolean; className?: string }) {
  return <span className={`${tone(v)} ${className}`}>{rupees(v, { sign })}</span>;
}

export function Section({ title, aside, children }: { title?: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="section">
      {(title || aside) && (
        <div className="section-head">
          {title && <h2>{title}</h2>}
          {aside && <span className="aside">{aside}</span>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Fact({ k, v, className }: { k: string; v: ReactNode; className?: string }) {
  return (
    <div className="fact">
      <span className={`v ${className ?? ''}`}>{v}</span>
      <span className="k">{k}</span>
    </div>
  );
}

export function NumField({
  label,
  value,
  onChange,
  step = 'any',
  hint,
  placeholder,
  big,
  autoFocus,
}: {
  label: string;
  value: number | '';
  onChange: (v: number | '') => void;
  step?: string;
  hint?: ReactNode;
  placeholder?: string;
  big?: boolean;
  autoFocus?: boolean;
}) {
  return (
    <label className={`field ${big ? 'big' : ''}`}>
      {label}
      <input
        type="number"
        inputMode="decimal"
        enterKeyHint="next"
        step={step}
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          // Enter moves to the next number field, so a plan can be typed without touching the screen.
          const all = [...document.querySelectorAll<HTMLInputElement>('main input[type=number], .sheet input[type=number]')];
          const next = all[all.indexOf(e.currentTarget) + 1];
          if (next) {
            e.preventDefault();
            next.focus();
          } else e.currentTarget.blur();
        }}
      />
      {hint && <span className="hint">{hint}</span>}
    </label>
  );
}

export function Seg<T extends string | number>({
  options,
  value,
  onChange,
  render,
  inline,
  label,
}: {
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  render?: (v: T) => ReactNode;
  inline?: boolean;
  label?: string;
}) {
  return (
    <div className={`seg ${inline ? 'inline' : ''}`} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={String(o)} type="button" role="radio" aria-checked={o === value} className={o === value ? 'on' : ''} onClick={() => onChange(o)}>
          {render ? render(o) : String(o)}
        </button>
      ))}
    </div>
  );
}

export function Chips<T extends string>({
  options,
  value,
  onChange,
  danger,
}: {
  options: readonly T[];
  value: T[];
  onChange: (v: T[]) => void;
  danger?: boolean;
}) {
  return (
    <div className="chips">
      {options.map((o) => {
        const on = value.includes(o);
        return (
          <button
            key={o}
            type="button"
            aria-pressed={on}
            className={`chip ${danger ? 'danger' : ''} ${on ? 'on' : ''}`}
            onClick={() => onChange(on ? value.filter((x) => x !== o) : [...value, o])}
          >
            {o[0].toUpperCase() + o.slice(1)}
          </button>
        );
      })}
    </div>
  );
}

export function Sheet({ title, sub, onClose, children, foot }: { title: string; sub?: ReactNode; onClose: () => void; children: ReactNode; foot?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [onClose]);
  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet" ref={ref} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
        <div className="grab" />
        <div className="sheet-head">
          <div>
            <h2>{title}</h2>
            {sub && <p>{sub}</p>}
          </div>
          <button className="close-x" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        {children}
        {foot && <div className="sheet-foot">{foot}</div>}
      </div>
    </div>
  );
}

export function Meter({ used, max, caption, right }: { used: number; max: number; caption: ReactNode; right?: ReactNode }) {
  const f = max > 0 ? Math.min(1, Math.max(0, used / max)) : 0;
  const t = f >= 0.999 ? 'stop' : f >= 0.5 ? 'wait' : '';
  return (
    <div className={`meter ${t}`}>
      <div className="track" role="progressbar" aria-valuenow={Math.round(used)} aria-valuemax={Math.round(max)}>
        <div className="fill" style={{ width: `${f * 100}%` }} />
      </div>
      <div className="caption">
        <span>{caption}</span>
        {right && <span>{right}</span>}
      </div>
    </div>
  );
}

export function Progress({ value, max }: { value: number; max: number }) {
  return <Meter used={value} max={max} caption={`${value} of ${max} trades`} />;
}

export function More({ title, summary, children, open }: { title: string; summary?: ReactNode; children: ReactNode; open?: boolean }) {
  return (
    <details className="more" open={open}>
      <summary>
        <span>{title}</span>
        {summary && <span className="sum">{summary}</span>}
      </summary>
      <div className="body">{children}</div>
    </details>
  );
}

/** Downscale an image file to a JPEG data URL so it fits comfortably in IndexedDB. */
export function readScreenshot(file: File, maxW = 1280): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, maxW / img.width);
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.75));
    };
    img.onerror = reject;
    img.src = url;
  });
}

/** "24000 CE" for options, "INFY long" for stocks. */
export const tradeName = (t: Trade) => (t.segment === 'equity' ? `${t.symbol ?? ''} ${t.side === 'short' ? 'short' : 'long'}` : `${t.strike || ''} ${t.direction}`);

/** "2 lots" for options, "120 shares, intraday" for stocks. */
export const sizeText = (t: Trade) =>
  t.segment === 'equity' ? `${t.qty} share${t.qty === 1 ? '' : 's'}, ${t.product ?? 'intraday'}` : `${t.lots} lot${t.lots > 1 ? 's' : ''}`;

/** How long a trade was held, in minutes for intraday and days for swing. */
export function heldText(minutes: number): string {
  if (minutes < 600) return `${minutes} min`;
  const days = Math.max(1, Math.round(minutes / 1440));
  return `${days} day${days > 1 ? 's' : ''}`;
}
