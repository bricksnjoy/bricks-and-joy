#!/usr/bin/env bash
# Put the current code live.
#
#   ssh you@your-kvm2
#   cd /srv/bricksandjoy && ./deploy/deploy.sh
#
# Pulls, installs, builds the site, applies any schema changes, restarts the
# API, and checks it actually came back. If the build fails, the old build stays
# where it is and nothing is restarted — the site keeps serving.

set -euo pipefail

APP_DIR="${APP_DIR:-/srv/bricksandjoy}"
SERVICE="${SERVICE:-bricksnjoy-api}"
APP_USER="${APP_USER:-bricksnjoy}"

cd "$APP_DIR"

# Everything that touches the checkout runs as the user that owns it, even when
# this script is started by root — which it is, from cron and from the GitHub
# deploy. Running git as root in a tree owned by somebody else fails outright
# ("detected dubious ownership"), and running npm as root is worse: it succeeds,
# and leaves node_modules and build/ owned by root where the app cannot rewrite
# them next time. Only the restart needs to be root.
as_app() {
	if [ "$(id -un)" = "$APP_USER" ]; then "$@"; else sudo -u "$APP_USER" "$@"; fi
}
as_app_sh() {
	if [ "$(id -un)" = "$APP_USER" ]; then bash -c "$1"; else sudo -u "$APP_USER" bash -c "$1"; fi
}
as_root() {
	if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo "$@"; fi
}

if ! id "$APP_USER" >/dev/null 2>&1; then
	echo "No such user: $APP_USER — set APP_USER if the app runs as somebody else."
	exit 1
fi

# main is what the shop runs, so main is what a deploy builds.
#
# This used to default to whatever branch the checkout happened to be sitting
# on. That was deliberate once — while main was still the old Vercel code, a
# deploy defaulting to main would have replaced the working shop with it. But
# once main became the live branch it turned into a trap: four deploys in a row
# rebuilt the same stale commit and reported success every time, because a
# merged pull request had left the server on main while the new work sat on a
# feature branch. A deploy that builds the wrong code and says "✓ live" is
# worse than one that fails.
#
# Set BRANCH=some-branch to deploy something else on purpose. It has to be
# asked for by name now; it is never inferred.
BRANCH="${BRANCH:-main}"

step() { printf '\n\033[1m▸ %s\033[0m\n' "$1"; }

step "Fetching $BRANCH"
as_app git fetch --quiet origin "$BRANCH"
as_app git checkout --quiet "$BRANCH"
as_app git reset --hard --quiet "origin/$BRANCH"
echo "  now at $(as_app git rev-parse --short HEAD) — $(as_app git log -1 --pretty=%s)"

step "Front-end dependencies"
as_app npm ci --no-audit --no-fund --silent

# ── the crash gate ──────────────────────────────────────────────────────────
# Before the build, because the build does not catch this and shipped it once.
#
# A name used but never defined is a ReferenceError the moment React renders
# that page — and an uncaught render error unmounts the whole tree, so a single
# missing import shows up as the entire back office going blank. That is
# exactly what happened to Order Analysis: `buildVelocity` was called and never
# imported, `react-scripts build` exited 0, and it went live.
#
# Two rules only. Turning on full linting would fail the deploy over unused
# variables and missing alt attributes, which is how a useful gate gets
# switched off again.
step "Checking for names that do not exist"
if ! as_app npm run --silent lint:undef; then
	echo
	echo "  A name above is used but never defined."
	echo "  That is a blank page for whoever opens it, not a style warning —"
	echo "  usually an import that was forgotten when the code moved."
	echo "  Nothing has been built or restarted."
	exit 1
fi
echo "  every name resolves"

step "Building the site"
# Into a scratch directory first. A failed build must not leave a half-written
# build/ behind, because that is what visitors are being served.
#
# Run it at the lowest priority we can give it. This box has two cores and the
# build will happily use both for a couple of minutes; nice and ionice mean the
# API keeps getting the processor and the disk whenever it wants them, so the
# shop stays responsive to anyone using it while a deploy is going out. It
# costs the build a little time and nobody is watching it.
#
# GENERATE_SOURCEMAP=false leaves out the .map files. Those are the translation
# back from the shipped, minified JavaScript to the code we actually wrote —
# every file name, every variable name, every comment. React puts them next to
# the bundle by default, which means anyone could read the whole back office at
# bricksandjoy.com/static/js/….map. No password or key is in there to steal,
# but there is no reason to hand someone a labelled floor plan of the building.
# Nothing is lost by dropping them: they are only read by a browser's developer
# tools, and we debug against the code here, not against the live site.
as_app rm -rf build.new
as_app node scripts/ocr-files.js
as_app nice -n 19 ionice -c 3 env BUILD_PATH=build.new CI=1 GENERATE_SOURCEMAP=false npx react-scripts build
as_app rm -rf build.old
[ -d build ] && as_app mv build build.old
as_app mv build.new build
echo "  built"

