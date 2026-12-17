import course from './course.json';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

const pairKey = (id) => `pair:${id}`;
const int = (v, min, max) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};

// Strokes for one player on one hole: sips (or 1 if downed in one) plus penalties.
function playerStrokes(p, hole) {
  const pen = course.penalties;
  // Gimme: skip or give up on the drink and take par + 3 instead of counting sips.
  return (p.gimme ? hole.par + pen.gimme : p.one ? 1 : p.sips)
    + (p.spill ? pen.spill : 0)
    + (p.loo ? pen.loo : 0)
    + (p.munt ? pen.munt : 0)
    + p.challenge * hole.challenge.step;
}

function cleanPlayer(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const sips = int(raw.sips, 0, 30);
  const challenge = int(raw.challenge ?? 0, 0, 10);
  if (sips === null || challenge === null) return null;
  const one = raw.one === true, gimme = raw.gimme === true;
  if (!one && !gimme && sips === 0) return null; // a player must have logged something
  return { sips, one, gimme, spill: raw.spill === true, loo: raw.loo === true, munt: raw.munt === true, challenge };
}

async function readScores(env) {
  const entries = await Promise.all(
    course.pairs.map(async (p) => [p.id, (await env.SCORES.get(pairKey(p.id), 'json')) || { holes: {} }]),
  );
  return Object.fromEntries(entries);
}

function codeOk(request, env) {
  if (!env.EVENT_CODE) return true; // no code set (local dev)
  const norm = (s) => String(s || '').trim().toLowerCase();
  return norm(request.headers.get('x-event-code')) === norm(env.EVENT_CODE);
}

async function saveScore(request, env) {
  if (!codeOk(request, env)) return json({ error: 'Wrong or missing event code. Scan the QR code again.' }, 401);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Bad JSON' }, 400); }

  const pair = course.pairs.find((p) => p.id === body.pair);
  const holeN = int(body.hole, 1, course.holes.length);
  if (!pair || holeN === null) return json({ error: 'Unknown pair or hole' }, 400);
  const hole = course.holes[holeN - 1];
  if (!Array.isArray(body.players) || body.players.length !== 2) return json({ error: 'Need both players' }, 400);
  const players = body.players.map(cleanPlayer);
  if (players.some((p) => !p)) return json({ error: 'Each player needs at least one sip' }, 400);

  const strokes = players.map((p) => playerStrokes(p, hole));
  const record = {
    players,
    strokes,
    total: strokes[0] + strokes[1],
    note: typeof body.note === 'string' ? body.note.slice(0, 200) : '',
    at: new Date().toISOString(),
  };

  const key = pairKey(pair.id);
  const current = (await env.SCORES.get(key, 'json')) || { holes: {} };
  current.holes[String(holeN)] = record;
  await env.SCORES.put(key, JSON.stringify(current));
  return json({ ok: true, pair: pair.id, hole: holeN, record });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/state' && request.method === 'GET') {
      return json({ course, scores: await readScores(env), needsCode: !!env.EVENT_CODE, now: new Date().toISOString() });
    }
    if (url.pathname === '/api/score' && request.method === 'POST') {
      return saveScore(request, env);
    }
    if (url.pathname.startsWith('/api/')) return json({ error: 'Not found' }, 404);
    // Everything else is a static file from /public.
    return env.ASSETS.fetch(request);
  },
};
