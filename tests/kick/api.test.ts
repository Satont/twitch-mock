import { afterEach, describe, expect, test } from 'bun:test';
import { start, type Options } from '../../src/server';

let app: ReturnType<typeof start> | undefined;

function launch(options: Options = {}) {
  app = start({
    httpAddr: '127.0.0.1:0',
    wsAddr: '127.0.0.1:0',
    adminAddr: '127.0.0.1:0',
    ...options,
  });

  return app;
}

afterEach(() => {
  app?.stop();
  app = undefined;
});

describe('Kick OAuth and REST API', () => {
  test('issues client_credentials, authorization_code, and refresh_token tokens', async () => {
    const a = launch();

    const appRes = await fetch(new URL('/oauth/token', a.http.url), {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: 'kick-client',
        client_secret: 'kick-secret',
        grant_type: 'client_credentials',
      }),
    });

    expect(appRes.status).toBe(200);
    const appBody = await appRes.json();
    expect(appBody).toMatchObject({
      access_token: 'mock-kick-app-token',
      token_type: 'Bearer',
    });

    const userRes = await fetch(new URL('/oauth/token', a.http.url), {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: 'mock_kick_code_1234567890',
      }),
    });

    expect(userRes.status).toBe(200);
    const userBody = await userRes.json();
    expect(userBody.access_token).toMatch(/^mock-kick-user-token-/);
    expect(userBody.refresh_token).toMatch(/^mock-kick-user-refresh-/);
    expect(userBody.token_type).toBe('Bearer');

    const introspect = await fetch(new URL('/public/v1/token/introspect', a.http.url), {
      method: 'POST',
      headers: { authorization: `Bearer ${appBody.access_token}` },
    });

    expect(introspect.status).toBe(200);
    expect((await introspect.json()).data).toMatchObject({
      active: true,
      token_type: 'Bearer',
    });

    const revoke = await fetch(new URL('/oauth/revoke', a.http.url), { method: 'POST' });
    expect(revoke.status).toBe(200);

    const unsupported = await fetch(new URL('/oauth/token', a.http.url), {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'password' }),
    });

    expect(unsupported.status).toBe(400);
  });

  test('redirects /oauth/authorize to redirect_uri with code and state', async () => {
    const a = launch();

    const res = await fetch(
      new URL('/oauth/authorize?redirect_uri=http://localhost:3000/cb&state=xyz', a.http.url),
      { redirect: 'manual' },
    );

    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(
      'http://localhost:3000/cb?code=mock_kick_code_1234567890&state=xyz',
    );
  });

  test('resolves seeded Kick channels and returns 404 for unknown slugs or IDs', async () => {
    const a = launch();

    const defaultRes = await fetch(new URL('/public/v1/channels', a.http.url), {
      headers: { authorization: 'Bearer mock-kick-app-token' },
    });

    expect(defaultRes.status).toBe(200);
    const defaultBody = await defaultRes.json();
    expect(defaultBody.message).toBe('OK');
    expect(defaultBody.data).toHaveLength(1);
    expect(defaultBody.data[0]).toMatchObject({
      broadcaster_user_id: 12345,
      slug: 'mockstreamer',
      stream: { is_live: false, url: 'https://kick.com/mockstreamer' },
    });

    const seededBySlug = await fetch(new URL('/public/v1/channels?slug=MockBot', a.http.url));
    expect(seededBySlug.status).toBe(200);
    const seededBody = await seededBySlug.json();
    expect(seededBody.data).toHaveLength(1);
    expect(seededBody.data[0]).toMatchObject({
      broadcaster_user_id: 67890,
      slug: 'mockbot',
    });

    const missingSlug = await fetch(new URL('/public/v1/channels?slug=nonexistent', a.http.url));
    expect(missingSlug.status).toBe(404);
    expect(await missingSlug.json()).toEqual({ data: {}, message: 'Channel not found' });

    const missingId = await fetch(
      new URL('/public/v1/channels?broadcaster_user_id=999999', a.http.url),
    );

    expect(missingId.status).toBe(404);
    expect(await missingId.json()).toEqual({ data: {}, message: 'Channel not found' });

    const invalid = await fetch(new URL('/public/v1/channels?broadcaster_user_id=abc', a.http.url));
    expect(invalid.status).toBe(400);
  });

  test('syncs Kick channel and livestream state with PATCH and livestream.status.updated', async () => {
    const a = launch();

    const patchRes = await fetch(new URL('/public/v1/channels', a.http.url), {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ stream_title: 'Kick Dev Stream', category_id: 42 }),
    });

    expect(patchRes.status).toBe(204);

    const triggerRes = await fetch(
      new URL('/admin/kick/trigger/livestream.status.updated', a.admin.url),
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ is_live: true, title: 'Live Now!' }),
      },
    );

    expect(triggerRes.status).toBe(200);

    const channelBody = await (
      await fetch(new URL('/public/v1/channels?slug=mockstreamer', a.http.url))
    ).json();

    expect(channelBody.data[0]).toMatchObject({
      broadcaster_user_id: 12345,
      stream_title: 'Live Now!',
      category: { id: 42 },
      stream: { is_live: true },
    });

    const liveBody = await (
      await fetch(new URL('/public/v1/livestreams?broadcaster_user_id=12345', a.http.url))
    ).json();

    expect(liveBody.data).toHaveLength(1);
    expect(liveBody.data[0]).toMatchObject({
      broadcaster_user_id: 12345,
      slug: 'mockstreamer',
      stream_title: 'Live Now!',
    });
  });

  test('returns users from /public/v1/users and 404 for unknown user IDs', async () => {
    const a = launch();
    const res = await fetch(new URL('/public/v1/users?id=12345&id=67890&id=99999', a.http.url));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toHaveLength(3);
    expect(body.data[0]).toMatchObject({ user_id: 12345, name: 'MockStreamer' });
    expect(body.data[1]).toMatchObject({ user_id: 67890, name: 'MockBot' });
    expect(body.data[2]).toMatchObject({ user_id: 99999, name: 'Viewer' });

    const missing = await fetch(new URL('/public/v1/users?id=777777', a.http.url));
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ data: {}, message: 'User not found' });
  });

  test('supports creating and deleting custom Kick users via admin API', async () => {
    const a = launch();

    const initialList = await (await fetch(new URL('/admin/kick/users', a.admin.url))).json();
    expect(initialList.total).toBe(3);

    const createRes = await fetch(new URL('/admin/kick/users', a.admin.url), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ slug: '@CustomStreamer', name: 'CustomStreamer' }),
    });

    expect(createRes.status).toBe(200);
    const created = (await createRes.json()).data;
    expect(created).toMatchObject({
      slug: 'customstreamer',
      name: 'CustomStreamer',
      email: 'customstreamer@example.com',
    });
    expect(created.user_id).toBeGreaterThan(99999);

    const channelRes = await fetch(new URL('/public/v1/channels?slug=CustomStreamer', a.http.url));

    expect(channelRes.status).toBe(200);
    expect((await channelRes.json()).data[0]).toMatchObject({
      broadcaster_user_id: created.user_id,
      slug: 'customstreamer',
    });

    const userRes = await fetch(new URL(`/public/v1/users?id=${created.user_id}`, a.http.url));

    expect(userRes.status).toBe(200);
    expect((await userRes.json()).data[0]).toMatchObject({
      user_id: created.user_id,
      name: 'CustomStreamer',
    });

    const duplicateSlug = await fetch(new URL('/admin/kick/users', a.admin.url), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ slug: 'customstreamer' }),
    });

    expect(duplicateSlug.status).toBe(409);

    const duplicateId = await fetch(new URL('/admin/kick/users', a.admin.url), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ slug: 'another', user_id: created.user_id }),
    });

    expect(duplicateId.status).toBe(409);

    const invalidSlug = await fetch(new URL('/admin/kick/users', a.admin.url), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ slug: 'bad slug!' }),
    });

    expect(invalidSlug.status).toBe(400);

    const deleteDefault = await fetch(new URL('/admin/kick/users/delete', a.admin.url), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ user_id: 12345 }),
    });

    expect(deleteDefault.status).toBe(400);

    const deleteRes = await fetch(new URL('/admin/kick/users/delete', a.admin.url), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ user_id: created.user_id }),
    });

    expect(deleteRes.status).toBe(200);

    const afterDelete = await fetch(new URL('/public/v1/channels?slug=customstreamer', a.http.url));

    expect(afterDelete.status).toBe(404);
  });
});
