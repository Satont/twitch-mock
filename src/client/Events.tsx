import { useEffect, useState } from 'react';
import { EventConsole } from './EventConsole';
import { Notice, request, type Json } from './shared';

export function Events() {
  const [catalog, setCatalog] = useState<Json[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    request('/admin/catalog/events')
      .then((data) => setCatalog(data.data ?? []))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="stack">
      {error && <Notice value={{ text: error, error: true }} />}
      <EventConsole
        catalog={catalog}
        loading={loading}
        sendLabel="Trigger event"
        onSend={async (entry, body) => {
          const result = await request(
            `/admin/trigger/${encodeURIComponent(entry.type)}?version=${encodeURIComponent(entry.version)}`,
            body,
          );

          return { text: 'Event sent to connected subscribers', result };
        }}
      />
    </div>
  );
}
