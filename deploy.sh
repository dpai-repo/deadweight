#!/usr/bin/env bash
#
# DEADWEIGHT — deploy to a static web root.
#
#   sudo ./deploy.sh                      # deploy current branch to /var/www/html/deadweight/
#   sudo ./deploy.sh --branch m2-clamp    # deploy a milestone branch
#   sudo ./deploy.sh --dev                # also ship dev.html + src/ for module debugging
#   sudo ./deploy.sh --dry-run            # show what would happen, change nothing
#
# The game is a single self-contained index.html with zero runtime dependencies
# and zero external asset references, so "deploying" is a file copy. No service
# to restart, no build step required on the host (the bundle is committed).
#
# Safe to re-run. Keeps the last 5 versions in <dest>/.backups/ for rollback.

set -euo pipefail

# ---------------------------------------------------------------- defaults ---
REPO_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
DEST="/var/www/html/deadweight"
BACKUP_DIR="/var/backups/deadweight"   # outside the docroot — never web-served
BRANCH=""                 # empty = whatever is currently checked out
DEST_OWNER=""             # empty = autodetect (www-data / apache / nginx / root)
WITH_DEV=0
DO_PULL=1
DO_BUILD=1
DO_TEST=1
DRY_RUN=0
FORCE_RESET=0
DO_ROLLBACK=0
KEEP_BACKUPS=5

usage() {
  awk 'NR>1 { if ($0 !~ /^#/) exit; sub(/^# ?/, ""); print }' "${BASH_SOURCE[0]}"
  cat <<'EOF'

Options:
  --branch <name>   Branch to deploy (default: currently checked out)
  --dest <path>     Web root target (default: /var/www/html/deadweight)
  --owner <user>    Owning user for installed files (default: autodetect)
  --dev             Also install dev.html + src/ (raw ES module entry point)
  --no-pull         Skip git fetch/checkout; deploy the working tree as-is
  --no-build        Skip rebuilding index.html from src/
  --no-test         Skip the smoke suite
  --reset           Hard-reset to origin/<branch> instead of fast-forward
                    (DISCARDS local commits/changes on the host checkout)
  --rollback [file] Restore a previous index.html (default: newest backup)
  --list-backups    Show available backups and exit
  --backup-dir <p>  Backup location (default: /var/backups/deadweight)
  --dry-run         Print the plan and exit without touching anything
  -h, --help        This message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --branch)   BRANCH="${2:?--branch needs a value}"; shift 2 ;;
    --dest)     DEST="${2:?--dest needs a value}"; shift 2 ;;
    --owner)    DEST_OWNER="${2:?--owner needs a value}"; shift 2 ;;
    --dev)      WITH_DEV=1; shift ;;
    --no-pull)  DO_PULL=0; shift ;;
    --no-build) DO_BUILD=0; shift ;;
    --no-test)  DO_TEST=0; shift ;;
    --reset)    FORCE_RESET=1; shift ;;
    --backup-dir) BACKUP_DIR="${2:?--backup-dir needs a value}"; shift 2 ;;
    --list-backups) DO_ROLLBACK=2; shift ;;
    --rollback)
      DO_ROLLBACK=1
      if [[ $# -ge 2 && "${2:-}" != --* ]]; then ROLLBACK_FILE="$2"; shift 2; else ROLLBACK_FILE=""; shift; fi ;;
    --dry-run)  DRY_RUN=1; shift ;;
    -h|--help)  usage; exit 0 ;;
    *) echo "unknown option: $1" >&2; usage >&2; exit 1 ;;
  esac
done

# ------------------------------------------------------------------ output ---
if [[ -t 1 ]]; then
  C_DIM=$'\033[2m'; C_CYAN=$'\033[36m'; C_GREEN=$'\033[32m'
  C_AMBER=$'\033[33m'; C_RED=$'\033[31m'; C_OFF=$'\033[0m'
else
  C_DIM=""; C_CYAN=""; C_GREEN=""; C_AMBER=""; C_RED=""; C_OFF=""
