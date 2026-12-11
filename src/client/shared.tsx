import { useMemo, useState, type ReactNode, type FormEvent, type KeyboardEvent } from 'react';

export type Json = Record<string, any>;

export async function request<T = Json>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(
    path,
    body === undefined
      ? undefined
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);

  return data as T;
}

export function useNotice() {
  const [notice, setNotice] = useState<{
    text: string;
    error?: boolean;
  } | null>(null);

  async function run(fn: () => Promise<unknown>, success: string) {
    setNotice(null);

    try {
      await fn();
      setNotice({ text: success });

      return true;
    } catch (error) {
      setNotice({
        text: error instanceof Error ? error.message : String(error),
        error: true,
      });

      return false;
    }
  }

  return { notice, setNotice, run };
}

export function Notice({ value }: { value: { text: string; error?: boolean } | null }) {
  return value ? (
    <p
      role={value.error ? 'alert' : 'status'}
      className={value.error ? 'notice error' : 'notice success'}
    >
      {value.text}
    </p>
  ) : null;
}

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function Panel({
  title,
  description,
  children,
  action,
  className = '',
}: {
  title: string;
  description?: string;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      <div className="panel-heading">
        <div>
          <h2>{title}</h2>
          {description && <p>{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Button({
  children,
  secondary,
  danger,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  secondary?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      {...props}
      className={`button ${secondary ? 'secondary' : ''} ${danger ? 'danger' : ''} ${props.className ?? ''}`}
    >
      {children}
    </button>
  );
}

export function Form({
  children,
  onSubmit,
  className = '',
}: {
  children: ReactNode;
  onSubmit: () => unknown | Promise<unknown>;
  className?: string;
}) {
  return (
    <form
      className={className}
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void onSubmit();
      }}
    >
      {children}
    </form>
  );
}

export type JsonCheck = { ok: true; value: Json } | { ok: false; error: string };

export function parseJsonObject(text: string): JsonCheck {
  try {
    const value = JSON.parse(text);

    if (!value || typeof value !== 'object' || Array.isArray(value))
      return { ok: false, error: 'Body must be a JSON object' };

    return { ok: true, value };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    return { ok: false, error: message.replace(/^JSON(\.parse)?:?\s*(Parse error:\s*)?/i, '') };
  }
}

export function JsonEditor({
  value,
  onChange,
  original,
  onSubmit,
  label = 'JSON body',
}: {
  value: string;
  onChange: (value: string) => void;
  original?: string;
  onSubmit?: () => void;
  label?: string;
}) {
  const check = useMemo(() => parseJsonObject(value), [value]);
  const lineCount = value.split('\n').length;
  const modified = original !== undefined && value !== original;

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      onSubmit?.();

      return;
    }

    if (event.key === 'Escape') {
      event.currentTarget.blur();

      return;
    }

    if (event.key === 'Tab' && !event.shiftKey) {
      event.preventDefault();
      const target = event.currentTarget;
      const { selectionStart, selectionEnd } = target;
      onChange(`${value.slice(0, selectionStart)}  ${value.slice(selectionEnd)}`);
      requestAnimationFrame(() => target.setSelectionRange(selectionStart + 2, selectionStart + 2));
    }
  }

  return (
    <div className={`json-editor ${check.ok ? '' : 'invalid'}`}>
      <div className="json-toolbar">
        <span className="json-label">
          {label}
          {modified && <span className="json-modified">edited</span>}
        </span>
        <span className="row compact">
          <button
            type="button"
            className="text-button"
            disabled={!check.ok}
            onClick={() => check.ok && onChange(JSON.stringify(check.value, null, 2))}
          >
            Format
          </button>
          {original !== undefined && (
            <button
              type="button"
              className="text-button"
              disabled={!modified}
              onClick={() => onChange(original)}
            >
              Reset
            </button>
          )}
        </span>
      </div>
      <textarea
        aria-label={label}
        aria-invalid={!check.ok}
        className="code-editor"
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        rows={Math.min(Math.max(lineCount + 1, 8), 26)}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <div className="json-status" role={check.ok ? undefined : 'alert'}>
        {check.ok ? (
          <span className="ok">Valid JSON · {lineCount} lines</span>
        ) : (
          <span className="bad">{check.error}</span>
        )}
        {onSubmit && <span className="kbd-hint">Ctrl + Enter to send</span>}
      </div>
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div className="segmented" role="tablist" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="tab"
          aria-selected={value === option.value}
          className={value === option.value ? 'active' : ''}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

const paths: Record<string, ReactNode> = {
  dashboard: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </>
  ),
  events: (
    <>
      <path d="M3 12h4l3-7 4 14 3-7h4" />
    </>
  ),
  rewards: (
    <>
      <rect x="3" y="8" width="18" height="13" rx="2" />
      <path d="M12 8v13M3 12h18M12 8H8a2.5 2.5 0 1 1 2.3-3.5L12 8Zm0 0h4a2.5 2.5 0 1 0-2.3-3.5L12 8Z" />
    </>
  ),
  chat: (
    <>
      <path d="M20 11.5a8 8 0 0 1-8 8 8.5 8.5 0 0 1-3.4-.7L4 20l1.2-4.4A8 8 0 1 1 20 11.5Z" />
      <path d="M8 11h8M8 14h5" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="m19.4 15 .1.1 1 1.6-1.8 1.8-1.6-1a8 8 0 0 1-1.5.6l-.4 1.9h-2.5l-.4-1.9a8 8 0 0 1-1.5-.6l-1.6 1-1.8-1.8 1-1.6a8 8 0 0 1-.6-1.5L4 13.2v-2.5l1.9-.4a8 8 0 0 1 .6-1.5l-1-1.6 1.8-1.8 1.6 1a8 8 0 0 1 1.5-.6L10.8 4h2.5l.4 1.9a8 8 0 0 1 1.5.6l1.6-1 1.8 1.8-1 1.6a8 8 0 0 1 .6 1.5l1.9.4v2.5l-1.9.4a8 8 0 0 1-.6 1.4Z" />
    </>
  ),
  arrow: (
    <>
      <path d="M5 12h14M14 7l5 5-5 5" />
    </>
  ),
  webhook: (
    <>
      <path d="M18 16.98h-5.99c-1.1 0-1.95.94-2.48 1.9A4 4 0 0 1 2 17c.01-.7.2-1.4.57-2" />
      <path d="m6 17 3.13-5.78c.53-.97.1-2.18-.5-3.1a4 4 0 1 1 6.89-4.06" />
      <path d="m12 6 3.13 5.73C15.66 12.7 16.9 13 18 13a4 4 0 0 1 0 8" />
    </>
  ),
  users: (
    <>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </>
  ),
};

export function Icon({ name, size = 16 }: { name: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}
