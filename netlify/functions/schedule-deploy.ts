import { getStore } from '@netlify/blobs';
import type { Config } from '@netlify/functions';
import { getTraining } from '../../src/strava.ts';

export const config: Config = { schedule: '@weekly' };

async function updateTraining() {
  const clientId = Netlify.env.get('STRAVA_CLIENT_ID');
  const clientSecret = Netlify.env.get('STRAVA_CLIENT_SECRET');
  const seed = Netlify.env.get('STRAVA_REFRESH_TOKEN');
  if (!clientId || !clientSecret || !seed) return;

  const store = getStore({ name: 'strava', consistency: 'strong' });
  // Blobs span deploy contexts. Only the production function has the original token.
  const digest = await crypto.subtle.digest('SHA-256', Buffer.from(seed));
  const key = await crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
  const stored = await store.get('token', { type: 'arrayBuffer' });
  let refreshToken = seed;
  if (stored) {
    try {
      const iv = stored.slice(0, 12);
      const token = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, stored.slice(12));
      refreshToken = Buffer.from(token).toString();
    } catch {
      // Reauthorizing replaces the seed, so ignore the old encrypted token.
      console.warn('Starting with the configured Strava refresh token.');
    }
  }

  const training = await getTraining({
    clientId,
    clientSecret,
    refreshToken,
    async onRotate(token) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, Buffer.from(token));
      await store.set('token', new Blob([iv, encrypted]));
    },
  });
  if (training) await store.setJSON('totals', training);
}

export default async function scheduleDeploy() {
  const hook = Netlify.env.get('BUILD_HOOK');
  if (!hook) return new Response('Missing build hook', { status: 500 });
  try {
    await updateTraining();
  } catch {
    console.warn('Could not update Strava totals. Continuing the weekly build.');
  }
  try {
    const response = await fetch(hook, { method: 'POST', signal: AbortSignal.timeout(10000) });
    if (response.ok) return new Response(null, { status: 200 });
    console.error(`Build hook returned ${response.status}`);
  } catch {
    // Network exceptions can include the secret hook URL.
    console.error('Could not reach the build hook.');
  }
  return new Response(null, { status: 502 });
}
