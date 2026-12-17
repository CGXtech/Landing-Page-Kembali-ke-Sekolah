// ============================================================
// SediaSekolah — Click Tracker Worker
// Redirect /go/:id  →  Shopee affiliate
// Kira total + unique click per butang
// ============================================================

const LINKS = {
  '0': 'https://s.shopee.com.my/5AumYTpmgZ',
  '1': 'https://s.shopee.com.my/5qATLTcTHn',
  '2': 'https://s.shopee.com.my/gSNCJVmed',
  '3': 'https://s.shopee.com.my/AKcsiERN2b',
  '4': 'https://s.shopee.com.my/1CgPKE6LY',
  '5': 'https://s.shopee.com.my/5Aumi5sFmH',
};

// Tempoh "seen" — orang sama tak dikira unique lagi dalam tempoh ini
// 180 hari = 180*24*60*60. Tukar ke 86400 kalau nak unique per hari.
const SEEN_TTL = 180 * 24 * 60 * 60;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // Health check
    if (url.pathname === '/' || url.pathname === '') {
      return new Response('OK — SediaSekolah tracker aktif', { status: 200 });
    }

    // /go/0, /go/1, ...
    const m = url.pathname.match(/^\/go\/([^/]+)\/?$/);
    if (m) return handleClick(request, env, ctx, m[1]);

    // /stats?token=...
    if (url.pathname === '/stats') return handleStats(env, url.searchParams);

    return new Response('Not Found', { status: 404 });
  }
};

// ---------- HANDLE CLICK ----------
async function handleClick(request, env, ctx, id) {
  const target = LINKS[id];
  if (!target) return new Response('Pautan tidak dijumpai', { status: 404 });

  const { vid, needsCookie } = await getVisitor(request, env);

  // Kiraan dibuat di latar belakang → redirect tetap laju
  ctx.waitUntil(recordClick(env, id, vid));

  const headers = new Headers();
  headers.set('Location', target);
  headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');

  if (needsCookie) {
    headers.append(
      'Set-Cookie',
      `ss_vid=${vid}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax; Secure`
    );
  }

  return new Response(null, { status: 302, headers });
}

// ---------- KIRAAN ----------
async function recordClick(env, id, vid) {
  try {
    const seenKey = `seen:${id}:${vid}`;
    const already = await env.CLICKS.get(seenKey);
    const isUnique = already === null;

    if (isUnique) {
      await env.CLICKS.put(seenKey, '1', { expirationTtl: SEEN_TTL });
    }

    // TOTAL (setiap tekan)
    const totalKey = `total:${id}`;
    const total = Number((await env.CLICKS.get(totalKey)) || 0) + 1;
    await env.CLICKS.put(totalKey, String(total));

    // UNIQUE (orang sama = 1)
    if (isUnique) {
      const uniqueKey = `unique:${id}`;
      const unique = Number((await env.CLICKS.get(uniqueKey)) || 0) + 1;
      await env.CLICKS.put(uniqueKey, String(unique));
    }
  } catch (err) {
    console.error('recordClick error:', err);
  }
}

// ---------- VISITOR ID ----------
async function getVisitor(request, env) {
  const cookie = request.headers.get('Cookie') || '';
  const m = cookie.match(/(?:^|;\s*)ss_vid=([A-Za-z0-9_-]+)/);
  if (m) return { vid: m[1], needsCookie: false };

  // Fallback: hash IP + User-Agent (stabil untuk orang sama walaupun cookie blocked)
  const ip = request.headers.get('CF-Connecting-IP') || '0.0.0.0';
  const ua = request.headers.get('User-Agent') || 'unknown';
  const salt = env.SALT || 'sediasekolah-default-salt';
  const hash = await sha256Hex(`${ip}|${ua}|${salt}`);

  return { vid: hash.slice(0, 32), needsCookie: true };
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)]
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

// ---------- STATS ----------
async function handleStats(env, params) {
  const token = params.get('token') || '';
  const expected = env.ADMIN_TOKEN || '';

  if (!expected || token !== expected) {
    return new Response('Unauthorized', { status: 401 });
  }

  const out = {};
  for (const id of Object.keys(LINKS)) {
    const total  = Number((await env.CLICKS.get(`total:${id}`)) || 0);
    const unique = Number((await env.CLICKS.get(`unique:${id}`)) || 0);
    out[id] = { total, unique, link: LINKS[id] };
  }

  return new Response(JSON.stringify(out, null, 2), {
    headers: { 'Content-Type': 'application/json; charset=utf-8' }
  });
}