step "API dependencies"
as_app_sh 'cd server && npm ci --omit=dev --no-audit --no-fund --silent'

step "Database schema"
# Every statement in schema.sql is idempotent, so this is safe on every deploy
# and is how a new column reaches the live database.
#
# Read the one line we need rather than sourcing the file. server/.env holds
# values like  EMAIL_FROM=Brick's & Joy <orders@…>  — perfectly fine for
# systemd and for dotenv, but sourcing it in a shell would treat the quote and
# the angle brackets as syntax.
DATABASE_URL="$(sed -n 's/^DATABASE_URL=//p' ./server/.env | head -1 | sed 's/^["'"'"']//; s/["'"'"']$//')"
if [ -z "$DATABASE_URL" ]; then
	echo "  DATABASE_URL not found in server/.env — stopping before anything is restarted"
	exit 1
fi
as_app psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f db/schema.sql
echo "  up to date"

step "Web server config"
# deploy/Caddyfile is where the Caddy config is kept and reviewed, but Caddy
# reads /etc/caddy/Caddyfile. Until now that gap was crossed by hand over SSH,
# which is exactly the sort of step that gets skipped — leaving the change
# sitting in git while the live server runs last month's config. A security
# header that only exists in the repository protects nobody.
#
# The order here is the whole point: validate, then copy, then reload. A
# Caddyfile with a mistake in it stops Caddy starting at all, which takes the
# entire site down — so the new file is checked BEFORE it replaces anything,
# and if the check fails nothing is touched and the deploy stops here, with the
# API not yet restarted and the site still serving.
CADDY_SRC="$APP_DIR/deploy/Caddyfile"
CADDY_DST="${CADDY_DST:-/etc/caddy/Caddyfile}"

if ! command -v caddy >/dev/null 2>&1; then
	echo "  caddy is not installed here — skipping"
elif [ ! -f "$CADDY_DST" ]; then
	# Somewhere Caddy is not the front end, or is configured elsewhere. Writing
	# a file it may never read would only be misleading.
	echo "  no $CADDY_DST — skipping"
elif cmp -s "$CADDY_SRC" "$CADDY_DST"; then
	echo "  unchanged"
else
	if ! as_root caddy validate --adapter caddyfile --config "$CADDY_SRC" >/dev/null 2>&1; then
		echo "  the new Caddyfile is NOT valid — the live one has not been touched:"
		as_root caddy validate --adapter caddyfile --config "$CADDY_SRC" 2>&1 | sed 's/^/    /' || true
		exit 1
	fi
	as_root cp "$CADDY_DST" "$CADDY_DST.bak"
	as_root cp "$CADDY_SRC" "$CADDY_DST"

	if ! systemctl is-active --quiet caddy 2>/dev/null; then
		echo "  installed — caddy is not running, so nothing to reload"
	elif as_root systemctl reload caddy; then
		echo "  installed and reloaded (previous config kept at $CADDY_DST.bak)"
	else
		# Validation passed and the reload still failed, so the fault is in
		# something only the running server knows about — a certificate, a port
		# already taken. Put back what was working rather than leave the site
		# on a config Caddy has refused.
		as_root cp "$CADDY_DST.bak" "$CADDY_DST"
		as_root systemctl reload caddy || true
		echo "  reload FAILED — the previous config has been put back"
		exit 1
	fi
fi

step "Restarting the API"
as_root systemctl restart "$SERVICE"

# Give it a moment, then make sure it is actually answering — a service that is
# "active" but throwing on every request is not a successful deploy.
for i in $(seq 1 15); do
	if curl -fsS --max-time 2 http://127.0.0.1:4000/api/health >/dev/null 2>&1; then
		echo "  healthy after ${i}s"
		as_app rm -rf build.old
		printf '\n\033[32m✓ live\033[0m\n\n'
		exit 0
	fi
	sleep 1
done

printf '\n\033[31m✗ the API did not come back\033[0m\n'
echo "  sudo journalctl -u $SERVICE -n 50 --no-pager"
echo "  the previous build is in build.old if you need to put it back"
exit 1
