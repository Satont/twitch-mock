import { useMemo, useState } from 'react';
import { Button, JsonEditor, Notice, parseJsonObject, type Json } from './shared';

export type SendOutcome = {
  text: string;
  error?: boolean;
  result?: Json;
  summary?: string;
};

const keyOf = (item: Json) => `${item.type}:${item.version}`;
const pretty = (value: unknown) => JSON.stringify(value ?? {}, null, 2);

function trimPeriod(description: string) {
  const text = description.trim();

  return /^[^.?!]*\.$/.test(text) ? text.slice(0, -1) : text;
}

/**
 * Event catalog with a JSON body editor. Shared by Twitch EventSub and Kick webhooks.
 */
export function EventConsole({
  catalog,
  loading,
  sendLabel,
  onSend,
}: {
  catalog: Json[];
  loading: boolean;
  sendLabel: string;
  onSend: (entry: Json, body: Json) => Promise<SendOutcome>;
}) {
  const [selected, setSelected] = useState('');
  const [search, setSearch] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [outcome, setOutcome] = useState<SendOutcome | null>(null);
  const [sending, setSending] = useState(false);

  const entry = catalog.find((item) => keyOf(item) === selected) ?? catalog[0];
  const original = entry ? pretty(entry.payload) : '{}';
  const payload = entry ? (drafts[keyOf(entry)] ?? original) : '{}';

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();

    return query
      ? catalog.filter((item) =>
          `${item.type} ${item.name} ${item.description}`.toLowerCase().includes(query),
        )
      : catalog;
  }, [catalog, search]);

  function setPayload(value: string) {
    if (entry) setDrafts((current) => ({ ...current, [keyOf(entry)]: value }));
  }

  function select(item: Json) {
    setSelected(keyOf(item));
    setOutcome(null);
  }

  async function send() {
    if (!entry || sending) return;
    const check = parseJsonObject(payload);

    if (!check.ok) {
      setOutcome({ text: check.error, error: true });

      return;
    }

    setSending(true);
    setOutcome(null);

    try {
      setOutcome(await onSend(entry, check.value));
    } catch (error) {
      setOutcome({ text: error instanceof Error ? error.message : String(error), error: true });
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="console">
      <div className="catalog">
        <input
          type="search"
          className="input"
          aria-label="Search events"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={`Search ${catalog.length} events`}
        />
        <fieldset className="event-list">
          <legend className="sr-only">Event types</legend>
          {loading ? (
            <p className="empty small">Loading events…</p>
          ) : filtered.length === 0 ? (
            <p className="empty small">No events match your search</p>
          ) : (
            filtered.map((item) => {
              const key = keyOf(item);
              const active = entry && keyOf(entry) === key;

              return (
                <label
                  className={`event-option ${active ? 'selected' : ''}`}
                  key={key}
                  title={`${item.type} · v${item.version}`}
                >
                  <input
                    type="radio"
                    name="event-type"
                    aria-label={`${item.name || item.type}, version ${item.version}`}
                    value={key}
                    checked={!!active}
                    onChange={() => select(item)}
                  />
                  <span className="event-title">{item.type}</span>
                  {drafts[key] !== undefined && drafts[key] !== pretty(item.payload) && (
                    <span className="dot" title="Edited" />
                  )}
                  <span className="version">v{item.version}</span>
                </label>
              );
            })
          )}
        </fieldset>
      </div>

      <div className="editor-pane">
        {entry ? (
          <>
            <div className="editor-heading">
              <h2>{entry.name || entry.type}</h2>
              <p>
                <code>{entry.type}</code> · v{entry.version}
                {entry.description ? ` — ${trimPeriod(entry.description)}` : ''}
              </p>
            </div>
            <JsonEditor
              value={payload}
              onChange={setPayload}
              original={original}
              onSubmit={() => void send()}
              label="Payload"
            />
            <div className="row">
              <Button type="button" disabled={sending} onClick={() => void send()}>
                {sending ? 'Sending…' : sendLabel}
              </Button>
            </div>
            <Notice value={outcome} />
            {outcome?.result && (
              <details className="result-details">
                <summary>{outcome.summary ?? 'Response'}</summary>
                <pre>{pretty(outcome.result)}</pre>
              </details>
            )}
          </>
        ) : (
          !loading && <p className="empty">No events available</p>
        )}
      </div>
    </div>
  );
}
