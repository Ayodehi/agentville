# Changelog

Notable changes to Agentville. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [0.1.0] - Initial public release

### Added

- The village: one villager per Claude Code session and subagent, placed by
  what it is doing, with speech bubbles, status, portals and sprinting.
- A soundscape for the village. No audio is shipped: the sounds are generated
  with your own key or supplied by you (see `ASSETS.md`).
- Party list, status window and dialogue box, with Markdown shown as
  formatting. Messages typed in the page reach the session.
- The town crier page: every resident and a running list of events. Clicking a
  resident shows its conversation.
- A village with no sessions says how to install the hooks, and the demo
  village has a way back.
- Several environments (Claude Code config directories), one village each. The
  page shows which folder each one is.
- The Mayor: a briefing, answers about the village, read-only lookups in the
  user's connected sources, messages to villagers drafted for the user's
  approval, and tasks on a schedule set up in conversation.
- The Messenger: messages to the user's own Slack, and to other people and
  channels on Slack and Teams with each message approved by the user.
- A Settings panel per environment: residents on or off, models, connectors and
  single tools, scheduled tasks, connections, the village record and project
  names.
- Hook installer and remover for user, project and per-environment settings.

### Known limits

- Only run on macOS.
- Sending to other people has been run against one Slack workspace and one
  Teams tenant. Other set-ups may name their connector's tools differently.
- The hub has no login of its own and must not be exposed to a network.