fi
step() { printf '%s==>%s %s\n' "$C_CYAN" "$C_OFF" "$*"; }
info() { printf '    %s%s%s\n' "$C_DIM" "$*" "$C_OFF"; }
ok()   { printf '%s  ok%s %s\n' "$C_GREEN" "$C_OFF" "$*"; }
warn() { printf '%swarn%s %s\n' "$C_AMBER" "$C_OFF" "$*" >&2; }
die()  { printf '%sFAIL%s %s\n' "$C_RED" "$C_OFF" "$*" >&2; exit 1; }

# ------------------------------------------------------- privilege handling ---
# Git and the build run as the *repo owner*, not root, so a sudo deploy never
# leaves root-owned files in your checkout. Only the install step needs root.
REPO_OWNER="$(stat -c '%U' "$REPO_DIR" 2>/dev/null || stat -f '%Su' "$REPO_DIR")"
AS_OWNER=()
if [[ $EUID -eq 0 && "$REPO_OWNER" != "root" ]]; then
  if command -v runuser >/dev/null 2>&1; then
    AS_OWNER=(runuser -u "$REPO_OWNER" --)
  elif command -v sudo >/dev/null 2>&1; then
    AS_OWNER=(sudo -u "$REPO_OWNER" --)
  else
    warn "cannot drop privileges to '$REPO_OWNER'; git/build will run as root"
  fi
fi

# safe.directory: root reading a user-owned checkout trips git's ownership guard
git_repo() { "${AS_OWNER[@]}" git -C "$REPO_DIR" -c safe.directory="$REPO_DIR" "$@"; }
run_repo() { (cd "$REPO_DIR" && "${AS_OWNER[@]}" "$@"); }

[[ -d "$REPO_DIR/.git" ]] || die "$REPO_DIR is not a git checkout"

if [[ $EUID -ne 0 && $DRY_RUN -eq 0 ]]; then
  warn "not running as root — writing to $DEST may fail. Use: sudo $0 $*"
fi

# -------------------------------------------------------------- owner pick ---
resolve_owner() {
  [[ -n "$DEST_OWNER" ]] && return
  for cand in www-data apache nginx; do
    if id "$cand" >/dev/null 2>&1; then DEST_OWNER="$cand"; return; fi
  done
  DEST_OWNER="root"
}

