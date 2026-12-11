import { useCallback, useEffect, useState } from 'react';
import { Button, Field, Form, Notice, Panel, request, useNotice, type Json } from './shared';

const PROTECTED_TWITCH_IDS = new Set(['12345', '67890']);

export function Users() {
  const [twitchUsers, setTwitchUsers] = useState<Json[]>([]);
  const [kickUsers, setKickUsers] = useState<Json[]>([]);

  const [twitchLogin, setTwitchLogin] = useState('');
  const [twitchDisplayName, setTwitchDisplayName] = useState('');
  const [twitchId, setTwitchId] = useState('');
  const [twitchBroadcasterType, setTwitchBroadcasterType] = useState('');

  const [kickSlug, setKickSlug] = useState('');
  const [kickName, setKickName] = useState('');
  const [kickUserId, setKickUserId] = useState('');

  const twitchNotice = useNotice();
  const kickNotice = useNotice();
  const { setNotice: setTwitchNotice } = twitchNotice;

  const refresh = useCallback(async () => {
    const [twitchData, kickData] = await Promise.all([
      request('/admin/users'),
      request('/admin/kick/users'),
    ]);

    setTwitchUsers(twitchData.data ?? []);
    setKickUsers(kickData.data ?? []);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([request('/admin/users'), request('/admin/kick/users')])
      .then(([twitchData, kickData]) => {
        if (!active) return;
        setTwitchUsers(twitchData.data ?? []);
        setKickUsers(kickData.data ?? []);
      })
      .catch((error) => {
        if (active) setTwitchNotice({ text: error.message, error: true });
      });

    return () => {
      active = false;
    };
  }, [setTwitchNotice]);

  async function addTwitchUser() {
    await twitchNotice.run(async () => {
      const payload: Json = {
        login: twitchLogin,
      };

      if (twitchDisplayName.trim()) payload.display_name = twitchDisplayName.trim();

      if (twitchId.trim()) payload.id = twitchId.trim();

      if (twitchBroadcasterType) payload.broadcaster_type = twitchBroadcasterType;

      await request('/admin/users', payload);
      setTwitchLogin('');
      setTwitchDisplayName('');
      setTwitchId('');
      setTwitchBroadcasterType('');
      await refresh();
    }, 'Twitch user created');
  }

  async function removeTwitchUser(id: string) {
    await twitchNotice.run(async () => {
      await request('/admin/users/delete', { id });
      await refresh();
    }, 'Twitch user removed');
  }

  async function addKickUser() {
    await kickNotice.run(async () => {
      const payload: Json = {
        slug: kickSlug,
      };

      if (kickName.trim()) payload.name = kickName.trim();

      if (kickUserId.trim()) {
        const parsedId = Number(kickUserId.trim());

        if (!Number.isInteger(parsedId) || parsedId <= 0) {
          throw new Error('User ID must be a positive integer');
        }

        payload.user_id = parsedId;
      }

      await request('/admin/kick/users', payload);
      setKickSlug('');
      setKickName('');
      setKickUserId('');
      await refresh();
    }, 'Kick user created');
  }

  async function removeKickUser(userId: number) {
    await kickNotice.run(async () => {
      await request('/admin/kick/users/delete', { user_id: userId });
      await refresh();
    }, 'Kick user removed');
  }

  return (
    <div className="stack">
      <Panel
        title="Twitch users"
        description="Resolved by GET /helix/users — unknown logins or IDs return 200 with an empty data array"
        action={<span className="count">{twitchUsers.length}</span>}
      >
        <div className="content-grid">
          <Form className="form-stack" onSubmit={addTwitchUser}>
            <Field label="Login" hint="Lowercase username (letters, numbers, underscores)">
              <input
                type="text"
                value={twitchLogin}
                onChange={(e) => setTwitchLogin(e.target.value)}
                placeholder="custom_user"
                required
              />
            </Field>
            <Field label="Display name" hint="Optional; defaults to login">
              <input
                type="text"
                value={twitchDisplayName}
                onChange={(e) => setTwitchDisplayName(e.target.value)}
                placeholder="Custom_User"
              />
            </Field>
            <Field label="User ID" hint="Optional positive integer; auto-assigned if blank">
              <input
                type="text"
                inputMode="numeric"
                value={twitchId}
                onChange={(e) => setTwitchId(e.target.value)}
                placeholder="Auto"
              />
            </Field>
            <Field label="Broadcaster type">
              <select
                value={twitchBroadcasterType}
                onChange={(e) => setTwitchBroadcasterType(e.target.value)}
              >
                <option value="">None</option>
                <option value="affiliate">Affiliate</option>
                <option value="partner">Partner</option>
              </select>
            </Field>
            <div className="row">
              <Button type="submit">Add Twitch user</Button>
            </div>
            <Notice value={twitchNotice.notice} />
          </Form>
          <div className="form-stack">
            {twitchUsers.map((item) => (
              <div key={item.id} className="row" style={{ justifyContent: 'space-between' }}>
                <div>
                  <strong>{item.display_name}</strong>{' '}
                  <span className="version">@{item.login}</span>
                  <div className="hint">
                    id {item.id}
                    {item.broadcaster_type ? ` · ${item.broadcaster_type}` : ''}
                    {item.id === '12345'
                      ? ' · default broadcaster'
                      : item.id === '67890'
                        ? ' · default bot'
                        : ''}
                  </div>
                </div>
                {!PROTECTED_TWITCH_IDS.has(item.id) && (
                  <Button
                    secondary
                    danger
                    type="button"
                    onClick={() => void removeTwitchUser(item.id)}
                  >
                    Delete
                  </Button>
                )}
              </div>
            ))}
          </div>
        </div>
      </Panel>

      <Panel
        title="Kick users & channels"
        description="Resolved by GET /public/v1/users and GET /public/v1/channels — unknown slugs or IDs return 404"
        action={<span className="count">{kickUsers.length}</span>}
      >
        <div className="content-grid">
          <Form className="form-stack" onSubmit={addKickUser}>
            <Field label="Slug" hint="Channel slug / username (letters, numbers, _, -)">
              <input
                type="text"
                value={kickSlug}
                onChange={(e) => setKickSlug(e.target.value)}
                placeholder="customstreamer"
                required
              />
            </Field>
            <Field label="Display name" hint="Optional; defaults to slug">
              <input
                type="text"
                value={kickName}
                onChange={(e) => setKickName(e.target.value)}
                placeholder="CustomStreamer"
              />
            </Field>
            <Field label="User ID" hint="Optional positive integer; auto-assigned if blank">
              <input
                type="number"
                min={1}
                step={1}
                value={kickUserId}
                onChange={(e) => setKickUserId(e.target.value)}
                placeholder="Auto"
              />
            </Field>
            <div className="row">
              <Button type="submit">Add Kick user</Button>
            </div>
            <Notice value={kickNotice.notice} />
          </Form>
          <div className="form-stack">
            {kickUsers.map((item) => (
              <div key={item.user_id} className="row" style={{ justifyContent: 'space-between' }}>
                <div>
                  <strong>{item.name}</strong> <span className="version">@{item.slug}</span>
                  <div className="hint">
                    id {item.user_id}
                    {item.user_id === 12345 ? ' · default broadcaster' : ''}
                  </div>
                </div>
                {item.user_id !== 12345 && (
                  <Button
                    secondary
                    danger
                    type="button"
                    onClick={() => void removeKickUser(item.user_id)}
                  >
                    Delete
                  </Button>
                )}
              </div>
            ))}
          </div>
        </div>
      </Panel>
    </div>
  );
}
