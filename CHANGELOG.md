# Changelog

Notable changes to Agentville. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [1.1.0] - 2026-12-02

### Added

- Honest lookups. The hub now sees how each connector call by the Mayor's
  clerk, or by a scheduled task, ended: that it answered, that it failed and
  why, or that the gate refused it. The Mayor is told, so a lookup that could
  not read (a connector needing sign-in, a refused tool) is no longer reported
  as one that found nothing. A task's result says which calls did not read.
- "Where your things are kept": a note in Settings, under Mayor, in your own
  words ("Mail is in Gmail, chat is in Slack"), given to the Mayor, his clerk
  and his tasks so they pick the right connector.
- Tools that only count ("gmail_count") pass the read-only rule.

- Answer a session from the village: permission prompts (allow, allow with
  Claude Code's suggested rule, or refuse with a reason) and multiple-choice
  questions (including several answers and your own words). The terminal's
  prompt stays up and the first answer counts. Needs the hooks reinstalled.
- Pairing: `npm run pair` gives a browser the key that answering, approving
  and changing settings now require. Unpaired browsers are view-only.

## [1.0.0] - 2026-12-02

Initial public release, tagged `v1.0`.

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
