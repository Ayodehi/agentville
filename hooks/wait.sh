#!/bin/sh
# Wakes a resting Claude Code session when the user sends it a message from
# Agentville. Runs as a background hook (asyncRewake) after a session starts
# and after each turn: it asks the hub and is kept waiting. If a message comes,
# it prints the message to stderr and exits 2, which is what wakes the session.
# In every other case it exits 0 and nothing happens.
cat >/dev/null # the hook payload is not needed
# Only for a session someone is sitting at. One run from a script waits for its
# background hooks before exiting, so this must never linger there. The hub
# checks too (it answers 410 for such a session).
[ "${CLAUDE_CODE_ENTRYPOINT:-cli}" = "cli" ] || exit 0
session="${CLAUDE_CODE_SESSION_ID:-}"
[ -n "$session" ] || exit 0
out="$(mktemp -t agentville-wait.XXXXXX)" || exit 0
trap 'rm -f "$out"' EXIT
while :; do
  code="$(curl -s -m 300 --noproxy '*' -o "$out" -w '%{http_code}' \
    "http://127.0.0.1:${AGENTVILLE_PORT:-4747}/mail/wait?session=${session}" 2>/dev/null)"
  case "$code" in
    200) cat "$out" >&2; exit 2 ;;
    204) ;;         # nothing yet: ask again
    *) exit 0 ;;    # a newer hook took over, the session cannot be woken, or the hub is not running
  esac
done
