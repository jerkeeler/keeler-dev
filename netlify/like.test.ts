import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { getStore, setEnvironmentContext, type SetOptions } from '@netlify/blobs';
import type { Context } from '@netlify/functions';
import like from './functions/like.ts';

function setup(t: TestContext) {
  const env = new Map([
    ['RESEND_API_KEY', 'test-key'],
    ['LIKE_EMAIL_FROM', 'blog@example.org'],
    ['LIKE_EMAIL_TO', 'owner@example.org'],
  ]);
  globalThis.Netlify = { env } as unknown as typeof Netlify;
  setEnvironmentContext({ siteID: 'test', token: 'test' });

  const store = Object.getPrototypeOf(getStore('likes'));
  const counts = new Map<string, number>();
  t.mock.method(store, 'get', async (key: string) => (counts.has(key) ? { count: counts.get(key) } : null));
  t.mock.method(store, 'getWithMetadata', async (key: string) =>
    counts.has(key) ? { data: { count: counts.get(key) }, etag: String(counts.get(key)) } : null
  );
  const write = t.mock.method(
    store,
    'setJSON',
    async (key: string, data: { count: number }, options: SetOptions = {}) => {
      if (options.onlyIfNew && counts.has(key)) return { modified: false };
      if (options.onlyIfMatch && String(counts.get(key)) !== options.onlyIfMatch) return { modified: false };
      counts.set(key, data.count);
      return { modified: true };
    }
  );
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json({ id: 'test-email' }));
  const pending: Promise<unknown>[] = [];
  const context = {
    ip: '192.0.2.1',
    deploy: { context: 'production' },
    waitUntil: (promise: Promise<unknown>) => pending.push(promise),
  } as unknown as Context;

  async function submit(slug = 'intro') {
    const request = new Request('https://keeler.dev/.netlify/functions/like', {
      method: 'POST',
      body: JSON.stringify({ slug }),
    });
    const response = await like(request, context);
    await Promise.all(pending);
    return response;
  }

  return { submit, env, context, send, write };
}

test('email only the first like from each IP on each post', async (t) => {
  const { submit, send, context } = setup(t);
  assert.deepEqual(await (await submit()).json(), { likes: 1, userLikes: 1 });
  assert.deepEqual(await (await submit()).json(), { likes: 2, userLikes: 2 });
  assert.equal(send.mock.callCount(), 1);
  const [url, request] = send.mock.calls[0].arguments;
  assert.equal(url, 'https://api.resend.com/emails');
  assert.equal(new Headers(request?.headers).get('Authorization'), 'Bearer test-key');
  assert.deepEqual(JSON.parse(String(request?.body)), {
    from: 'blog@example.org',
    to: ['owner@example.org'],
    subject: 'New like on intro',
    text: 'https://keeler.dev/posts/intro/\n\nTotal likes: 1',
  });

  await submit('why-blog');
  context.ip = '192.0.2.2';
  await submit();
  assert.equal(send.mock.callCount(), 3);
});

test('concurrent first likes from the same IP send one email', async (t) => {
  const { submit, send } = setup(t);
  const results = await Promise.all([submit(), submit()]);
  assert.deepEqual(
    results.map((r) => r.status),
    [200, 200]
  );
  assert.deepEqual(await (await submit()).json(), { likes: 3, userLikes: 3 });
  assert.equal(send.mock.callCount(), 1);
});

test('a rejected eleventh like leaves the counts unchanged and sends no extra email', async (t) => {
  const { submit, send } = setup(t);
  for (let i = 0; i < 10; i++) await submit();
  const rejected = await submit();
  assert.equal(rejected.status, 429);
  assert.deepEqual(await rejected.json(), { error: 'Like limit reached', likes: 10, userLikes: 10 });
  assert.equal(send.mock.callCount(), 1);
});

test('skip email for previews, missing configuration and invalid slugs', async (t) => {
  const { submit, send, context, env } = setup(t);
  assert.equal((await submit('invalid-post')).status, 400);
  context.deploy.context = 'deploy-preview';
  assert.equal((await submit()).status, 200);
  context.deploy.context = 'production';
  env.delete('RESEND_API_KEY');
  assert.equal((await submit('why-blog')).status, 200);
  assert.equal(send.mock.callCount(), 0);
});

test('stop after three conflicting writes without sending an email', async (t) => {
  const { submit, send, write } = setup(t);
  t.mock.method(console, 'error', () => {});
  write.mock.mockImplementation(async () => ({ modified: false }));
  assert.equal((await submit()).status, 500);
  assert.equal(write.mock.callCount(), 3);
  assert.equal(send.mock.callCount(), 0);
});

test('never send an email if the per-IP write fails', async (t) => {
  const { submit, send, write } = setup(t);
  t.mock.method(console, 'error', () => {});
  write.mock.mockImplementationOnce(async () => {
    throw new Error('write failed');
  }, 1);
  assert.equal((await submit()).status, 500);
  assert.equal(send.mock.callCount(), 0);
});

test('email errors leave the like saved and log a failure', async (t) => {
  const { submit, send } = setup(t);
  const errors = t.mock.method(console, 'error', () => {});
  send.mock.mockImplementationOnce(async () => new Response(null, { status: 429 }));
  send.mock.mockImplementationOnce(async () => {
    throw new Error('network error');
  }, 1);
  assert.equal((await submit()).status, 200);
  assert.equal((await submit('why-blog')).status, 200);
  assert.equal(errors.mock.callCount(), 2);
  assert.deepEqual(await (await submit()).json(), { likes: 2, userLikes: 2 });
  assert.equal(send.mock.callCount(), 2);
});
