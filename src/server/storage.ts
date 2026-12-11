import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type Document = Record<string, any>;

export interface TwitchUser {
  id: string;
  login: string;
  display_name: string;
  description: string;
  profile_image_url: string;
  offline_image_url: string;
  broadcaster_type: string;
  created_at: string;
}

export const DEFAULT_TWITCH_USERS: readonly TwitchUser[] = [
  {
    id: '12345',
    login: 'mockstreamer',
    display_name: 'MockStreamer',
    description: 'Mock streamer',
    profile_image_url: '',
    offline_image_url: '',
    broadcaster_type: 'partner',
    created_at: '2020-01-01T00:00:00Z',
  },
  {
    id: '67890',
    login: 'mockbot',
    display_name: 'MockBot',
    description: 'Mock bot',
    profile_image_url: '',
    offline_image_url: '',
    broadcaster_type: '',
    created_at: '2020-01-01T00:00:00Z',
  },
  {
    id: '99999',
    login: 'viewer',
    display_name: 'Viewer',
    description: '',
    profile_image_url: '',
    offline_image_url: '',
    broadcaster_type: '',
    created_at: '2021-06-01T00:00:00Z',
  },
];

export interface KickUser {
  user_id: number;
  slug: string;
  name: string;
  email: string;
  profile_picture: string;
}

export const DEFAULT_KICK_USERS: readonly KickUser[] = [
  {
    user_id: 12345,
    slug: 'mockstreamer',
    name: 'MockStreamer',
    email: 'mockstreamer@example.com',
    profile_picture: 'https://example.com/mockstreamer.jpg',
  },
  {
    user_id: 67890,
    slug: 'mockbot',
    name: 'MockBot',
    email: 'mockbot@example.com',
    profile_picture: 'https://example.com/mockbot.jpg',
  },
  {
    user_id: 99999,
    slug: 'viewer',
    name: 'Viewer',
    email: 'viewer@example.com',
    profile_picture: 'https://example.com/viewer.jpg',
  },
];

export interface KickSnapshot {
  webhookUrl: string;
  enabled: boolean;
  users: KickUser[];
  subscriptions: Document[];
  deliveries: Document[];
  keyPair: {
    publicKey: string;
    privateKey: string;
  };
}

export interface Snapshot {
  stream: Document;
  follows: { total: number; followed_user_ids: string[] };
  moderators: { moderator_ids: string[] };
  followedAt: Record<string, string>;
  account: { broadcaster_type: string };
  auth: {
    rejectRefresh: boolean;
    invalidAccessToken: boolean;
    missingScopes: string[];
  };
  documents: Record<string, Document[]>;
  users: TwitchUser[];
  feed: Document[];
  subscriptions: Document[];
  conduits: Document[];
  shield: boolean;
  description: string;
  kick: KickSnapshot;
}

export function initialSnapshot(): Snapshot {
  return {
    stream: {
      online: false,
      title: 'Mock Stream',
      game_id: '',
      game_name: '',
      viewer_count: 0,
    },
    follows: { total: 0, followed_user_ids: ['67890'] },
    moderators: { moderator_ids: ['67890'] },
    followedAt: { '67890': new Date().toISOString() },
    account: { broadcaster_type: 'partner' },
    auth: {
      rejectRefresh: false,
      invalidAccessToken: false,
      missingScopes: [],
    },
    documents: {},
    users: DEFAULT_TWITCH_USERS.map((user) => ({ ...user })),
    feed: [],
    subscriptions: [],
    conduits: [],
    shield: false,
    description: '',
    kick: {
      webhookUrl: '',
      enabled: true,
      users: DEFAULT_KICK_USERS.map((user) => ({ ...user })),
      subscriptions: [],
      deliveries: [],
      keyPair: {
        publicKey: '',
        privateKey: '',
      },
    },
  };
}

export class Storage {
  readonly mode: 'memory' | 'sqlite';
  private db?: Database;
  data: Snapshot;

  constructor(
    mode = process.env.STORAGE ?? 'memory',
    path = process.env.SQLITE_PATH ?? './data/twitch-mock.sqlite',
  ) {
    if (mode !== 'memory' && mode !== 'sqlite') throw new Error(`Unknown STORAGE: ${mode}`);
    this.mode = mode;

    if (mode === 'sqlite') {
      if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
      this.db = new Database(path, { create: true, strict: true });
      this.db.run('PRAGMA journal_mode = WAL');
      this.db.run(
        'CREATE TABLE IF NOT EXISTS snapshot (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL)',
      );

      const row = this.db.query('SELECT value FROM snapshot WHERE id = 1').get() as {
        value: string;
      } | null;

      const initial = initialSnapshot();
      const loaded = row ? JSON.parse(row.value) : {};

      this.data = {
        ...initial,
        ...loaded,
        users: Array.isArray(loaded.users) ? loaded.users : initial.users,
        kick: {
          ...initial.kick,
          ...loaded.kick,
          users: Array.isArray(loaded.kick?.users) ? loaded.kick.users : initial.kick.users,
          keyPair: {
            ...initial.kick.keyPair,
            ...loaded.kick?.keyPair,
          },
        },
      };

      // Live transports cannot survive a process restart.
      for (const conduit of this.data.conduits)
        for (const shard of conduit.shards ?? [])
          if (shard.transport) shard.transport.session_id = '';
      this.data.subscriptions = this.data.subscriptions.filter(
        (sub) => sub.transport?.method !== 'websocket',
      );
      this.save();
    } else this.data = initialSnapshot();
  }

  save() {
    if (!this.db) return;
    this.db
      .query(
        'INSERT INTO snapshot (id, value) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value',
      )
      .run(JSON.stringify(this.data));
  }

  close() {
    this.db?.close();
  }
}
