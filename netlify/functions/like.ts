import { getStore, type Store } from '@netlify/blobs';
import { createHash } from 'node:crypto';
import type { Context } from '@netlify/functions';
import validSlugs from './valid-slugs.json' with { type: 'json' };

const STORE_NAME = 'likes';
const MAX_LIKES_PER_IP = 10;

type Counter = { data: { count: number }; etag?: string };

async function incrementCount(store: Store, key: string, current?: Counter | null) {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (current === undefined) current = await store.getWithMetadata(key, { type: 'json' });

    const count = (current?.data.count ?? 0) + 1;
    const condition = current ? { onlyIfMatch: current.etag } : { onlyIfNew: true };
    const { modified } = await store.setJSON(key, { count }, condition);
    if (modified) return count;

    // Another request won the write. Read its count before retrying.
    current = undefined;
  }

  throw new Error('Like counter update conflicted three times');
}

async function sendLikeEmail(slug: string, total: number) {
  const apiKey = Netlify.env.get('RESEND_API_KEY');
  const from = Netlify.env.get('LIKE_EMAIL_FROM');
  const to = Netlify.env.get('LIKE_EMAIL_TO');
  if (!apiKey || !from || !to) return;

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from,
        to: [to],
        subject: `New like on ${slug}`,
        text: `https://keeler.dev/posts/${slug}/\n\nTotal likes: ${total}`,
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) console.error(`Like email failed for "${slug}": Resend returned ${response.status}`);
  } catch {
    console.error(`Like email failed for "${slug}": could not reach Resend`);
  }
}

export default async (request: Request, context: Context) => {
  if (request.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  let slug: string;
  try {
    const body = await request.json();
    slug = body.slug;
  } catch {
    return new Response(JSON.stringify({ error: 'slug is required' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (!slug) {
    return new Response(JSON.stringify({ error: 'slug is required' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (!validSlugs.includes(slug)) {
    console.warn(`Invalid slug requested: "${slug}"`);
    return new Response(JSON.stringify({ error: 'Invalid slug' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const hashedIp = createHash('sha256')
    .update(context.ip ?? 'unknown')
    .digest('hex');
  const store = getStore({ name: STORE_NAME, consistency: 'strong' });

  try {
    const ipKey = `ip:${slug}:${hashedIp}`;
    const ipData = await store.getWithMetadata(ipKey, { type: 'json' });
    if (ipData && ipData.data.count >= MAX_LIKES_PER_IP) {
      console.log(`Rate limit hit for slug="${slug}"`);

      const totalData = (await store.get(`count:${slug}`, { type: 'json' })) as { count: number } | null;
      return new Response(
        JSON.stringify({ error: 'Like limit reached', likes: totalData?.count ?? 0, userLikes: MAX_LIKES_PER_IP }),
        {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }

    const newTotal = await incrementCount(store, `count:${slug}`);
    const userLikes = await incrementCount(store, ipKey, ipData);
    if (userLikes === 1 && context.deploy.context === 'production') {
      context.waitUntil(sendLikeEmail(slug, newTotal));
    }

    console.log(`Like recorded for slug="${slug}" total=${newTotal}`);

    return new Response(JSON.stringify({ likes: newTotal, userLikes }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err) {
    console.error(`Failed to save like for slug="${slug}"`, err);
    return new Response(JSON.stringify({ error: 'Failed to save like, please try again' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};
