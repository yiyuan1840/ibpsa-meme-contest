// Meme contest API. Images, titles and votes live in one D1 database.
//
//   GET    /memes?voter=<id>     list memes with vote counts
//   POST   /memes                upload (multipart: title, author, image)
//   GET    /img/<id>             image bytes
//   POST   /memes/<id>/vote      { voter, on } add or remove a vote
//   DELETE /memes/<id>           remove a meme (Authorization: Bearer ADMIN_KEY)

const MAX_BYTES = 4_000_000;      // per image, after the page has shrunk it
const CHUNK = 1_000_000;          // D1 rows hold at most 2 MB
const UPLOADS_PER_IP_PER_DAY = 10;
const VOTES_PER_IP_PER_MEME = 25; // one office network can still vote together
const MAX_MEMES = 1000;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Max-Age": "86400",
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS },
  });

const fail = (status, error) => json({ error }, status);

// Uploads are untrusted: the type comes from the file's first bytes, never from the browser.
function sniff(b) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "image/gif";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
      b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return null;
}

async function ipHash(req) {
  const ip = req.headers.get("CF-Connecting-IP") || "local";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("meme:" + ip));
  return [...new Uint8Array(digest).slice(0, 8)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

const clean = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const isVoter = (v) => typeof v === "string" && /^[0-9a-f-]{36}$/.test(v);

async function listMemes(req, env) {
  const voter = new URL(req.url).searchParams.get("voter") || "";
  const { results } = await env.DB.prepare(
    `SELECT m.id, m.title, m.author, m.created_at,
            (SELECT COUNT(*) FROM votes v WHERE v.meme_id = m.id) AS votes,
            EXISTS (SELECT 1 FROM votes v WHERE v.meme_id = m.id AND v.voter = ?) AS voted
     FROM memes m ORDER BY m.id`
  ).bind(voter).all();
  return json({
    closed: env.CLOSED === "true",
    memes: results.map((m) => ({ ...m, voted: !!m.voted, image: `/img/${m.id}` })),
  });
}

async function upload(req, env) {
  if (env.CLOSED === "true") return fail(403, "The contest is closed.");
  if (Number(req.headers.get("Content-Length")) > MAX_BYTES + 100_000) return fail(413, "Image is too large (max 4 MB).");

  let form;
  try { form = await req.formData(); } catch { return fail(400, "Bad upload."); }
  const title = clean(form.get("title"), 120);
  const author = clean(form.get("author"), 60) || "anonymous";
  const file = form.get("image");
  if (!title) return fail(400, "Please add a title.");
  if (!file || typeof file === "string") return fail(400, "Please choose an image.");
  if (file.size > MAX_BYTES) return fail(413, "Image is too large (max 4 MB).");

  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniff(bytes);
  if (!type) return fail(415, "Only JPEG, PNG, GIF and WebP images are accepted.");

  const ip = await ipHash(req);
  const now = Date.now();
  const counts = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM memes) AS total,
            (SELECT COUNT(*) FROM memes WHERE ip = ? AND created_at > ?) AS recent`
  ).bind(ip, now - 86_400_000).first();
  if (counts.total >= MAX_MEMES) return fail(403, "The gallery is full.");
  if (counts.recent >= UPLOADS_PER_IP_PER_DAY) return fail(429, "Too many uploads from this network today. Try again tomorrow.");

  const row = await env.DB.prepare(
    "INSERT INTO memes (title, author, type, size, ip, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id"
  ).bind(title, author, type, bytes.length, ip, now).first();

  try {
    for (let i = 0; i * CHUNK < bytes.length; i++) {
      const piece = bytes.slice(i * CHUNK, (i + 1) * CHUNK);
      await env.DB.prepare("INSERT INTO chunks (meme_id, idx, data) VALUES (?, ?, ?)")
        .bind(row.id, i, piece.buffer).run();
    }
  } catch (e) {
    await remove(env, row.id);
    throw e;
  }
  return json({ id: row.id, title, author, created_at: now, votes: 0, voted: false, image: `/img/${row.id}` }, 201);
}

async function image(req, env, ctx, id) {
  const cached = await caches.default.match(req);
  if (cached) return cached;

  const meme = await env.DB.prepare("SELECT type, size FROM memes WHERE id = ?").bind(id).first();
  if (!meme) return fail(404, "Not found.");
  const bytes = new Uint8Array(meme.size);
  for (let i = 0; i * CHUNK < meme.size; i++) {
    const row = await env.DB.prepare("SELECT data FROM chunks WHERE meme_id = ? AND idx = ?").bind(id, i).first();
    if (!row) return fail(404, "Not found.");
    bytes.set(new Uint8Array(row.data), i * CHUNK);
  }
  const res = new Response(bytes, {
    headers: {
      "Content-Type": meme.type,
      "Cache-Control": "public, max-age=86400",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
      ...CORS,
    },
  });
  ctx.waitUntil(caches.default.put(req, res.clone()));
  return res;
}

async function vote(req, env, id) {
  if (env.CLOSED === "true") return fail(403, "Voting is closed.");
  const body = await req.json().catch(() => ({}));
  if (!isVoter(body.voter)) return fail(400, "Bad vote.");
  if (!(await env.DB.prepare("SELECT 1 FROM memes WHERE id = ?").bind(id).first())) return fail(404, "Not found.");

  if (body.on === false) {
    await env.DB.prepare("DELETE FROM votes WHERE meme_id = ? AND voter = ?").bind(id, body.voter).run();
  } else {
    const ip = await ipHash(req);
    const sameIp = await env.DB.prepare("SELECT COUNT(*) AS n FROM votes WHERE meme_id = ? AND ip = ? AND voter != ?")
      .bind(id, ip, body.voter).first();
    if (sameIp.n >= VOTES_PER_IP_PER_MEME) return fail(429, "Too many votes for this meme from your network.");
    await env.DB.prepare("INSERT OR IGNORE INTO votes (meme_id, voter, ip) VALUES (?, ?, ?)").bind(id, body.voter, ip).run();
  }
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM votes WHERE meme_id = ?").bind(id).first();
  return json({ votes: n, voted: body.on !== false });
}

function remove(env, id) {
  return env.DB.batch([
    env.DB.prepare("DELETE FROM votes WHERE meme_id = ?").bind(id),
    env.DB.prepare("DELETE FROM chunks WHERE meme_id = ?").bind(id),
    env.DB.prepare("DELETE FROM memes WHERE id = ?").bind(id),
  ]);
}

async function adminDelete(req, env, ctx, id) {
  const key = (req.headers.get("Authorization") || "").replace(/^Bearer /, "");
  if (!env.ADMIN_KEY || key !== env.ADMIN_KEY) return fail(401, "Wrong admin key.");
  await remove(env, id);
  ctx.waitUntil(caches.default.delete(new URL(`/img/${id}`, req.url).toString()));
  return json({ ok: true });
}

async function handle(req, env, ctx) {
  const { pathname } = new URL(req.url);
  const m = req.method;
  if (m === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

  if (pathname === "/memes" && m === "GET") return listMemes(req, env);
  if (pathname === "/memes" && m === "POST") return upload(req, env);

  let match;
  if ((match = pathname.match(/^\/img\/(\d{1,9})$/)) && m === "GET") return image(req, env, ctx, +match[1]);
  if ((match = pathname.match(/^\/memes\/(\d{1,9})\/vote$/)) && m === "POST") return vote(req, env, +match[1]);
  if ((match = pathname.match(/^\/memes\/(\d{1,9})$/)) && m === "DELETE") return adminDelete(req, env, ctx, +match[1]);

  return fail(404, "Not found.");
}

export default {
  async fetch(req, env, ctx) {
    try {
      return await handle(req, env, ctx);
    } catch (e) {
      console.error(e);
      return fail(500, "Something went wrong. Please try again.");
    }
  },
};
