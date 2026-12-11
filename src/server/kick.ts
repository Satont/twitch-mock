import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import kickCatalog from '../data/kick-payloads.json';
import { Core, clone, id, merge, now } from './core';
import type { Document, KickUser } from './storage';

const json = (value: unknown, status = 200) => Response.json(value, { status });
const kickError = (status: number, message: string) => json({ data: {}, message }, status);
const noContent = () => new Response(null, { status: 204 });

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const DEFAULT_APP_ID = '01J9K2M4N6P8Q0R2S4T6V8W0Y2';
export const DEFAULT_BROADCASTER_USER_ID = 12345;
const MAX_DELIVERIES = 50;
const KICK_SCOPES = 'user:read channel:read channel:write chat:write events:subscribe';
const SLUG_PATTERN = /^[a-z0-9_-]+$/;

export function normalizeKickSlug(rawSlug: string): string {
  return rawSlug.trim().replace(/^@/, '').toLowerCase();
}

export function findKickUserBySlug(core: Core, rawSlug: string): KickUser | undefined {
  const slug = normalizeKickSlug(rawSlug);

  if (!slug) return undefined;

  return core.data.kick.users.find((entry) => entry.slug === slug);
}

export function findKickUserById(core: Core, userId: number): KickUser | undefined {
  return core.data.kick.users.find((entry) => entry.user_id === userId);
}

function nextKickUserId(core: Core): number {
  let maxId = 99999;

  for (const user of core.data.kick.users) {
    if (user.user_id > maxId) maxId = user.user_id;
  }

  return maxId + 1;
}

export function createKickUser(
  core: Core,
  input: {
    user_id?: number;
    slug?: string;
    name?: string;
    email?: string;
    profile_picture?: string;
  },
): { user: KickUser } | { error: string; status: number } {
  const slug = normalizeKickSlug(input.slug ?? '');

  if (!slug || !SLUG_PATTERN.test(slug)) {
    return {
      error: 'slug is required and may contain only letters, numbers, underscores, and hyphens',
      status: 400,
    };
  }

  if (input.user_id !== undefined && (!Number.isInteger(input.user_id) || input.user_id <= 0)) {
    return { error: 'user_id must be a positive integer', status: 400 };
  }

  if (core.data.kick.users.some((entry) => entry.slug === slug)) {
    return { error: `user with slug "${slug}" already exists`, status: 409 };
  }

  const userId = input.user_id ?? nextKickUserId(core);

  if (core.data.kick.users.some((entry) => entry.user_id === userId)) {
    return { error: `user with user_id ${userId} already exists`, status: 409 };
  }

  const name = input.name?.trim() || slug;
  const email = input.email?.trim() || `${slug}@example.com`;

  const profilePicture =
    input.profile_picture?.trim() || `https://example.com/${encodeURIComponent(slug)}.jpg`;

  const created: KickUser = {
    user_id: userId,
    slug,
    name,
    email,
    profile_picture: profilePicture,
  };

  core.data.kick.users.push(created);
  core.save();

  return { user: created };
}

export function deleteKickUser(
  core: Core,
  userId: number,
): { user: KickUser } | { error: string; status: number } {
  if (!Number.isInteger(userId) || userId <= 0) {
    return { error: 'user_id must be a positive integer', status: 400 };
  }

  if (userId === DEFAULT_BROADCASTER_USER_ID) {
    return { error: 'cannot delete default broadcaster', status: 400 };
  }

  const existing = findKickUserById(core, userId);

  if (!existing) {
    return { error: 'user not found', status: 404 };
  }

  core.data.kick.users = core.data.kick.users.filter((entry) => entry.user_id !== userId);
  core.save();

  return { user: existing };
}

