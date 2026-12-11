import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Field, Form, Icon, Notice, Panel, request, useNotice, type Json } from './shared';

const quickEvents = [
  'chat.message.sent',
  'channel.followed',
  'channel.subscription.new',
  'livestream.status.updated',
  'kicks.gifted',
  'moderation.banned',
];

function displayDescription(description: string) {
  const text = description.trim();

  return /^[^.?!]*\.$/.test(text) ? text.slice(0, -1) : description;
}

export function Kick() {
  const [catalog, setCatalog] = useState<Json[]>([]);
  const [selected, setSelected] = useState('');
  const [search, setSearch] = useState('');
  const [payload, setPayload] = useState('{}');
  const [loading, setLoading] = useState(true);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [publicKey, setPublicKey] = useState('');
  const [subscriptions, setSubscriptions] = useState<Json[]>([]);
  const [deliveries, setDeliveries] = useState<Json[]>([]);
  const [result, setResult] = useState<Json | null>(null);

  const configNotice = useNotice();
  const triggerNotice = useNotice();
  const { setNotice: setTriggerNotice } = triggerNotice;

  const refreshMeta = useCallback(async () => {
    const [subs, logs] = await Promise.all([
      request('/admin/kick/subscriptions'),
      request('/admin/kick/deliveries'),
    ]);

    setSubscriptions(subs.data ?? []);
    setDeliveries(logs.data ?? []);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      request('/admin/kick/catalog/events'),
      request('/admin/kick/config'),
      request('/admin/kick/subscriptions'),
      request('/admin/kick/deliveries'),
    ])
      .then(([eventsData, configData, subsData, deliveriesData]) => {
        if (!active) return;
        const list = eventsData.data ?? [];
        setCatalog(list);

        if (list.length) {
          setSelected(`${list[0].type}:${list[0].version}`);
          setPayload(JSON.stringify(list[0].payload, null, 2));
        }

        setWebhookUrl(configData.webhook_url ?? '');
        setEnabled(configData.enabled !== false);
        setPublicKey(configData.public_key ?? '');
        setSubscriptions(subsData.data ?? []);
        setDeliveries(deliveriesData.data ?? []);
      })
      .catch((error) => {
        if (active) setTriggerNotice({ text: error.message, error: true });
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [setTriggerNotice]);

  const filtered = useMemo(
    () =>
      catalog.filter((item) =>
        `${item.type} ${item.name} ${item.description}`
          .toLowerCase()
          .includes(search.toLowerCase()),
      ),
    [catalog, search],
  );

  const entry = catalog.find((item) => `${item.type}:${item.version}` === selected);

  function select(item: Json) {
    setSelected(`${item.type}:${item.version}`);
    setPayload(JSON.stringify(item.payload, null, 2));
    setResult(null);
  }

  async function saveConfig() {
    await configNotice.run(async () => {
      const updated = await request('/admin/kick/config', {
        webhook_url: webhookUrl,
        enabled,
      });

      setWebhookUrl(updated.webhook_url ?? '');
      setEnabled(updated.enabled !== false);
      setPublicKey(updated.public_key ?? '');
    }, 'Webhook settings saved');
  }

  async function rotateKey() {
    await configNotice.run(async () => {
      const updated = await request('/admin/kick/public-key/rotate', {});
      setPublicKey(updated.public_key ?? '');
    }, 'Signing key rotated');
  }

  async function deleteSubscription(id: string) {
    await configNotice.run(async () => {
      await request('/admin/kick/subscriptions/delete', { id });
      await refreshMeta();
    }, 'Subscription removed');
  }

  async function clearDeliveries() {
    await configNotice.run(async () => {
      await request('/admin/kick/deliveries/clear', {});
      setDeliveries([]);
    }, 'Delivery log cleared');
  }

  async function sendEvent(type: string, version: number, body: Json) {
    const response = await request(
      `/admin/kick/trigger/${encodeURIComponent(type)}?version=${encodeURIComponent(String(version))}`,
      body,
    );

    setResult(response);
    await refreshMeta();

    const delivery = response.delivery;

    if (delivery?.state === 'failed') {
      setTriggerNotice({
        text: `Webhook delivery failed: ${delivery.error || 'unknown error'}`,
        error: true,
      });
    } else if (delivery?.state === 'skipped') {
      setTriggerNotice({
        text: `Event recorded (${delivery.error || 'webhook skipped'})`,
      });
    } else {
      setTriggerNotice({
        text: `Webhook delivered (${delivery?.status ?? 200} in ${delivery?.duration_ms ?? 0}ms)`,
      });
    }
  }

  async function trigger() {
    try {
      const body = JSON.parse(payload);

      if (!body || typeof body !== 'object' || Array.isArray(body))
        throw new Error('The event payload must be a JSON object');

      await sendEvent(entry?.type ?? '', Number(entry?.version ?? 1), body);
    } catch (error) {
      setTriggerNotice({
        text: error instanceof Error ? error.message : String(error),
        error: true,
      });
    }
  }

  return (
    <div className="stack">
      <div className="content-grid">
        <Panel
          title="Webhook destination"
          description="Signed POST requests are sent here with RSA-SHA256 Kick-Event-* headers"
        >
          <Form className="form-stack" onSubmit={saveConfig}>
            <Field
              label="Webhook URL"
              hint="Endpoint that receives Kick webhook POST requests (also configurable via KICK_WEBHOOK_URL)"
            >
              <input
                type="url"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="http://localhost:3005/webhooks/kick"
              />
            </Field>
            <label className="check">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
              />
              <span>Enable webhook delivery</span>
            </label>
            <div className="row">
              <Button type="submit">Save webhook</Button>
              <Button type="button" secondary onClick={() => void rotateKey()}>
                Rotate signing key
              </Button>
            </div>
            {publicKey && (
              <details className="result-details">
                <summary>View public key (GET /public/v1/public-key)</summary>
                <pre>{publicKey}</pre>
              </details>
            )}
            <Notice value={configNotice.notice} />
          </Form>
        </Panel>
        <Panel
          title="Active subscriptions"
          description="Registered via POST /public/v1/events/subscriptions"
          action={
            <div className="row">
              <span className="count">{subscriptions.length}</span>
              <Button secondary type="button" onClick={() => void refreshMeta()}>
                Refresh
              </Button>
            </div>
          }
        >
          {subscriptions.length === 0 ? (
            <p className="empty small">
              No active Kick subscriptions yet. Events can still be triggered to test your webhook
              handler.
            </p>
          ) : (
            <div className="form-stack">
              {subscriptions.map((sub) => (
                <div key={sub.id} className="row" style={{ justifyContent: 'space-between' }}>
                  <div>
                    <strong>{sub.event}</strong> <span className="version">v{sub.version}</span>
                    <div className="hint">
                      broadcaster {sub.broadcaster_user_id} · {sub.id}
                    </div>
                  </div>
                  <Button
                    secondary
                    danger
                    type="button"
                    onClick={() => void deleteSubscription(sub.id)}
                  >
                    Delete
                  </Button>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      <div className="events-layout">
        <Panel
          title="Kick event catalog"
          description="Select a Kick EventSub webhook event to simulate"
          action={<span className="count">{catalog.length} events</span>}
        >
          <Field label="Search events">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name or type"
            />
          </Field>
          <fieldset className="event-list">
            <legend className="sr-only">Kick event types</legend>
            {loading ? (
              <p className="empty small">Loading events…</p>
            ) : filtered.length === 0 ? (
              <p className="empty small">No events match your search</p>
            ) : (
              filtered.map((item) => (
                <label
                  className={`event-option ${`${item.type}:${item.version}` === selected ? 'selected' : ''}`}
                  key={`${item.type}:${item.version}`}
                  title={`${item.name || item.type} · ${item.type} · version ${item.version}`}
                >
                  <input
                    type="radio"
                    aria-label={`${item.name || item.type}, ${item.type}, version ${item.version}`}
                    name="kick-event-type"
                    value={`${item.type}:${item.version}`}
                    checked={`${item.type}:${item.version}` === selected}
                    onChange={() => select(item)}
                  />
                  <span className="event-name">
                    <span className="event-title">{item.name || item.type}</span>
                    <small>{item.type}</small>
                  </span>
                  <span className="version">v{item.version}</span>
                </label>
              ))
            )}
          </fieldset>
        </Panel>
        <div className="stack">
          <Panel
            title="Quick triggers"
            description="Send common Kick events with their default payload"
          >
            <div className="quick-list">
              {quickEvents.map((name) => (
                <button
                  key={name}
                  onClick={() => {
                    const item = catalog.find((e) => e.type === name);

                    if (item) {
                      select(item);
                      void sendEvent(item.type, Number(item.version ?? 1), item.payload);
                    }
                  }}
                  disabled={!catalog.some((e) => e.type === name)}
                >
                  {name}
                  <Icon name="arrow" />
                </button>
              ))}
            </div>
          </Panel>
          <Panel
            title={entry?.name || 'Event payload'}
            description={
              entry
                ? `${entry.type} · version ${entry.version}`
                : 'Choose an event from the catalog'
            }
          >
            {entry && (
              <div className="form-stack">
                <p className="hint">{displayDescription(entry.description || '')}</p>
                <Field label="JSON payload" hint="Edit the payload before sending the webhook">
                  <textarea
                    className="code-editor"
                    spellCheck={false}
                    rows={16}
                    value={payload}
                    onChange={(e) => setPayload(e.target.value)}
                  />
                </Field>
                <div className="row">
                  <Button onClick={() => void trigger()}>Send webhook</Button>
                  <Button
                    secondary
                    onClick={() => setPayload(JSON.stringify(entry.payload, null, 2))}
                  >
                    Reset payload
                  </Button>
                </div>
                {result && (
                  <details className="result-details" open>
                    <summary>
                      Delivery result ({result.delivery?.state ?? 'unknown'}
                      {result.delivery?.status ? ` · HTTP ${result.delivery.status}` : ''})
                    </summary>
                    <pre>{JSON.stringify(result, null, 2)}</pre>
                  </details>
                )}
              </div>
            )}
            <Notice value={triggerNotice.notice} />
          </Panel>
          <Panel
            title="Recent deliveries"
            description="Latest webhook delivery attempts and responses"
            action={
              deliveries.length > 0 && (
                <Button secondary type="button" onClick={() => void clearDeliveries()}>
                  Clear log
                </Button>
              )
            }
          >
            {deliveries.length === 0 ? (
              <p className="empty small">No webhook deliveries yet</p>
            ) : (
              <div className="form-stack">
                {deliveries.slice(0, 10).map((item) => (
                  <details key={item.id} className="result-details">
                    <summary>
                      {item.event_type} · {item.state}
                      {item.status ? ` (${item.status})` : ''} · {item.duration_ms ?? 0}ms
                      {item.error ? ` — ${item.error}` : ''}
                    </summary>
                    <pre>{JSON.stringify(item, null, 2)}</pre>
                  </details>
                ))}
              </div>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
