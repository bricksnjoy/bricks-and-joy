#!/usr/bin/env bash
# Put the current code live, the container way.
#
#   ssh you@your-kvm2
#   /srv/bricksandjoy/deploy/docker/deploy.sh
#
# This is what deploy/deploy.sh was before the sites moved into containers, and
# it keeps the property that mattered most about it: if the build fails, the
# running container is never touched and the shop keeps serving. Nothing is
# swapped until there is something working to swap in.
#
# ── the forced command has to be changed too ────────────────────────────────
#
# The GitHub deploy sends no command. The key on the server is registered with
# a forced one, so changing what a deploy does means editing that line — and
# until it is edited, the button still runs the bare-metal script: it would
# rebuild build/, restart bricksnjoy-api, pass its own health check and report
# "live" while the container carried on serving the previous code. A deploy
# that reports success and changes nothing is the worst kind.
#
# In /root/.ssh/authorized_keys, change
#   command="/srv/bricksandjoy/deploy/deploy.sh"
# to
#   command="/srv/bricksandjoy/deploy/docker/deploy.sh"

set -euo pipefail

APP_DIR="${APP_DIR:-/srv/bricksandjoy}"
APP_USER="${APP_USER:-bricksnjoy}"
BRANCH="${BRANCH:-main}"
SITE="${SITE:-bricksandjoy}"
IMAGE="${IMAGE:-bricksandjoy-app}"
HEALTH_PORT="${HEALTH_PORT:-4000}"

COMPOSE_DIR="$APP_DIR/deploy/docker/$SITE"
PROXY_DIR="$APP_DIR/deploy/docker/proxy"

# The checkout is owned by the app user, and git refuses to run in a tree owned
# by somebody else ("detected dubious ownership"). Only docker needs root.
as_app() {
	if [ "$(id -un)" = "$APP_USER" ]; then "$@"; else sudo -u "$APP_USER" "$@"; fi
}

step() { printf '\n\033[1m▸ %s\033[0m\n' "$1"; }

# The Google login codes can arrive on standard input as NAME=value lines, sent
# by the GitHub deploy from its own secrets, so nobody has to edit server/.env
# over SSH. Only these two names, only in the shape Google issues them; anything
# else is ignored, and with nothing sent the file is left exactly as it is. The
# values are never printed.
ENV_FILE="${ENV_FILE:-$APP_DIR/server/.env}"
google_settings() {
	local line id="" secret="" next
	[ -t 0 ] && return 0
	while IFS= read -r -t 5 line; do
		case "$line" in
			GOOGLE_CLIENT_ID=*) id="${line#*=}" ;;
			GOOGLE_CLIENT_SECRET=*) secret="${line#*=}" ;;
		esac
	done
	[ -z "$id$secret" ] && return 0

	step "Google login"
	if ! [[ "$id" =~ ^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$ ]]; then
		echo "  the Client ID is missing or does not look like one — left as it was"; return 0
	fi
	if ! [[ "$secret" =~ ^[A-Za-z0-9_-]{16,100}$ ]]; then
		echo "  the Client secret is missing or does not look like one — left as it was"; return 0
	fi
	if [ ! -s "$ENV_FILE" ]; then
		echo "  no settings file at $ENV_FILE — left as it was"; return 0
	fi
	next="$(grep -vE '^(GOOGLE_CLIENT_ID|GOOGLE_CLIENT_SECRET|GOOGLE_REDIRECT_URI)=' "$ENV_FILE" || true)
GOOGLE_CLIENT_ID=$id
GOOGLE_CLIENT_SECRET=$secret
GOOGLE_REDIRECT_URI=https://bricksandjoy.com/api/auth/google/callback"
	if [ "$next" = "$(cat "$ENV_FILE")" ]; then echo "  already set"; return 0; fi
	# Complete copy first, then swapped in whole: the database password lives in
	# this file, so a half-written one would take the shop down.
	(
		umask 077
		tmp="$ENV_FILE.new"
		cp -p "$ENV_FILE" "$tmp" && printf '%s\n' "$next" >"$tmp" && mv -f "$tmp" "$ENV_FILE"
	) || { rm -f "$ENV_FILE.new"; echo "  could not write the settings — left as they were"; return 0; }
	echo "  saved"
}
google_settings

cd "$APP_DIR"

step "Fetching $BRANCH"
as_app git fetch --quiet origin "$BRANCH"
as_app git checkout --quiet "$BRANCH"
as_app git reset --hard --quiet "origin/$BRANCH"
echo "  now at $(as_app git rev-parse --short HEAD) — $(as_app git log -1 --pretty=%s)"

# What is running now, kept under a name of its own so there is something to go
# back to. Docker keeps the image alive as long as a tag points at it, so this
# survives the build that replaces :latest.
step "Marking the running image"
if docker image inspect "$IMAGE:latest" >/dev/null 2>&1; then
	docker tag "$IMAGE:latest" "$IMAGE:previous"
	echo "  kept as $IMAGE:previous"
else
	echo "  nothing running yet — no rollback point"
fi

step "Building"
# Before anything is stopped. A failed build leaves the running container
# exactly where it is, which is the whole reason this comes first. The lint
# gate and the React build are inside the Dockerfile, so a name that does not
# resolve fails here rather than blanking a page for whoever opens it.
cd "$COMPOSE_DIR"
docker compose build
echo "  built"

