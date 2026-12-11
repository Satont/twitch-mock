import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import kickCatalog from '../data/kick-payloads.json';
import { Core, clone, id, merge, now } from './core';
import type { Document } from './storage';

const json = (value: unknown, status = 200) => Response.json(value, { status });
const kickError = (status: number, message: string) => json({ data: {}, message }, status);
const noContent = () => new Response(null, { status: 204 });

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const DEFAULT_APP_ID = '01J9K2M4N6P8Q0R2S4T6V8W0Y2';
const DEFAULT_BROADCASTER_USER_ID = 12345;
const MAX_DELIVERIES = 50;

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
