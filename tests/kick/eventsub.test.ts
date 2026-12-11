import { afterEach, describe, expect, test } from 'bun:test';
import { verify } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { start, type Options } from '../../src/server';

let app: ReturnType<typeof start> | undefined;
let receiver: ReturnType<typeof Bun.serve> | undefined;
let dir: string | undefined;

function launch(options: Options = {}) {
  app = start({
    httpAddr: '127.0.0.1:0',
    wsAddr: '127.0.0.1:0',
    adminAddr: '127.0.0.1:0',
    ...options,
  });

  return app;
}

function post(base: URL, path: string, body?: unknown) {
  return fetch(new URL(path, base), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? '' : JSON.stringify(body),
  });
}

afterEach(() => {
  app?.stop();
  app = undefined;
  receiver?.stop(true);
  receiver = undefined;

  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

describe('Kick EventSub', () => {
  test('public key endpoint returns a PEM RSA public key', async () => {
    const a = launch();
    const response = await fetch(new URL('/public/v1/public-key', a.http.url));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.message).toBe('OK');
    expect(body.data.public_key).toContain('-----BEGIN PUBLIC KEY-----');
    expect(body.data.public_key).toContain('-----END PUBLIC KEY-----');
  });

  test('subscription CRUD supports create, idempotency, filter, and multi-delete', async () => {
    const a = launch();

    const createResponse = await post(a.http.url, '/public/v1/events/subscriptions', {
      broadcaster_user_id: 12345,
      method: 'webhook',
      events: [
        { name: 'chat.message.sent', version: 1 },
        { name: 'channel.followed', version: 1 },
      ],
    });

    expect(createResponse.status).toBe(200);
    const created = await createResponse.json();
    expect(created.message).toBe('OK');
    expect(created.data).toHaveLength(2);
    expect(created.data[0].name).toBe('chat.message.sent');
    expect(created.data[0].version).toBe(1);
    expect(created.data[0].subscription_id).toHaveLength(26);

    // Re-subscribing to the same event returns the existing subscription ID.
    const duplicate = await (
      await post(a.http.url, '/public/v1/events/subscriptions', {
        broadcaster_user_id: 12345,
        events: [{ name: 'chat.message.sent', version: 1 }],
      })
    ).json();

    expect(duplicate.data[0].subscription_id).toBe(created.data[0].subscription_id);

    // Subscribing for another broadcaster creates a separate subscription.
    await post(a.http.url, '/public/v1/events/subscriptions', {
      broadcaster_user_id: 777,
      events: [{ name: 'kicks.gifted', version: 1 }],
    });

    const all = await (await fetch(new URL('/public/v1/events/subscriptions', a.http.url))).json();

    expect(all.data).toHaveLength(3);

    const filtered = await (
      await fetch(new URL('/public/v1/events/subscriptions?broadcaster_user_id=777', a.http.url))
    ).json();

    expect(filtered.data).toHaveLength(1);
    expect(filtered.data[0]).toMatchObject({
      broadcaster_user_id: 777,
      event: 'kicks.gifted',
      method: 'webhook',
      version: 1,
    });

    const deleteUrl = new URL('/public/v1/events/subscriptions', a.http.url);
    deleteUrl.searchParams.append('id', created.data[0].subscription_id);
    deleteUrl.searchParams.append('id', created.data[1].subscription_id);
    const delResponse = await fetch(deleteUrl, { method: 'DELETE' });
    expect(delResponse.status).toBe(204);

    const remaining = await (
      await fetch(new URL('/public/v1/events/subscriptions', a.http.url))
    ).json();

    expect(remaining.data).toHaveLength(1);
    expect(remaining.data[0].broadcaster_user_id).toBe(777);
  });

  test('rejects malformed subscription requests', async () => {
    const a = launch();

    expect((await post(a.http.url, '/public/v1/events/subscriptions')).status).toBe(400);
    expect(
      (
        await post(a.http.url, '/public/v1/events/subscriptions', {
          events: [],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post(a.http.url, '/public/v1/events/subscriptions', {
          method: 'websocket',
          events: [{ name: 'chat.message.sent', version: 1 }],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post(a.http.url, '/public/v1/events/subscriptions', {
          broadcaster_user_id: 'not-a-number',
          events: [{ name: 'chat.message.sent', version: 1 }],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(new URL('/public/v1/events/subscriptions', a.http.url), {
          method: 'DELETE',
        })
      ).status,
    ).toBe(400);
    expect(
      (await fetch(new URL('/public/v1/events/subscriptions?broadcaster_user_id=abc', a.http.url)))
        .status,
    ).toBe(400);
  });

  test('delivers signed webhooks verifiable with GET /public/v1/public-key', async () => {
    const received: { headers: Record<string, string>; rawBody: string }[] = [];

    receiver = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      async fetch(request) {
        received.push({
          headers: Object.fromEntries(request.headers.entries()),
          rawBody: await request.text(),
        });

        return new Response('accepted', { status: 200 });
      },
    });

    const a = launch({ kickWebhookUrl: `${receiver.url.origin}/webhooks/kick` });

    const created = await (
      await post(a.http.url, '/public/v1/events/subscriptions', {
        broadcaster_user_id: 12345,
        method: 'webhook',
        events: [{ name: 'chat.message.sent', version: 1 }],
      })
    ).json();

    const subId = created.data[0].subscription_id;

    const triggerResponse = await post(a.admin.url, '/admin/kick/trigger/chat.message.sent', {
      content: 'Hello Kick!',
      sender: { username: 'Tester' },
    });

    expect(triggerResponse.status).toBe(200);
    const result = await triggerResponse.json();
    expect(result.delivery.state).toBe('delivered');
    expect(result.delivery.status).toBe(200);
    expect(received).toHaveLength(1);

    const webhook = received[0]!;
    const messageId = webhook.headers['kick-event-message-id']!;
    const timestamp = webhook.headers['kick-event-message-timestamp']!;
    const signature = webhook.headers['kick-event-signature']!;

    expect(messageId).toHaveLength(26);
    expect(webhook.headers['kick-event-subscription-id']).toBe(subId);
    expect(webhook.headers['kick-event-type']).toBe('chat.message.sent');
    expect(webhook.headers['kick-event-version']).toBe('1');

    const { data } = await (await fetch(new URL('/public/v1/public-key', a.http.url))).json();

    const signedData = Buffer.from(`${messageId}.${timestamp}.${webhook.rawBody}`, 'utf8');

    const isValid = verify(
      'RSA-SHA256',
      signedData,
      data.public_key,
      Buffer.from(signature, 'base64'),
    );

    expect(isValid).toBe(true);

    const parsedBody = JSON.parse(webhook.rawBody);
    expect(parsedBody.content).toBe('Hello Kick!');
    expect(parsedBody.sender.username).toBe('Tester');
    expect(parsedBody.broadcaster.user_id).toBe(12345);

    // Rotating the key produces a new public key that verifies subsequent deliveries.
    const rotated = await (await post(a.admin.url, '/admin/kick/public-key/rotate')).json();
    expect(rotated.public_key).not.toBe(data.public_key);

    await post(a.admin.url, '/admin/kick/trigger/livestream.status.updated', {
      is_live: true,
    });

    expect(received).toHaveLength(2);
    const second = received[1]!;

    const secondPayload = Buffer.from(
      `${second.headers['kick-event-message-id']}.${second.headers['kick-event-message-timestamp']}.${second.rawBody}`,
      'utf8',
    );

    const secondSig = Buffer.from(second.headers['kick-event-signature']!, 'base64');

    expect(verify('RSA-SHA256', secondPayload, data.public_key, secondSig)).toBe(false);
    expect(verify('RSA-SHA256', secondPayload, rotated.public_key, secondSig)).toBe(true);
    expect(JSON.parse(second.rawBody).ended_at).toBeNull();
  });

  test('handles skipped and failed webhook deliveries and records delivery log', async () => {
    const a = launch();

    const skipped = await (await post(a.admin.url, '/admin/kick/trigger/channel.followed')).json();
    expect(skipped.delivery.state).toBe('skipped');
    expect(skipped.delivery.error).toContain('not configured');

    receiver = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch() {
        return new Response('boom', { status: 500 });
      },
    });

    const configResponse = await post(a.admin.url, '/admin/kick/config', {
      webhook_url: `${receiver.url.origin}/fail`,
      enabled: true,
    });

    expect(configResponse.status).toBe(200);

    const failed = await (await post(a.admin.url, '/admin/kick/trigger/kicks.gifted')).json();
    expect(failed.delivery.state).toBe('failed');
    expect(failed.delivery.status).toBe(500);

    const deliveries = await (await fetch(new URL('/admin/kick/deliveries', a.admin.url))).json();
    expect(deliveries.total).toBe(2);
    expect(deliveries.data[0].event_type).toBe('kicks.gifted');

    await post(a.admin.url, '/admin/kick/deliveries/clear');
    const cleared = await (await fetch(new URL('/admin/kick/deliveries', a.admin.url))).json();
    expect(cleared.total).toBe(0);
  });

  test('SQLite persists Kick config, subscriptions, and signing key across restarts', async () => {
    dir = mkdtempSync(join(tmpdir(), 'twitch-mock-kick-'));
    const sqlitePath = join(dir, 'state.sqlite');

    const first = launch({ storage: 'sqlite', sqlitePath });
    await post(first.admin.url, '/admin/kick/config', {
      webhook_url: 'http://localhost:4000/kick',
      enabled: true,
    });

    const firstKey = (await (await fetch(new URL('/public/v1/public-key', first.http.url))).json())
      .data.public_key;

    await post(first.http.url, '/public/v1/events/subscriptions', {
      broadcaster_user_id: 12345,
      events: [{ name: 'moderation.banned', version: 1 }],
    });

    await post(first.admin.url, '/admin/kick/users', {
      user_id: 55555,
      slug: 'persistedstreamer',
      name: 'PersistedStreamer',
    });

    first.stop();
    app = undefined;

    const second = launch({ storage: 'sqlite', sqlitePath });

    const secondConfig = await (
      await fetch(new URL('/admin/kick/config', second.admin.url))
    ).json();

    expect(secondConfig.webhook_url).toBe('http://localhost:4000/kick');
    expect(secondConfig.public_key).toBe(firstKey);

    const subs = await (
      await fetch(new URL('/public/v1/events/subscriptions', second.http.url))
    ).json();

    expect(subs.data).toHaveLength(1);
    expect(subs.data[0].event).toBe('moderation.banned');

    const persistedChannel = await fetch(
      new URL('/public/v1/channels?slug=persistedstreamer', second.http.url),
    );

    expect(persistedChannel.status).toBe(200);
    expect((await persistedChannel.json()).data[0]).toMatchObject({
      broadcaster_user_id: 55555,
      slug: 'persistedstreamer',
    });
  });

  test('catalog exposes all 10 Kick EventSub event types', async () => {
    const a = launch();

    const catalog = await (await fetch(new URL('/admin/kick/catalog/events', a.admin.url))).json();

    expect(catalog.total).toBe(10);
    const types = catalog.data.map((item: any) => item.type);
    expect(types).toContain('chat.message.sent');
    expect(types).toContain('channel.followed');
    expect(types).toContain('channel.subscription.new');
    expect(types).toContain('channel.subscription.renewal');
    expect(types).toContain('channel.subscription.gifts');
    expect(types).toContain('channel.reward.redemption.updated');
    expect(types).toContain('livestream.status.updated');
    expect(types).toContain('livestream.metadata.updated');
    expect(types).toContain('moderation.banned');
    expect(types).toContain('kicks.gifted');
  });
});