function kickChannelDocument(core: Core, userId: number, slug: string): Document {
  const isDefault = userId === DEFAULT_BROADCASTER_USER_ID;
  const online = isDefault && Boolean(core.data.stream.online);
  const title = isDefault ? String(core.data.stream.title || 'Mock Stream') : `${slug} stream`;
  const categoryId = isDefault ? Number(core.data.stream.game_id) || 1 : 1;

  const categoryName = isDefault
    ? String(core.data.stream.game_name || 'Just Chatting')
    : 'Just Chatting';

  return {
    active_subscribers_count: 0,
    banner_picture: '',
    broadcaster_user_id: userId,
    canceled_subscribers_count: 0,
    category: {
      id: categoryId,
      name: categoryName,
      thumbnail: '',
    },
    channel_description: isDefault ? core.data.description : '',
    slug,
    stream: {
      custom_tags: [],
      is_live: online,
      is_mature: false,
      key: '',
      language: 'en',
      start_time: online ? String(core.data.stream.started_at || now()) : '',
      thumbnail: '',
      url: `https://kick.com/${slug}`,
      viewer_count: online ? Number(core.data.stream.viewer_count) || 0 : 0,
    },
    stream_title: title,
  };
}

export async function kickOAuth(core: Core, req: Request, siteURL: string): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method;

  if (path === '/oauth/authorize' && method === 'GET') {
    const redirectUri = url.searchParams.get('redirect_uri');

    const target = redirectUri
      ? new URL(redirectUri)
      : new URL('login', siteURL.endsWith('/') ? siteURL : `${siteURL}/`);

    target.searchParams.set('code', 'mock_kick_code_1234567890');

    if (url.searchParams.has('state'))
      target.searchParams.set('state', url.searchParams.get('state')!);

    return Response.redirect(target, 302);
  }

  if (path === '/oauth/token' && method === 'POST') {
    const contentType = req.headers.get('content-type') || '';

    const form = contentType.includes('application/x-www-form-urlencoded')
      ? new URLSearchParams(await req.text())
      : new URLSearchParams();

    const param = (key: string) => url.searchParams.get(key) ?? form.get(key);
    const grant = param('grant_type');

    if (grant === 'client_credentials') {
      return json({
        access_token: 'mock-kick-app-token',
        token_type: 'Bearer',
        expires_in: 99999999,
      });
    }

    if (grant === 'refresh_token' && core.data.auth.rejectRefresh) {
      return json({ error: 'invalid_grant', message: 'Invalid refresh token' }, 400);
    }

    if (grant === 'authorization_code' || grant === 'refresh_token') {
      if (grant === 'authorization_code') {
        core.data.auth = { rejectRefresh: false, invalidAccessToken: false, missingScopes: [] };
      } else {
        core.data.auth.invalidAccessToken = false;
      }

      core.save();

      return json({
        access_token: `mock-kick-user-token-${id()}`,
        token_type: 'Bearer',
        refresh_token: `mock-kick-user-refresh-${id()}`,
        expires_in: 99999999,
        scope: KICK_SCOPES,
      });
    }

    return json({ error: 'unsupported_grant_type', message: 'unsupported grant_type' }, 400);
  }

  if (path === '/oauth/revoke' && method === 'POST') return json({});

  return kickError(404, 'not found');
}

export function ulid(timestamp = Date.now()): string {
  let time = Math.max(0, Math.floor(timestamp));
  const chars = Array.from<string>({ length: 26 });

  for (let index = 9; index >= 0; index--) {
    chars[index] = CROCKFORD[time % 32]!;
    time = Math.floor(time / 32);
  }

  const random = randomBytes(16);

  for (let index = 0; index < 16; index++) {
    chars[10 + index] = CROCKFORD[random[index]! & 31]!;
  }

  return chars.join('');
}

export function generateKickKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  return {
    publicKey: publicKey.trim(),
    privateKey: privateKey.trim(),
  };
}

export function ensureKickKeyPair(core: Core) {
  if (!core.data.kick.keyPair.publicKey || !core.data.kick.keyPair.privateKey) {
    core.data.kick.keyPair = generateKickKeyPair();
    core.save();
  }

  return core.data.kick.keyPair;
}

export function rotateKickKeyPair(core: Core) {
  core.data.kick.keyPair = generateKickKeyPair();
  core.save();

  return core.data.kick.keyPair;
}

export function signKickWebhook(
  privateKey: string,
  messageId: string,
  timestamp: string,
  rawBody: string,
): string {
  const payload = Buffer.from(`${messageId}.${timestamp}.${rawBody}`, 'utf8');

  return sign('RSA-SHA256', payload, privateKey).toString('base64');
}

