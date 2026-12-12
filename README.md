# IBPSA-USA Wisconsin Chapter Meme Contest

A one-page contest site where anyone can submit a meme and vote, with no account of any kind.

## How it works

- **The page** (`index.html`) is served by GitHub Pages.
- **The API** (`worker/`) is a small Cloudflare Worker. It stores images, titles and votes in one Cloudflare D1 database. Both are free at this scale.
- **Submit**: the "Submit a meme" button opens a form on the page. The meme appears in the gallery right away.
- **Vote**: each meme has a "Vote" button. Clicking it again takes the vote back.

Because there are no accounts, "one vote per person" is enforced per browser: each browser gets a random id, and one id has one vote per meme. Someone determined can vote again from another browser or device. As a backstop, one network (IP address) can give a meme at most 25 votes.

## One-time setup

You need a free [Cloudflare account](https://dash.cloudflare.com/sign-up) and Node.js.

```sh
cd worker
npm install
npx wrangler login
npx wrangler d1 create meme-contest
```

The last command prints a `database_id`. Paste it into `worker/wrangler.toml` in place of `REPLACE_WITH_DATABASE_ID`. Then:

```sh
npx wrangler d1 execute meme-contest --remote --file=schema.sql
npx wrangler secret put ADMIN_KEY
npx wrangler deploy
```

`secret put` asks for a value: choose a long password. You need it to delete memes. `deploy` prints the Worker's address, like `https://ibpsa-meme-contest.<your-name>.workers.dev`.

Last, set that address as `API` at the top of the script in `index.html`, then commit and push. In the repository's **Settings → Pages**, the source stays "Deploy from a branch", branch `main`, folder `/ (root)`.

## Running the contest

- **Remove a meme**: open the site with `#admin` at the end of the address, enter the admin key, and click "delete" on the meme. Memes go live without review, so look at the gallery now and then.
- **Pick the winner**: sort by "Most votes".
- **Close the contest**: set `CLOSED = "true"` in `worker/wrangler.toml` and run `npx wrangler deploy`. The gallery stays visible; submitting and voting stop.
- **Next year**: empty the database with
  `npx wrangler d1 execute meme-contest --remote --command "DELETE FROM votes; DELETE FROM chunks; DELETE FROM memes;"`

## Limits

- Images: JPEG, PNG, GIF or WebP, up to 4 MB. The page shrinks large photos before upload; GIFs go up as they are.
- 10 uploads per network per day, 1000 memes in total. These numbers are at the top of `worker/src/index.js`.

## Local testing

```sh
cd worker
npx wrangler d1 execute meme-contest --local --file=schema.sql
npx wrangler dev
```

Then open `index.html` in a browser. With `API` empty, a page opened from `localhost` or from a file uses `http://localhost:8787`.
