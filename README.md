# IBPSA-USA Wisconsin Chapter Meme Contest

A one-page contest site that runs entirely on GitHub: GitHub Pages serves the site, GitHub Issues take the submissions, and 👍 reactions are the votes.

## How it works

- **Submit**: the "Submit a meme" button opens an issue form. The participant adds a title, drags in an image, and submits.
- **Vote**: each meme's "Vote" button opens its issue. A 👍 reaction is one vote. GitHub allows one 👍 per account per meme.
- **Gallery**: the `Sync memes` workflow copies each submitted image into `memes/` and writes `memes.json`. The page reads that file, then refreshes vote counts live from the GitHub API.

Participants need a free GitHub account to submit or vote. Viewing needs nothing.

## One-time setup

1. Create a **public** GitHub repository and push these files to the `main` branch.
2. Repository **Settings → Pages**: set Source to "Deploy from a branch", branch `main`, folder `/ (root)`.
3. Repository **Settings → Actions → General → Workflow permissions**: choose "Read and write permissions".
4. Open the **Actions** tab and run "Sync memes" once (it creates the `meme` label).

The site is then live at `https://<owner>.github.io/<repo>/`. With a custom domain, set `REPO` at the top of the script in `index.html`.

## Running the contest

- **Remove a meme**: close its issue. It leaves the gallery on the next sync.
- **Pick the winner**: sort by "Most votes" on the site. Only 👍 reactions count.
- **Close voting**: lock each issue (or take a screenshot of the standings at the deadline).
- **Next year**: close all issues, or start a fresh repository from this one.

Votes on the page are live when the GitHub API is reachable. If many people share one network and hit the API's anonymous limit (60 requests per hour per IP address), the page falls back to the snapshot, which updates about every 10 minutes.