# ------------------------------------------------------ rollback / listing ---
if [[ $DO_ROLLBACK -ne 0 ]]; then
  shopt -s nullglob
  backups=("$BACKUP_DIR"/index-*.html)
  shopt -u nullglob
  if [[ ${#backups[@]} -eq 0 ]]; then
    die "no backups in $BACKUP_DIR"
  fi
  # newest first
  mapfile -t backups < <(ls -1t "${backups[@]}")
  if [[ $DO_ROLLBACK -eq 2 ]]; then
    step "Backups in $BACKUP_DIR (newest first)"
    for b in "${backups[@]}"; do
      printf '    %s  %s bytes  %s\n' "$(basename "$b")" "$(wc -c < "$b")" "$(date -u -r "$b" +%Y-%m-%dT%H:%M:%SZ)"
    done
    exit 0
  fi
  target="${ROLLBACK_FILE:-${backups[0]}}"
  [[ "$target" == /* ]] || target="$BACKUP_DIR/$target"
  [[ -s "$target" ]] || die "backup not found: $target"
  step "Rolling back to $(basename "$target")"
  [[ -d "$DEST" ]] || die "$DEST does not exist"
  cp -p "$target" "$DEST/index.html"
  if [[ -f "$target.meta" ]]; then
    cp -p "$target.meta" "$DEST/VERSION.txt"
    chmod 644 "$DEST/VERSION.txt"
  fi
  resolve_owner
  if [[ $EUID -eq 0 ]]; then
    chown "$DEST_OWNER:$DEST_OWNER" "$DEST/index.html" 2>/dev/null || true
    [[ -f "$DEST/VERSION.txt" ]] && chown "$DEST_OWNER:$DEST_OWNER" "$DEST/VERSION.txt" 2>/dev/null || true
  fi
  chmod 644 "$DEST/index.html"
  printf '%sRolled back.%s %s (%s bytes)\n' "$C_GREEN" "$C_OFF" "$DEST/index.html" "$(wc -c < "$DEST/index.html")"
  [[ -f "$target.meta" ]] && info "now serving $(head -n1 "$target.meta") — $(sed -n '2p' "$target.meta")"
  exit 0
fi

# ------------------------------------------------------------------- sync ----
if [[ $DO_PULL -eq 1 && $DRY_RUN -eq 0 ]]; then
  step "Syncing from origin"
  git_repo remote get-url origin >/dev/null 2>&1 || die "no 'origin' remote configured"
  git_repo fetch --prune origin
  if [[ -n "$BRANCH" ]]; then
    git_repo rev-parse --verify --quiet "origin/$BRANCH" >/dev/null \
      || die "origin/$BRANCH does not exist"
    current="$(git_repo rev-parse --abbrev-ref HEAD)"
    if [[ "$current" != "$BRANCH" ]]; then
      git_repo checkout "$BRANCH" 2>/dev/null || git_repo checkout -b "$BRANCH" "origin/$BRANCH"
    fi
  else
    BRANCH="$(git_repo rev-parse --abbrev-ref HEAD)"
  fi
  if [[ $FORCE_RESET -eq 1 ]]; then
    git_repo reset --hard "origin/$BRANCH"
  else
    git_repo merge --ff-only "origin/$BRANCH" \
      || die "cannot fast-forward $BRANCH (host has local commits/changes). Re-run with --reset to discard them, or --no-pull to deploy as-is."
  fi
  ok "on $BRANCH @ $(git_repo rev-parse --short HEAD)"
else
  BRANCH="${BRANCH:-$(git_repo rev-parse --abbrev-ref HEAD)}"
  if [[ $DRY_RUN -eq 1 ]]; then
    step "Dry run — would sync origin/$BRANCH"
  else
    step "Using working tree as-is (--no-pull)"
  fi
  info "$BRANCH @ $(git_repo rev-parse --short HEAD)"
  if [[ $DRY_RUN -eq 0 && -n "$(git_repo status --porcelain)" ]]; then
    warn "working tree has uncommitted changes — those will be deployed"
  fi
fi

COMMIT="$(git_repo rev-parse --short HEAD)"
SUBJECT="$(git_repo log -1 --pretty=%s)"

# ------------------------------------------------------------------ build ----
# The tooling (build.mjs / smoke.mjs) needs Node >= 18: smoke.mjs uses top-level
# await, which Node 12 rejects at parse time. A too-old Node must NOT abort the
# deploy — the committed bundle is the deliverable and needs no build at all.
NODE_MIN=18
HAVE_NODE=0
NODE_VER=""
if command -v node >/dev/null 2>&1; then
  NODE_VER="$(run_repo node --version 2>/dev/null || true)"
  major="$(printf '%s' "$NODE_VER" | sed 's/^v//; s/\..*//')"
  if [[ "$major" =~ ^[0-9]+$ ]] && (( major >= NODE_MIN )); then
    HAVE_NODE=1
  fi
fi

if [[ $DRY_RUN -eq 0 ]]; then
  if [[ $HAVE_NODE -eq 1 ]]; then
    info "node $NODE_VER"
  elif [[ -n "$NODE_VER" ]]; then
    warn "node $NODE_VER is too old (need >= $NODE_MIN) — skipping build and tests"
    warn "deploying the committed index.html, which is prebuilt and needs no Node"
    warn "to enable them: install Node 20 (e.g. via NodeSource or nvm), or use --no-build --no-test"
  else
    warn "node not found — deploying the committed index.html (no rebuild, no tests)"
  fi
fi

if [[ $DO_BUILD -eq 1 && $DRY_RUN -eq 0 ]]; then
  if [[ $HAVE_NODE -eq 1 ]]; then
    step "Rebuilding bundle from src/"
    run_repo node build.mjs
    if [[ -n "$(git_repo status --porcelain -- index.html)" ]]; then
      warn "committed index.html was stale; rebuilt version is being deployed"
      warn "commit the regenerated bundle in the repo to keep CI green"
    fi
  else
    info "build skipped — committed bundle is already up to date"
  fi
fi

[[ -s "$REPO_DIR/index.html" ]] || die "index.html missing or empty"

# ------------------------------------------------------------------- test ----
if [[ $DO_TEST -eq 1 && $DRY_RUN -eq 0 ]]; then
  if [[ $HAVE_NODE -eq 1 ]]; then
    step "Running smoke suite"
    # A test failure should stop the deploy, but must not hide the reason:
    # capture output, show the tail, and dump the full log on failure.
    tlog="$(mktemp)"
    for mode in "" "MODULES=1"; do
      if ! run_repo env $mode node smoke.mjs > "$tlog" 2>&1; then
        printf '%s\n' "--- smoke output ${mode:+($mode)} ---"
        cat "$tlog"
        rm -f -- "$tlog"
        die "smoke suite failed — nothing installed. Fix the failure or re-run with --no-test."
      fi
      tail -n 2 "$tlog"
    done
    rm -f -- "$tlog"
    ok "smoke suite passed (bundle + modules)"
  else
    info "tests skipped — run them on a machine with Node >= $NODE_MIN, or trust CI"
  fi
fi

# ------------------------------------------------------------------ payload ---
# index.html is fully self-contained: no external src/href, no asset directory.
PAYLOAD=("index.html" "LICENSE" "README.md")
if [[ $WITH_DEV -eq 1 ]]; then
  PAYLOAD+=("dev.html")
fi

step "Plan"
info "source   $REPO_DIR ($BRANCH @ $COMMIT)"
info "target   $DEST"
info "backups  $BACKUP_DIR (keep $KEEP_BACKUPS)"
info "files    ${PAYLOAD[*]}$([[ $WITH_DEV -eq 1 ]] && printf ' + src/*.js')"
info "owner    ${DEST_OWNER:-<autodetect>}"

if [[ $DRY_RUN -eq 1 ]]; then
  step "Dry run — nothing written"
  exit 0
fi

# ----------------------------------------------------------------- install ---
step "Installing to $DEST"
mkdir -p "$DEST"

# Back up the outgoing version so a bad deploy is one command away from undone.
# Kept OUTSIDE the docroot so old builds are never publicly served.
if [[ -f "$DEST/index.html" ]]; then
  mkdir -p "$BACKUP_DIR"
  chmod 750 "$BACKUP_DIR" 2>/dev/null || true
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  prev="$(head -n1 "$DEST/VERSION.txt" 2>/dev/null | tr -dc 'A-Za-z0-9._-' || true)"
  backup="$BACKUP_DIR/index-${stamp}-${prev:-unknown}.html"
  # same-second redeploys must not clobber an earlier backup
  n=1
  while [[ -e "$backup" ]]; do
    backup="$BACKUP_DIR/index-${stamp}-${prev:-unknown}-$n.html"; n=$((n+1))
  done
  # plain cp (not -p): the backup's mtime must be *backup time*, or the
  # newest-first ordering used by --rollback / rotation is meaningless.
  cp "$DEST/index.html" "$backup"
  [[ -f "$DEST/VERSION.txt" ]] && cp "$DEST/VERSION.txt" "$backup.meta"
  # keep the N most recent
  ls -1t "$BACKUP_DIR"/index-*.html 2>/dev/null | tail -n +$((KEEP_BACKUPS+1)) | while read -r old; do
    rm -f -- "$old" "$old.meta"
  done
  ok "previous version backed up to $backup"
fi

# Stage first, then move into place — avoids serving a half-copied bundle.
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/deadweight-deploy.XXXXXX")"
trap 'rm -rf -- "$STAGE"' EXIT

for f in "${PAYLOAD[@]}"; do
  [[ -e "$REPO_DIR/$f" ]] || die "payload file missing: $f"
  cp -p "$REPO_DIR/$f" "$STAGE/$f"
done
if [[ $WITH_DEV -eq 1 ]]; then
  mkdir -p "$STAGE/src"
  cp -p "$REPO_DIR"/src/*.js "$STAGE/src/"
fi

cat > "$STAGE/VERSION.txt" <<EOF
$COMMIT
branch:  $BRANCH
subject: $SUBJECT
deployed: $(date -u +%Y-%m-%dT%H:%M:%SZ)
mode:    $([[ $WITH_DEV -eq 1 ]] && echo 'bundle + dev modules' || echo 'bundle only')
EOF

# Remove stale dev modules if switching from --dev back to bundle-only.
if [[ $WITH_DEV -eq 0 && -d "$DEST/src" ]]; then
  rm -rf -- "$DEST/src" "$DEST/dev.html"
  info "removed previously installed dev modules"
fi

cp -Rp "$STAGE"/. "$DEST"/

# -------------------------------------------------------------- permissions ---
if [[ -z "$DEST_OWNER" ]]; then
  resolve_owner
fi

if [[ $EUID -eq 0 ]]; then
  chown -R "$DEST_OWNER:$DEST_OWNER" "$DEST" 2>/dev/null \
    || chown -R "$DEST_OWNER" "$DEST" 2>/dev/null \
    || warn "could not chown to $DEST_OWNER"
fi
find "$DEST" -type d -exec chmod 755 {} +
find "$DEST" -type f -exec chmod 644 {} +
ok "owned by $DEST_OWNER, dirs 755 / files 644"

# SELinux: a copied-in file can carry the wrong label and get denied by httpd.
if command -v restorecon >/dev/null 2>&1 && command -v getenforce >/dev/null 2>&1; then
  if [[ "$(getenforce 2>/dev/null || echo Disabled)" != "Disabled" ]]; then
    restorecon -R "$DEST" 2>/dev/null && ok "SELinux contexts restored" || true
  fi
fi

# ------------------------------------------------------------------ verify ---
step "Verifying"
[[ -s "$DEST/index.html" ]] || die "installed index.html is missing or empty"
src_size="$(wc -c < "$REPO_DIR/index.html")"
dst_size="$(wc -c < "$DEST/index.html")"
[[ "$src_size" == "$dst_size" ]] || die "size mismatch: src $src_size vs dest $dst_size"
if command -v sha256sum >/dev/null 2>&1; then
  a="$(sha256sum "$REPO_DIR/index.html" | cut -d' ' -f1)"
  b="$(sha256sum "$DEST/index.html"   | cut -d' ' -f1)"
  [[ "$a" == "$b" ]] || die "checksum mismatch after copy"
  ok "sha256 ${a:0:16}…  ($dst_size bytes)"
else
  ok "$dst_size bytes"
fi

# Best-effort HTTP probe; a static host may not be running yet, so never fatal.
probe_url="http://127.0.0.1/deadweight/index.html"
if command -v curl >/dev/null 2>&1; then
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$probe_url" || echo 000)"
  case "$code" in
    200) ok "HTTP 200 at $probe_url" ;;
    000) info "no local web server answering — probe skipped" ;;
    *)   warn "HTTP $code at $probe_url — check your web server config" ;;
  esac
fi

printf '\n%sDeployed.%s %s @ %s\n' "$C_GREEN" "$C_OFF" "$BRANCH" "$COMMIT"
printf '  %s\n' "$DEST/index.html"
printf '  open: http://<your-host>/deadweight/\n'
if [[ $WITH_DEV -eq 1 ]]; then
  printf '  dev:  http://<your-host>/deadweight/dev.html\n'
fi
printf '  rollback: sudo %s/deploy.sh --rollback        (or --list-backups)\n' "$REPO_DIR"
