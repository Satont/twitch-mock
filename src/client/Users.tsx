import { useCallback, useEffect, useState } from 'react';
import { Button, Form, Notice, Segmented, request, useNotice, type Json } from './shared';

type Platform = 'twitch' | 'kick';

type Row = { key: string; name: string; login: string; meta: string; tag?: string };

const blank = { login: '', name: '', id: '', type: '' };

const DEFAULT_TAGS: Record<string, string> = { '12345': 'broadcaster', '67890': 'bot' };

export function Users() {
  const [platform, setPlatform] = useState<Platform>('twitch');
  const [twitchUsers, setTwitchUsers] = useState<Json[]>([]);
  const [kickUsers, setKickUsers] = useState<Json[]>([]);
  const [draft, setDraft] = useState(blank);
  const notice = useNotice();
  const { setNotice } = notice;

  const refresh = useCallback(async () => {
    const [twitch, kick] = await Promise.all([
      request('/admin/users'),
      request('/admin/kick/users'),
    ]);

    setTwitchUsers(twitch.data ?? []);
    setKickUsers(kick.data ?? []);
  }, []);

  useEffect(() => {
    // Initial loading fetches remote state; updates happen after the request resolves.
    // oxlint-disable-next-line react/set-state-in-effect
    refresh().catch((error) => setNotice({ text: error.message, error: true }));
  }, [refresh, setNotice]);

  const isTwitch = platform === 'twitch';

  const rows: Row[] = isTwitch
    ? twitchUsers.map((u) => ({
        key: String(u.id),
        name: u.display_name,
        login: u.login,
        meta: [`id ${u.id}`, u.broadcaster_type].filter(Boolean).join(' · '),
        tag: DEFAULT_TAGS[u.id],
      }))
    : kickUsers.map((u) => ({
        key: String(u.user_id),
        name: u.name,
        login: u.slug,
        meta: `id ${u.user_id}`,
        tag: u.user_id === 12345 ? 'broadcaster' : undefined,
      }));

  function switchPlatform(next: Platform) {
    setPlatform(next);
    setDraft(blank);
    setNotice(null);
  }

  async function add() {
    await notice.run(async () => {
      const login = draft.login.trim();
      const name = draft.name.trim();
      const id = draft.id.trim();

      if (id && !/^[1-9]\d*$/.test(id)) throw new Error('ID must be a positive integer');

      if (isTwitch) {
        await request('/admin/users', {
          login,
          ...(name && { display_name: name }),
          ...(id && { id }),
          ...(draft.type && { broadcaster_type: draft.type }),
        });
      } else {
        await request('/admin/kick/users', {
          slug: login,
          ...(name && { name }),
          ...(id && { user_id: Number(id) }),
        });
      }

      setDraft(blank);
      await refresh();
    }, `Added ${draft.login.trim()}`);
  }

  async function remove(row: Row) {
    await notice.run(async () => {
      if (isTwitch) await request('/admin/users/delete', { id: row.key });
      else await request('/admin/kick/users/delete', { user_id: Number(row.key) });
      await refresh();
    }, `Removed ${row.login}`);
  }

  return (
    <div className="stack users">
      <Segmented
        label="Platform"
        value={platform}
        onChange={switchPlatform}
        options={[
          { value: 'twitch', label: `Twitch · ${twitchUsers.length}` },
          { value: 'kick', label: `Kick · ${kickUsers.length}` },
        ]}
      />

      <Form className="add-user" onSubmit={add}>
        <div className={`add-user-fields ${isTwitch ? 'with-type' : ''}`}>
          <input
            className="input"
            aria-label={isTwitch ? 'Login' : 'Slug'}
            value={draft.login}
            onChange={(e) => setDraft({ ...draft, login: e.target.value })}
            placeholder={isTwitch ? 'login' : 'slug'}
            pattern={isTwitch ? '\\s*@?[A-Za-z0-9_]+\\s*' : '\\s*@?[A-Za-z0-9_\\-]+\\s*'}
            title={isTwitch ? 'Letters, numbers and underscores' : 'Letters, numbers, _ and -'}
            autoComplete="off"
            required
          />
          <input
            className="input"
            aria-label="Display name"
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            placeholder="Display name"
            autoComplete="off"
          />
          <input
            className="input"
            aria-label="ID"
            inputMode="numeric"
            value={draft.id}
            onChange={(e) => setDraft({ ...draft, id: e.target.value })}
            placeholder="ID (auto)"
            autoComplete="off"
          />
          {isTwitch && (
            <select
              className="input"
              aria-label="Broadcaster type"
              value={draft.type}
              onChange={(e) => setDraft({ ...draft, type: e.target.value })}
            >
              <option value="">Regular</option>
              <option value="affiliate">Affiliate</option>
              <option value="partner">Partner</option>
            </select>
          )}
          <Button type="submit" disabled={!draft.login.trim()}>
            Add
          </Button>
        </div>
        <p className="hint">
          Only {isTwitch ? 'login' : 'slug'} is required. Name defaults to it, ID is auto-assigned
        </p>
      </Form>

      <Notice value={notice.notice} />

      <ul className="item-list bordered">
        {rows.map((row) => (
          <li key={row.key}>
            <span className="chat-avatar" aria-hidden="true">
              {(row.name || row.login || '?').slice(0, 1).toUpperCase()}
            </span>
            <div className="item-main">
              <span>
                <strong>{row.name}</strong> <span className="version">@{row.login}</span>
                {row.tag && <span className="badge">{row.tag}</span>}
              </span>
              <small>{row.meta}</small>
            </div>
            {!row.tag && (
              <button
                type="button"
                className="text-button destructive"
                onClick={() => void remove(row)}
                aria-label={`Remove ${row.login}`}
              >
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
