#!/usr/bin/env bash
# Installs Chatwoot, or updates it after a change in this folder. Safe to run again: the passwords and messages are kept.
#
#   sudo /srv/bricksandjoy/deploy/docker/chatwoot/install.sh
#
# The deploy runs it by itself when anything in this folder changes (../deploy.sh).
#
# To be reachable, chat.bricksandjoy.com needs a DNS A record pointing at
# this server. The proxy asks for the certificate by itself once it does.

set -euo pipefail
cd "$(dirname "$0")"

HOST="${CHATWOOT_HOST:-chat.bricksandjoy.com}"
ENV_FILE=chatwoot.env

step() { printf '\n\033[1m▸ %s\033[0m\n' "$1"; }
stop() { printf '\n\033[31m✗ %s\033[0m\n' "$1"; exit 1; }

step "Checking the server"
cores="$(nproc)"
free_mb="$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo)"
disk_gb="$(df -Pk . | awk 'NR==2 {print int($4/1048576)}')"
echo "  $cores cores, ${free_mb} MB of memory free, ${disk_gb} GB of disk free"
if [ ! -s "$ENV_FILE" ]; then
	# Chatwoot shares this machine with the shop, so stop here rather than let
	# the two fight over memory. Set SKIP_SIZE_CHECK=1 to go ahead anyway.
	if [ -z "${SKIP_SIZE_CHECK:-}" ]; then
		[ "$free_mb" -ge 3000 ] || stop "Not enough free memory: Chatwoot wants about 3000 MB. Nothing was installed."
		[ "$disk_gb" -ge 15 ] || stop "Not enough free disk: 15 GB is wanted. Nothing was installed."
	fi
	[ "$cores" -ge 4 ] || echo "  note: Chatwoot recommends 4 cores, so it may feel slow here"
fi
docker network inspect edge >/dev/null 2>&1 || stop "The \"edge\" network is missing. See deploy/docker/README.md."

step "Settings"
if [ -s "$ENV_FILE" ]; then
	echo "  kept as they are"
elif docker volume inspect chatwoot_postgres >/dev/null 2>&1; then
	stop "There is a Chatwoot database here but no $ENV_FILE. New passwords would not open it, so put that file back first."
else
	secret() { openssl rand -hex "$1"; }
	(
		umask 077
		cat >"$ENV_FILE.new" <<ENV
FRONTEND_URL=https://$HOST
SECRET_KEY_BASE=$(secret 64)
ACTIVE_RECORD_ENCRYPTION_PRIMARY_KEY=$(secret 16)
ACTIVE_RECORD_ENCRYPTION_DETERMINISTIC_KEY=$(secret 16)
ACTIVE_RECORD_ENCRYPTION_KEY_DERIVATION_SALT=$(secret 16)
ENABLE_ACCOUNT_SIGNUP=false
POSTGRES_HOST=postgres
POSTGRES_PORT=5432
POSTGRES_USERNAME=postgres
POSTGRES_PASSWORD=$(secret 24)
REDIS_URL=redis://redis:6379
REDIS_PASSWORD=$(secret 24)
ACTIVE_STORAGE_SERVICE=local
RAILS_LOG_TO_STDOUT=true
RAILS_MAX_THREADS=5
ENV
	)
	mv "$ENV_FILE.new" "$ENV_FILE"
	echo "  made, in $PWD/$ENV_FILE"
fi

step "Downloading"
docker compose pull -q

step "Database"
docker compose run --rm -T web bundle exec rails db:chatwoot_prepare

step "Starting"
# --force-recreate, because compose does not notice an edited file in patches/
docker compose up -d --force-recreate web worker
for i in $(seq 1 60); do
	if docker compose exec -T web wget -qO- http://127.0.0.1:3000/api >/dev/null 2>&1; then
		cat docker-compose.yml install.sh patches/* | sha256sum >.installed
		printf '\n\033[32m✓ Chatwoot is running\033[0m\n'
		echo "  Open https://$HOST/installation/onboarding now and make the first account."
		echo "  Whoever opens that page first owns the inbox, so do it straight away."
		echo "  (Already done if this was an update.)"
		exit 0
	fi
	sleep 3
done
docker compose logs --tail 30 web || true
stop "Chatwoot did not answer. The shop is not affected."