export function kickDefinition(type: string, version?: number): Document | undefined {
  const found = kickCatalog.entries.filter((entry) => entry.type === type);

  if (version !== undefined) return found.find((entry) => entry.version === version) as Document;

  return found.sort((a, b) => b.version - a.version)[0] as Document | undefined;
}

export function buildKickEvent(type: string, body: Document, version?: number) {
  const def =
    kickDefinition(type, version) ??
    (version !== undefined ? kickCatalog.entries.find((entry) => entry.type === type) : undefined);

  const event = clone((def?.event as Document | undefined) ?? {});

  const refresh = (value: any) => {
    if (!value || typeof value !== 'object') return;

    for (const key of Object.keys(value)) {
      if (key.endsWith('_at') && typeof value[key] === 'string') {
        if (key === 'expires_at') {
          value[key] = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
        } else {
          value[key] = now();
        }
      } else {
        refresh(value[key]);
      }
    }
  };

  refresh(event);

  if (typeof event.message_id === 'string' && !body.message_id) event.message_id = ulid();

  if (type === 'channel.reward.redemption.updated' && typeof event.id === 'string' && !body.id)
    event.id = ulid();

  return {
    version: Number(def?.version ?? version ?? 1),
    event: merge(event, body),
  };
}

export const kickEventCatalog = () =>
  kickCatalog.entries.map(({ event: _event, ...entry }) => ({
    ...entry,
    payload: buildKickEvent(entry.type, {}, entry.version).event,
  }));

export function validateWebhookUrl(value: string): string | null {
  const trimmed = value.trim();

  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
      return 'webhook_url must use http or https';

    return null;
  } catch {
    return 'invalid webhook_url';
  }
}

