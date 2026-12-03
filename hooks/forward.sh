#!/bin/sh
# Forwards a Claude Code hook payload (JSON on stdin) to the Agentville hub.
# The hub normally answers with nothing. When a message is waiting for this
# agent it answers with hook output, which is printed for Claude Code to pass on.
# Always exits 0, and prints nothing when the hub is not running, so a session
# is unaffected without it.
# --noproxy: never route session data through a configured HTTP proxy.
curl -s -m 2 --noproxy '*' \
  -H 'content-type: application/json' \
  --data-binary @- \
  "http://127.0.0.1:${AGENTVILLE_PORT:-4747}/hooks" 2>/dev/null
exit 0