step "Database schema"
# Every statement in db/schema.sql is idempotent, so this runs on every deploy
# and is how a new column reaches the live database. It runs in a throwaway
# container off the NEW image, before the new code is serving — the same order
# the bare-metal script used, for the same reason: the schema a release needs
# should be there before the release is.
docker compose run --rm --workdir /app/server app npm run --silent schema
echo "  up to date"

step "Swapping in the new container"
docker compose up -d

step "Waiting for it to answer"
healthy=""
for i in $(seq 1 30); do
	if docker compose exec -T app curl -fsS --max-time 2 \
		"http://127.0.0.1:$HEALTH_PORT/api/health" >/dev/null 2>&1; then
		healthy="yes"
		echo "  healthy after ${i}s"
		break
	fi
	sleep 1
done

if [ -z "$healthy" ]; then
	printf '\n\033[31m✗ the new container did not come back\033[0m\n'
	docker compose logs --tail 30 app || true

	if docker image inspect "$IMAGE:previous" >/dev/null 2>&1; then
		echo
		echo "  putting the previous image back"
		docker tag "$IMAGE:previous" "$IMAGE:latest"
		docker compose up -d --force-recreate
		echo "  rolled back — the shop is on the previous build"
	else
		echo "  no previous image to roll back to"
	fi
	exit 1
fi

step "Web server config"
# The proxy reads its Caddyfile and sites/*.caddy straight out of this checkout,
# so a change to either arrived with the git reset above and is sitting there
# unread. Validate before reloading: a Caddyfile with a mistake in it takes
# every site on this box off the internet, and validating costs nothing.
if [ -d "$PROXY_DIR" ] && docker ps --format '{{.Names}}' | grep -qx edge-caddy; then
	cd "$PROXY_DIR"

	# The main Caddyfile is mounted into the proxy as a single file, and git
	# reset does not rewrite a changed file — it puts a new one in its place.
	# A single-file mount keeps showing the container the old one, so a reload
	# quietly re-reads the previous config and still says "reloaded". (sites/ is
	# a folder mount and sees changes, which is why this only bit on 14 Dec 2026,
	# the first change to the main file.) So compare what the proxy sees with
	# the checkout, and if they differ, recreate the container so it mounts the
	# new file — after checking that file in a throwaway proxy, because a bad
	# config here takes every site on the box off the internet.
	if docker compose exec -T caddy cat /etc/caddy/Caddyfile 2>/dev/null | cmp -s - Caddyfile; then
		if ! docker compose exec -T caddy caddy validate --config /etc/caddy/Caddyfile >/dev/null 2>&1; then
			echo "  the Caddyfile is NOT valid — not reloading:"
			docker compose exec -T caddy caddy validate --config /etc/caddy/Caddyfile 2>&1 | sed 's/^/    /' || true
			echo "  the shop is live on the new build; the proxy is still on its previous config"
			exit 1
		fi
		docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile
		echo "  reloaded"
	else
		echo "  the main Caddyfile changed — the proxy has to be recreated to see it"
		caddy_image="$(docker inspect -f '{{.Config.Image}}' edge-caddy)"
		check_log="$(mktemp)"
		if ! docker run --rm \
			-v "$PROXY_DIR/Caddyfile:/etc/caddy/Caddyfile:ro" \
			-v "$PROXY_DIR/sites:/etc/caddy/sites:ro" \
			"$caddy_image" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >"$check_log" 2>&1; then
			echo "  the new Caddyfile is NOT valid — the proxy keeps its previous config:"
			sed 's/^/    /' "$check_log"
			rm -f "$check_log"
			echo "  the shop is live on the new build; the proxy is still on its previous config"
			exit 1
		fi
		rm -f "$check_log"
		docker compose up -d --force-recreate caddy
		echo "  recreated with the new Caddyfile"
	fi
else
	echo "  the proxy is not running here — skipping"
fi

# Chatwoot, the message inbox at chat.bricksandjoy.com. Installed or updated only
# when something in its folder changed since the last install, or it is not
# running, so an ordinary shop deploy does not touch it. It comes last, and a failure is only reported:
# by now the shop is live, and the inbox must never be able to stop it.
CHATWOOT_DIR="$APP_DIR/deploy/docker/chatwoot"
if [ -x "$CHATWOOT_DIR/install.sh" ]; then
	step "Chatwoot"
	wanted="$(cd "$CHATWOOT_DIR" && cat docker-compose.yml install.sh patches/* | sha256sum)"
	installed="$(cat "$CHATWOOT_DIR/.installed" 2>/dev/null || true)"
	running="$(docker inspect -f '{{.State.Running}}' chatwoot-web 2>/dev/null || true)"
	if [ "$running" = "true" ] && [ "$wanted" = "$installed" ]; then
		echo "  already running, nothing changed"
	elif timeout 480 "$CHATWOOT_DIR/install.sh" </dev/null; then
		echo "  installed"
	else
		echo "  Chatwoot was NOT installed, see above. The shop is live and not affected."
	fi
	[ -x "$CHATWOOT_DIR/check.sh" ] && timeout 150 "$CHATWOOT_DIR/check.sh" || true
fi

printf '\n\033[32m✓ live\033[0m\n\n'