export async function kickApi(core: Core, req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method;

  if (path === '/public/v1/public-key' && method === 'GET') {
    const { publicKey } = ensureKickKeyPair(core);

    return json({
      data: { public_key: publicKey },
      message: 'OK',
    });
  }

  const token = (req.headers.get('authorization') ?? '').replace(/^\S+\s+/, '').trim();

  const isInvalidUserToken =
    /^mock-kick-user-token(?:-|$)/.test(token) && core.data.auth.invalidAccessToken;

  if (path === '/public/v1/token/introspect' && method === 'POST') {
    if (!token || isInvalidUserToken) {
      return json({ data: { active: false }, message: 'OK' });
    }

    const isApp = token === 'mock-kick-app-token';

    return json({
      data: {
        active: true,
        client_id: 'mock',
        exp: Math.floor(Date.now() / 1000) + 99999999,
        scope: isApp ? '' : KICK_SCOPES,
        token_type: 'Bearer',
      },
      message: 'OK',
    });
  }

  if (isInvalidUserToken) return kickError(401, 'Unauthorized');

  if (path === '/public/v1/channels') {
    if (method === 'GET') {
      const rawSlugs = url.searchParams
        .getAll('slug')
        .map((value) => value.trim())
        .filter(Boolean);

      const rawIds = url.searchParams
        .getAll('broadcaster_user_id')
        .map((value) => value.trim())
        .filter(Boolean);

      const channels: Document[] = [];
      const seen = new Set<number>();

      if (!rawSlugs.length && !rawIds.length) {
        const def = findKickUserById(core, DEFAULT_BROADCASTER_USER_ID) ?? core.data.kick.users[0];

        if (!def) return kickError(404, 'Channel not found');

        channels.push(kickChannelDocument(core, def.user_id, def.slug));
      } else {
        for (const rawId of rawIds) {
          const parsedId = Number(rawId);

          if (!Number.isInteger(parsedId) || parsedId <= 0)
            return kickError(400, 'invalid broadcaster_user_id');

          if (seen.has(parsedId)) continue;
          const resolved = findKickUserById(core, parsedId);

          if (!resolved) continue;
          seen.add(parsedId);
          channels.push(kickChannelDocument(core, resolved.user_id, resolved.slug));
        }

        for (const rawSlug of rawSlugs) {
          const slug = normalizeKickSlug(rawSlug);

          if (!slug) return kickError(400, 'invalid slug');

          const resolved = findKickUserBySlug(core, slug);

          if (!resolved || seen.has(resolved.user_id)) continue;
          seen.add(resolved.user_id);
          channels.push(kickChannelDocument(core, resolved.user_id, resolved.slug));
        }

        if (!channels.length) return kickError(404, 'Channel not found');
      }

      return json({ data: channels, message: 'OK' });
    }

    if (method === 'PATCH') {
      const raw = await req.text();
      let body: Document;

      try {
        const parsed = raw ? JSON.parse(raw) : {};

        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
          return kickError(400, 'invalid JSON body');

        body = parsed;
      } catch {
        return kickError(400, 'invalid JSON body');
      }

      if (typeof body.stream_title === 'string') core.data.stream.title = body.stream_title;

      if (body.category_id !== undefined && body.category_id !== null)
        core.data.stream.game_id = String(body.category_id);

      core.save();

      return noContent();
    }
  }

  if (path === '/public/v1/users' && method === 'GET') {
    const rawIds = url.searchParams
      .getAll('id')
      .map((value) => value.trim())
      .filter(Boolean);

    const users: Document[] = [];
    const seen = new Set<number>();

    if (!rawIds.length) {
      const def = findKickUserById(core, DEFAULT_BROADCASTER_USER_ID) ?? core.data.kick.users[0];

      if (!def) return kickError(404, 'User not found');

      users.push({
        email: def.email,
        name: def.name,
        profile_picture: def.profile_picture,
        user_id: def.user_id,
      });
    } else {
      for (const rawId of rawIds) {
        const parsedId = Number(rawId);

        if (!Number.isInteger(parsedId) || parsedId <= 0) return kickError(400, 'invalid user id');

        if (seen.has(parsedId)) continue;
        const resolved = findKickUserById(core, parsedId);

        if (!resolved) continue;
        seen.add(parsedId);
        users.push({
          email: resolved.email,
          name: resolved.name,
          profile_picture: resolved.profile_picture,
          user_id: resolved.user_id,
        });
      }

      if (!users.length) return kickError(404, 'User not found');
    }

    return json({ data: users, message: 'OK' });
  }

  if (path === '/public/v1/livestreams' && method === 'GET') {
    const rawIds = url.searchParams
      .getAll('broadcaster_user_id')
      .map((value) => value.trim())
      .filter(Boolean);

    let filterIds: Set<number> | null = null;

    if (rawIds.length) {
      filterIds = new Set<number>();

      for (const rawId of rawIds) {
        const parsedId = Number(rawId);

        if (!Number.isInteger(parsedId) || parsedId <= 0)
          return kickError(400, 'invalid broadcaster_user_id');

        filterIds.add(parsedId);
      }
    }

    const isLive =
      Boolean(core.data.stream.online) &&
      (!filterIds || filterIds.has(DEFAULT_BROADCASTER_USER_ID));

    return json({
      data: isLive
        ? [
            {
              broadcaster_user_id: DEFAULT_BROADCASTER_USER_ID,
              category: {
                id: Number(core.data.stream.game_id) || 1,
                name: String(core.data.stream.game_name || 'Just Chatting'),
                thumbnail: '',
              },
              channel_id: DEFAULT_BROADCASTER_USER_ID,
              custom_tags: [],
              has_mature_content: false,
              language: 'en',
              slug: 'mockstreamer',
              started_at: String(core.data.stream.started_at || now()),
              stream_title: String(core.data.stream.title || 'Mock Stream'),
              thumbnail: '',
              viewer_count: Number(core.data.stream.viewer_count) || 0,
            },
          ]
        : [],
      message: 'OK',
    });
  }

  if (path === '/public/v1/events/subscriptions') {
    if (method === 'GET') {
      const broadcasterParam = url.searchParams.get('broadcaster_user_id');
      let list = core.data.kick.subscriptions;

      if (broadcasterParam !== null && broadcasterParam !== '') {
        const broadcasterId = Number(broadcasterParam);

        if (!Number.isInteger(broadcasterId) || broadcasterId <= 0)
          return kickError(400, 'invalid broadcaster_user_id');

        list = list.filter((sub) => sub.broadcaster_user_id === broadcasterId);
      }

      return json({ data: list, message: 'OK' });
    }

    if (method === 'POST') {
      const raw = await req.text();
      let body: Document;

      try {
        const parsed = raw ? JSON.parse(raw) : null;

        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
          return kickError(400, 'invalid JSON body');

        body = parsed;
      } catch {
        return kickError(400, 'invalid JSON body');
      }

      if (body.method !== undefined && body.method !== 'webhook')
        return kickError(400, 'unsupported method; only webhook is supported');

      let broadcasterId = DEFAULT_BROADCASTER_USER_ID;

      if (body.broadcaster_user_id !== undefined && body.broadcaster_user_id !== null) {
        if (
          typeof body.broadcaster_user_id !== 'number' ||
          !Number.isInteger(body.broadcaster_user_id) ||
          body.broadcaster_user_id <= 0
        )
          return kickError(400, 'invalid broadcaster_user_id');

        broadcasterId = body.broadcaster_user_id;
      }

      if (!Array.isArray(body.events) || body.events.length === 0)
        return kickError(400, 'events must be a non-empty array');

      const results: Document[] = [];
      const timestamp = now();

      for (const item of body.events) {
        if (!item || typeof item !== 'object' || Array.isArray(item))
          return kickError(400, 'invalid event item');

        const name = typeof item.name === 'string' ? item.name.trim() : '';
        const version = item.version;

        if (!name) return kickError(400, 'event name is required');

        if (typeof version !== 'number' || !Number.isInteger(version) || version <= 0)
          return kickError(400, 'event version must be a positive integer');

        const existing = core.data.kick.subscriptions.find(
          (sub) =>
            sub.broadcaster_user_id === broadcasterId &&
            sub.event === name &&
            sub.version === version,
        );

        if (existing) {
          results.push({
            name: existing.event,
            subscription_id: existing.id,
            version: existing.version,
          });
          continue;
        }

        const subscription = {
          app_id: DEFAULT_APP_ID,
          broadcaster_user_id: broadcasterId,
          created_at: timestamp,
          event: name,
          id: ulid(),
          method: 'webhook',
          updated_at: timestamp,
          version,
        };

        core.data.kick.subscriptions.push(subscription);
        results.push({
          name: subscription.event,
          subscription_id: subscription.id,
          version: subscription.version,
        });
      }

      core.save();

      return json({ data: results, message: 'OK' });
    }

    if (method === 'DELETE') {
      const ids = url.searchParams
        .getAll('id')
        .map((value) => value.trim())
        .filter(Boolean);

      if (!ids.length) return kickError(400, 'id query parameter is required');

      const idSet = new Set(ids);
      core.data.kick.subscriptions = core.data.kick.subscriptions.filter(
        (sub) => !idSet.has(sub.id),
      );
      core.save();

      return noContent();
    }
  }

  return kickError(404, 'not found');
}

