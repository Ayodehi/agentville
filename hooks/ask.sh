#!/bin/sh
# Lets the user answer a session's question from Agentville as well as from the
# terminal. Claude Code runs this when it is about to ask something (permission
# to use a tool, or a multiple-choice question). It hands the request to the
# hub and waits. The terminal's own prompt is shown meanwhile and works as
# usual; whichever is answered first counts.
#
# If the user answers in the village, the hub replies with the decision, which
# is printed for Claude Code. In every other case (the hub is not running, the
# question is one the village does not show, it was answered in the terminal,
# nobody answered) nothing is printed and the terminal's prompt is all there is.
#
# Only for a session someone is sitting at: a run from a script has no prompt
# to fall back on, and must not be kept waiting.
[ "${CLAUDE_CODE_ENTRYPOINT:-cli}" = "cli" ] || exit 0
# --noproxy: never route session data through a configured HTTP proxy.
curl -s -m 3500 --noproxy '*' \
  -H 'content-type: application/json' \
  --data-binary @- \
  "http://127.0.0.1:${AGENTVILLE_PORT:-4747}/asks" 2>/dev/null
exit 0
