# Deploying DEADWEIGHT

The game is **one self-contained `index.html`** — no runtime dependencies, no
external asset references, no backend. Deploying is a file copy into your web
root. There is no service to restart.

`deploy.sh` handles pulling, rebuilding, testing, installing, and rollback.

---

## First time on the host

```bash
sudo mkdir -p /srv/deadweight
sudo chown "$USER" /srv/deadweight
git clone https://github.com/dpai-repo/deadweight.git /srv/deadweight
cd /srv/deadweight
```

If the repo is private, clone with a PAT that has **Contents: Read** —
`git clone https://<user>:<token>@github.com/dpai-repo/deadweight.git`. The
deploy script reuses whatever credential the checkout already has; it never
asks for or stores a token itself.

Then:

```bash
sudo ./deploy.sh
```

Open `http://<your-host>/deadweight/`.

> Clone the repo **outside** the docroot (e.g. `/srv/deadweight`, not
> `/var/www/html/deadweight`). Otherwise your `.git` directory, sources, and
> tooling become publicly served. The script only copies the payload in.

---

## Everyday use

```bash
cd /srv/deadweight

sudo ./deploy.sh                      # current branch → /var/www/html/deadweight/
sudo ./deploy.sh --branch m2-clamp    # test a milestone branch
sudo ./deploy.sh --dry-run            # print the plan, change nothing
```

Each run:

1. `git fetch` + **fast-forward** to `origin/<branch>` (refuses to clobber local
   host commits — see `--reset`)
2. Rebuilds `index.html` from `src/` if `node` is present
3. Runs the smoke suite on both the bundle and the raw ES module graph
4. Backs up the outgoing `index.html`
5. Stages the payload in a temp dir, then copies it into place
6. Sets ownership + `755` dirs / `644` files, restores SELinux contexts
7. Verifies size **and sha256** against the source, then probes HTTP

Steps 2–3 require **Node >= 18**. If Node is missing or too old they are
skipped with a warning and the deploy still completes — the committed
`index.html` is prebuilt and needs no Node at all. A *genuine* test failure,
by contrast, aborts before anything is installed.

### Node version

`smoke.mjs` uses top-level `await`, which Node 12 rejects at parse time with
`SyntaxError: Unexpected reserved word`. Debian/Ubuntu ship Node 12 in their
default repos, so this is common. Check with:

```bash
node --version
```

If it's below 18, either install a current Node:

```bash
# NodeSource (Debian/Ubuntu)
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs
```

…or just skip the tooling on the host and let CI do the testing:

```bash
sudo ./deploy.sh --no-build --no-test
```

The second option is perfectly safe: CI already ran the full suite on the
exact commit you're deploying, and the bundle is committed to the repo.

---

## What gets installed

| File | Why |
|---|---|
| `index.html` | the whole game |
| `VERSION.txt` | commit, branch, subject, deploy timestamp |
| `LICENSE` | GPLv3 — must travel with the build |
| `README.md` | reference |

With `--dev`, also `dev.html` + `src/*.js`, giving you
`http://<host>/deadweight/dev.html` — the un-bundled ES module entry point,
which is far easier to debug in browser devtools (real filenames, real line
numbers). Switching back to a plain deploy removes those files again.

Check what's live at any time:

```bash
cat /var/www/html/deadweight/VERSION.txt
```

---

## Rollback

Backups live in **`/var/backups/deadweight`**, deliberately *outside* the
docroot so old builds are never publicly reachable. The last 5 are kept.

```bash
sudo ./deploy.sh --list-backups     # newest first, with size + timestamp
sudo ./deploy.sh --rollback         # restore the newest backup
sudo ./deploy.sh --rollback index-20261129T122829Z-4b78335.html
```

Rollback restores `index.html` **and** its matching `VERSION.txt`, so the
version marker never lies about what's being served.

---

## All options

```
--branch <name>    Branch to deploy (default: currently checked out)
--dest <path>      Web root target (default: /var/www/html/deadweight)
--owner <user>     Owning user (default: autodetect www-data / apache / nginx)
--dev              Also install dev.html + src/
--no-pull          Deploy the working tree as-is, no fetch/checkout
--no-build         Skip rebuilding index.html
--no-test          Skip the smoke suite
--reset            Hard-reset to origin/<branch>, DISCARDING host-local changes
--rollback [file]  Restore a previous build (default: newest)
--list-backups     Show available backups and exit
--backup-dir <p>   Backup location (default: /var/backups/deadweight)
--dry-run          Print the plan and exit without touching anything
-h, --help         Usage
```

---

## Notes on sudo

Run it with `sudo`. The script drops back to the **repo owner** for all git and
build operations, so a root deploy never leaves root-owned files in your
checkout (which would break your next `git pull` as a normal user). Only the
install step actually runs as root. It also sets `safe.directory` for the
checkout so git's ownership guard doesn't trip.

If the host checkout has local commits or edits, the fast-forward fails loudly
rather than silently discarding them. Either fix the checkout, use `--reset` to
discard, or `--no-pull` to deploy exactly what's on disk.

---

## Web server config

Any static server works. The one thing worth setting is cache policy, since
`index.html` is replaced in place on every deploy:

**nginx**

```nginx
location /deadweight/ {
    alias /var/www/html/deadweight/;
    index index.html;
    add_header Cache-Control "no-cache, must-revalidate";
}
```

**Apache** — a `.htaccess` in the target dir:

```apache
<Files "index.html">
    Header set Cache-Control "no-cache, must-revalidate"
</Files>
```

Without this you may keep seeing the previous build after a deploy. A hard
refresh (Ctrl+Shift+R) is the quick workaround.

The game needs no special headers — no `SharedArrayBuffer`, no cross-origin
isolation, no WASM. Audio is synthesised at runtime via WebAudio and starts on
first user interaction, as browsers require.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| 403 Forbidden | ownership/permissions — re-run `sudo ./deploy.sh`, or pass `--owner` |
| 404 | web root isn't `/var/www/html` — pass `--dest` |
| old build still showing | browser cache — hard refresh, or set `Cache-Control` above |
| `cannot fast-forward` | host checkout diverged — `--reset` or `--no-pull` |
| `SyntaxError: Unexpected reserved word` in smoke.mjs | Node < 18 — see [Node version](#node-version), or `--no-build --no-test` |
| deploy stops at "Running smoke suite" | a real assertion failed; the log prints which. Nothing was installed |
| `index.html is stale` warning | run `node build.mjs` in the repo and commit it |
| SELinux denial on RHEL/Fedora | handled automatically via `restorecon`; check `ausearch -m avc` |
| blank page | open `dev.html` via `--dev` for readable stack traces |
