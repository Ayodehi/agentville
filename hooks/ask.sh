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
#
# If the hub goes away while it is holding the question (it was restarted),
# the question is put to it again once it is back, for a couple of minutes.
# A hub that was not running to begin with is not waited for.
request=$(cat)
ask() {
  # --noproxy: never route session data through a configured HTTP proxy.
  printf '%s' "$request" | curl -s -m 3500 --noproxy '*' \
    -H 'content-type: application/json' \
    --data-binary @- \
    "http://127.0.0.1:${AGENTVILLE_PORT:-4747}/asks" 2>/dev/null
}
answer=$(ask)
status=$?
tries=0
# 52, 56, 18: the hub took the question and then dropped the connection.
# 7 (nobody listening) is only waited out after that has happened.
while [ "$status" -eq 52 ] || [ "$status" -eq 56 ] || [ "$status" -eq 18 ] || { [ "$status" -eq 7 ] && [ "$tries" -gt 0 ]; }; do
  tries=$((tries + 1))
  [ "$tries" -gt 40 ] && exit 0
  sleep 3
  answer=$(ask)
  status=$?
done
[ -n "$answer" ] && printf '%s\n' "$answer"
exit 0
