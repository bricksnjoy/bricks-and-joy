#!/usr/bin/env bash
# Is Instagram reaching Chatwoot? Runs at the end of a deploy, changes nothing.
#
# The deploy log can be read by anybody, so this prints counts, permission names
# and error codes only: never a name, a message, an account number or a token.
cd "$(dirname "$0")" || exit 0

echo "  calls from Meta since Chatwoot last started, by answer:"
# lograge (one line a request) or the plain Rails log, whichever is on
docker compose logs --no-log-prefix web 2>/dev/null </dev/null |
	awk '
		/webhooks\/instagram/ && /(Started POST|method=POST|"method":"POST")/ { posts++; id=$0; if (match(id, /\[[0-9a-f-]{36}\]/)) seen[substr(id, RSTART, RLENGTH)]=1 }
		/Completed [0-9]+/ { if (match($0, /\[[0-9a-f-]{36}\]/) && (substr($0, RSTART, RLENGTH) in seen)) { match($0, /Completed [0-9]+/); code[substr($0, RSTART+10, 3)]++ } }
		END { printf "    %d received", posts; for (c in code) printf ", %s: %d", c, code[c]; print "" }'
timeout 200 docker compose exec -T web bundle exec rails runner - <check.rb 2>/dev/null | sed -n 's/^@@/  /p' | head -60
exit 0