function findMatchingSubscription(
  core: Core,
  type: string,
  version: number,
  event: Document,
): Document | undefined {
  const broadcasterId = event.broadcaster?.user_id;

  const exact =
    typeof broadcasterId === 'number'
      ? core.data.kick.subscriptions.find(
          (sub) =>
            sub.event === type &&
            sub.version === version &&
            sub.broadcaster_user_id === broadcasterId,
        )
      : undefined;

  if (exact) return exact;

  return (
    core.data.kick.subscriptions.find((sub) => sub.event === type && sub.version === version) ??
    core.data.kick.subscriptions.find((sub) => sub.event === type)
  );
}

export async function deliverKickEvent(
  core: Core,
  type: string,
  event: Document,
  options: { version?: number; webhookUrl?: string; subscriptionId?: string } = {},
) {
  const version = options.version ?? 1;
  const matched = findMatchingSubscription(core, type, version, event);
  const subscriptionId = options.subscriptionId ?? matched?.id ?? ulid();
  const messageId = ulid();
  const timestamp = now();
  const rawBody = JSON.stringify(event);
  const { privateKey } = ensureKickKeyPair(core);
  const signature = signKickWebhook(privateKey, messageId, timestamp, rawBody);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Kick-Event-Message-Id': messageId,
    'Kick-Event-Subscription-Id': subscriptionId,
    'Kick-Event-Signature': signature,
    'Kick-Event-Message-Timestamp': timestamp,
    'Kick-Event-Type': type,
    'Kick-Event-Version': String(version),
  };

  const targetUrl = (options.webhookUrl ?? core.data.kick.webhookUrl).trim();
  const enabled = options.webhookUrl !== undefined ? true : core.data.kick.enabled;

  const feedItem = {
    id: id(),
    source: 'kick',
    event_type: type,
    at: timestamp,
    data: clone(event),
  };

  if (type === 'livestream.status.updated') {
    const isLive = Boolean(event.is_live);

    if (isLive && !core.data.stream.online) {
      core.data.stream.started_at =
        typeof event.started_at === 'string' ? event.started_at : timestamp;
    }

    core.data.stream.online = isLive;

    if (typeof event.title === 'string') core.data.stream.title = event.title;
  }

  if (
    type === 'livestream.metadata.updated' &&
    event.metadata &&
    typeof event.metadata === 'object'
  ) {
    if (typeof event.metadata.title === 'string') core.data.stream.title = event.metadata.title;

    if (event.metadata.category && typeof event.metadata.category === 'object') {
      if (event.metadata.category.id !== undefined)
        core.data.stream.game_id = String(event.metadata.category.id);

      if (typeof event.metadata.category.name === 'string')
        core.data.stream.game_name = event.metadata.category.name;
    }
  }

  core.data.feed.push(feedItem);
  core.data.feed = core.data.feed.slice(-300);

  for (const listener of core.listeners) listener(feedItem);

  let delivery: Document;

  if (!enabled) {
    delivery = {
      id: messageId,
      event_type: type,
      version,
      subscription_id: subscriptionId,
      url: targetUrl,
      at: timestamp,
      state: 'skipped',
      ok: false,
      status: null,
      duration_ms: 0,
      error: 'Webhooks are disabled',
      headers,
      payload: clone(event),
    };
  } else if (!targetUrl) {
    delivery = {
      id: messageId,
      event_type: type,
      version,
      subscription_id: subscriptionId,
      url: '',
      at: timestamp,
      state: 'skipped',
      ok: false,
      status: null,
      duration_ms: 0,
      error: 'Webhook URL is not configured',
      headers,
      payload: clone(event),
    };
  } else {
    const started = performance.now();

    try {
      const response = await fetch(targetUrl, {
        method: 'POST',
        headers,
        body: rawBody,
        signal: AbortSignal.timeout(5000),
      });

      const responseBody = (await response.text().catch(() => '')).slice(0, 1000);
      const durationMs = Math.round(performance.now() - started);

      delivery = {
        id: messageId,
        event_type: type,
        version,
        subscription_id: subscriptionId,
        url: targetUrl,
        at: timestamp,
        state: response.ok ? 'delivered' : 'failed',
        ok: response.ok,
        status: response.status,
        status_text: response.statusText,
        response_body: responseBody,
        duration_ms: durationMs,
        error: response.ok ? null : `HTTP ${response.status} ${response.statusText}`.trim(),
        headers,
        payload: clone(event),
      };
    } catch (error) {
      const durationMs = Math.round(performance.now() - started);

      delivery = {
        id: messageId,
        event_type: type,
        version,
        subscription_id: subscriptionId,
        url: targetUrl,
        at: timestamp,
        state: 'failed',
        ok: false,
        status: null,
        duration_ms: durationMs,
        error: error instanceof Error ? error.message : String(error),
        headers,
        payload: clone(event),
      };
    }
  }

  core.data.kick.deliveries.unshift(delivery);
  core.data.kick.deliveries = core.data.kick.deliveries.slice(0, MAX_DELIVERIES);
  core.save();

  return {
    status: 'ok',
    event_type: type,
    version,
    event,
    headers,
    delivery,
  };
}
