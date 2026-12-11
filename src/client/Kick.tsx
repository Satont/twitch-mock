import { useCallback, useEffect, useState } from 'react';
import { EventConsole } from './EventConsole';
import { Button, Form, Notice, Panel, request, useNotice, type Json } from './shared';

export function Kick() {
  const [catalog, setCatalog] = useState<Json[]>([]);
  const [loading, setLoading] = useState(true);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [publicKey, setPublicKey] = useState('');
  const [subscriptions, setSubscriptions] = useState<Json[]>([]);
  const [deliveries, setDeliveries] = useState<Json[]>([]);

  const configNotice = useNotice();
  const listNotice = useNotice();
  const { setNotice: setConfigNotice } = configNotice;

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
        setCatalog(eventsData.data ?? []);
        setWebhookUrl(configData.webhook_url ?? '');
        setEnabled(configData.enabled !== false);
        setPublicKey(configData.public_key ?? '');
        setSubscriptions(subsData.data ?? []);
        setDeliveries(deliveriesData.data ?? []);
      })
      .catch((error) => {
        if (active) setConfigNotice({ text: error.message, error: true });
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [setConfigNotice]);

  async function saveConfig() {
    await configNotice.run(async () => {
      const updated = await request('/admin/kick/config', { webhook_url: webhookUrl, enabled });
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

  async function sendEvent(entry: Json, body: Json) {
    const response = await request(
      `/admin/kick/trigger/${encodeURIComponent(entry.type)}?version=${encodeURIComponent(String(entry.version ?? 1))}`,
      body,
    );

    await refreshMeta().catch(() => undefined);
    const delivery = response.delivery ?? {};
    const summary = `Delivery: ${delivery.state ?? 'unknown'}${delivery.status ? ` · HTTP ${delivery.status}` : ''}`;

    if (delivery.state === 'failed')
      return {
        text: `Webhook delivery failed: ${delivery.error || 'unknown error'}`,
        error: true,
        result: response,
        summary,
      };

    if (delivery.state === 'skipped')
      return {
        text: `Event recorded (${delivery.error || 'webhook skipped'})`,
        result: response,
        summary,
      };

    return {
      text: `Webhook delivered (${delivery.status ?? 200} in ${delivery.duration_ms ?? 0}ms)`,
      result: response,
      summary,
    };
  }

  return (
    <div className="stack">
      <Panel title="Webhook">
        <Form className="inline-form" onSubmit={saveConfig}>
          <input
            type="url"
            className="input grow"
            aria-label="Webhook URL"
            value={webhookUrl}
            onChange={(e) => setWebhookUrl(e.target.value)}
            placeholder="http://localhost:3005/webhooks/kick"
          />
          <label className="inline-check">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            Enabled
          </label>
          <Button type="submit">Save</Button>
        </Form>
        <Notice value={configNotice.notice} />
        <details className="result-details subtle">
          <summary>Signing key</summary>
          <div className="form-stack">
            <p className="hint">
              Requests are signed with RSA-SHA256 (Kick-Event-* headers). Public key is served at
              GET /public/v1/public-key
            </p>
            {publicKey && <pre>{publicKey}</pre>}
            <div>
              <Button type="button" secondary onClick={() => void rotateKey()}>
                Rotate key
              </Button>
            </div>
          </div>
        </details>
      </Panel>

      <EventConsole
        catalog={catalog}
        loading={loading}
        sendLabel="Send webhook"
        onSend={sendEvent}
      />

      <div className="two-cols wide">
        <Panel
          title="Subscriptions"
          action={
            <span className="row compact">
              <span className="count">{subscriptions.length}</span>
              <button
                type="button"
                className="text-button"
                onClick={() => void listNotice.run(refreshMeta, 'Refreshed')}
              >
                Refresh
              </button>
            </span>
          }
        >
          {subscriptions.length === 0 ? (
            <p className="empty small">No subscriptions — events can still be sent</p>
          ) : (
            <ul className="item-list">
              {subscriptions.map((sub) => (
                <li key={sub.id}>
                  <div className="item-main">
                    <strong>{sub.event}</strong> <span className="version">v{sub.version}</span>
                    <small>
                      broadcaster {sub.broadcaster_user_id} · {sub.id}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="text-button destructive"
                    onClick={() =>
                      void listNotice.run(async () => {
                        await request('/admin/kick/subscriptions/delete', { id: sub.id });
                        await refreshMeta();
                      }, 'Subscription removed')
                    }
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
          <Notice value={listNotice.notice} />
        </Panel>
        <Panel
          title="Recent deliveries"
          action={
            deliveries.length > 0 && (
              <button
                type="button"
                className="text-button"
                onClick={() =>
                  void listNotice.run(async () => {
                    await request('/admin/kick/deliveries/clear', {});
                    setDeliveries([]);
                  }, 'Delivery log cleared')
                }
              >
                Clear
              </button>
            )
          }
        >
          {deliveries.length === 0 ? (
            <p className="empty small">No deliveries yet</p>
          ) : (
            <ul className="item-list">
              {deliveries.slice(0, 10).map((item) => (
                <li key={item.id}>
                  <details className="result-details grow">
                    <summary>
                      <span className={`state ${item.state}`}>{item.state}</span> {item.event_type}
                      {item.status ? ` · ${item.status}` : ''} · {item.duration_ms ?? 0}ms
                      {item.error ? ` — ${item.error}` : ''}
                    </summary>
                    <pre>{JSON.stringify(item, null, 2)}</pre>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
