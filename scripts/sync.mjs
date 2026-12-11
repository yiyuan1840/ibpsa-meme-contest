// Builds memes.json and memes/<issue#>.<ext> from open issues labeled "meme".
// Run by .github/workflows/sync.yml. Issue content is untrusted: we only ever
// download from GitHub's own attachment hosts and only keep real image types.
import { mkdir, readdir, readFile, writeFile, unlink } from "node:fs/promises";

const repo = process.env.GITHUB_REPOSITORY;
const token = process.env.GITHUB_TOKEN;
const LABEL = "meme";
const MAX_BYTES = 15 * 1024 * 1024;
const EXT = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };

const api = (path, init = {}) =>
  fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...init.headers,
    },
  });

function imageUrl(body) {
  const m = (body || "").match(/!\[[^\]]*\]\((https:\/\/[^\s)]+)\)|<img[^>]+src="(https:\/\/[^"]+)"/);
  if (!m) return null;
  try {
    const u = new URL(m[1] || m[2]);
    const ok =
      (u.hostname === "github.com" && u.pathname.startsWith("/user-attachments/assets/")) ||
      u.hostname.endsWith(".githubusercontent.com");
    return ok ? u.href : null;
  } catch {
    return null;
  }
}

function displayName(issue) {
  const m = (issue.body || "").match(/### Your name[^\n]*\n+([^\n]+)/);
  const name = m && m[1].trim();
  return name && name !== "_No response_" ? name.slice(0, 80) : issue.user.login;
}

async function download(url) {
  for (const headers of [{}, { Authorization: `Bearer ${token}` }]) {
    const r = await fetch(url, { headers });
    if (!r.ok) continue;
    const ext = EXT[(r.headers.get("content-type") || "").split(";")[0].trim()];
    if (!ext) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > MAX_BYTES) return null;
    return { ext, buf };
  }
  return null;
}

// Make sure the label exists so the issue form can apply it (422 = already there).
await api(`/repos/${repo}/labels`, {
  method: "POST",
  body: JSON.stringify({ name: LABEL, color: "fbca04", description: "Meme contest submission" }),
});

const issues = [];
for (let page = 1; ; page++) {
  const r = await api(`/repos/${repo}/issues?labels=${LABEL}&state=open&per_page=100&page=${page}`);
  if (!r.ok) throw new Error(`GitHub API ${r.status}: ${await r.text()}`);
  const batch = await r.json();
  issues.push(...batch.filter((i) => !i.pull_request));
  if (batch.length < 100) break;
}

await mkdir("memes", { recursive: true });
let previous = [];
try {
  previous = JSON.parse(await readFile("memes.json", "utf8"));
} catch {}
const prevByNumber = new Map(previous.map((m) => [m.number, m]));
const onDisk = new Set(await readdir("memes"));

const out = [];
const keep = new Set([".gitkeep"]);
for (const issue of issues) {
  const src = imageUrl(issue.body);
  if (!src) continue;

  const prev = prevByNumber.get(issue.number);
  let image = null;
  if (prev && prev.src === src && prev.image.startsWith("memes/") && onDisk.has(prev.image.slice(6))) {
    image = prev.image;
  } else {
    const file = await download(src).catch(() => null);
    if (file) {
      image = `memes/${issue.number}.${file.ext}`;
      await writeFile(image, file.buf);
    } else {
      console.warn(`#${issue.number}: could not copy image, linking to the original`);
      image = src;
    }
  }
  if (image.startsWith("memes/")) keep.add(image.slice(6));

  out.push({
    number: issue.number,
    title: issue.title.replace(/^\s*\[meme\]\s*/i, "").slice(0, 200) || "Untitled",
    author: displayName(issue),
    image,
    src,
    votes: issue.reactions?.["+1"] ?? 0,
  });
}

// Closed or deleted submissions: remove their images.
for (const f of onDisk) if (!keep.has(f)) await unlink(`memes/${f}`);

out.sort((a, b) => a.number - b.number);
await writeFile("memes.json", JSON.stringify(out, null, 2) + "\n");
console.log(`Synced ${out.length} memes`);
