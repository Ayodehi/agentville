# Changelog

Notable changes to Agentville. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- Waiting on background work. A session whose turn has ended while something
  it started is still running (a background command, a monitor, a helper or
  workflow sent off by itself, a wake-up) is shown as waiting on that, not as
  resting.
  - Its villager stands where that kind of work is done (the harbour for a
    CI run, the proving grounds for tests, otherwise the workshop, tower or
    guild) with an hourglass over its head and a violet gem, and does not
    wander off to the tavern.
  - The party list says "Waiting"; the status window says on what and for
    how long, and when a wake-up is due.
  - The Mayor, his tasks and the Tinkerer see the same in the village's state,
    and the Mayor is told that such a villager is neither resting nor waiting
    on you. As project manager he leaves it alone: its own work will start it
    again.
  - Known from the hooks alone: the call that started the work and the notice
    that ends it. A hub restart forgets work started before it, and a
    long-lived background command (a dev server) counts as something waited on
    for as long as it runs.
- The Mayor as project manager, off until switched on in Settings ("Offer to
  manage villagers"). When a villager stops between the steps of its task only
  to ask whether to go on, he offers to manage it. Accept in the villager's
  status window and he tells it to continue each time, with fixed wording,
  until the work is done. A real question, a step that reaches outside or
  cannot be undone, or finished work comes back to you as a notice; a stuck
  villager also becomes an issue for the Tinkerer. You can start or stop it by
  hand, and it stops by itself after 25 messages.
- `npm run manage -- on|off|status`: adds to (or removes from) an
  environment's `CLAUDE.md` the paragraph that lets a managed session take the
  Mayor's "continue" as yours. Without it Claude Code treats his message as
  automated and the session waits for you. Settings shows whether it is there.
- An engine seam (`hub/engines/`), so sessions from engines other than Claude
  Code can be villagers. An adapter turns what its engine offers into a few
  normalized events (session start and end, turn start and end, tool calls
  with a kind that picks the building, waiting on the user, replies,
  helpers), which are said in hook words and applied by the same state
  machine. Claude Code's own path is unchanged. Each villager now carries its
  `engine` and, when known, its `model`. An environment names its engine with
  `"engine"` and `"home"` in `agentville.local.json`; such an environment is
  watch-only, has no residents, and keeps the village's files in `data/`.
  `POST /engines/<environment id>` takes normalized events (engine
  `"events"`), or an adapter's own, from a local process.
- Codex sessions as villagers (`"engine": "codex"`), read from the rollout
  files under the Codex home. No change to Codex's configuration; watch-only.

- The Tinkerer, a third permanent resident and the village's issue desk. Off
  until switched on in Settings, per environment.
  - Issues reach him from you (tell him in the village), from a villager (a
    new tool, `village_report_issue`, offered to sessions where he lives), and
    from the village itself.
  - He keeps a list (open, looking into it, fix suggested, resolved), shown in
    his status window with what he found and what he suggests. He researches
    read-only: the villager's recent conversation, the village record, the
    folder of the session with the issue, Agentville's own code, and web
    search. Files that usually hold secrets are denied to him.
  - A fix for a villager is drafted for you to send. He never edits, runs or
    sends anything himself.
  - Upkeep checks a few times a day and on demand: hooks missing, out of date
    or pointing at another copy; a connector that worked and has stopped; the
    sign-in about to end. Each is raised once and closes itself when the check
    passes.
  - Where he keeps watch, a villager failing three times in five minutes
    becomes an issue for him instead of a note to the Mayor.
- Linux support. Desktop notifications use `notify-send`, `npm run pair` opens
  the browser with `xdg-open`, and `npm run shot` finds Chrome or Chromium on
  the `PATH` (or at `AGENTVILLE_CHROME`). If the notifier is not installed the
  hub says so once instead of on every wait. CI also runs on Ubuntu.

- LAN view: the village on another screen. `AGENTVILLE_LAN=1 npm start`
  listens on the network as well, and `npm run view` prints a link for a
  phone or a second computer. That screen can watch but never answer,
  approve, type or change anything: requests from another machine are held
  to a list of reads and need a view key that is separate from the pairing
  key. Off unless switched on; the hub stays on `127.0.0.1` otherwise.
  - A screen that goes away without saying so (a phone asleep, off the wifi)
    is dropped after about a minute, so dead connections no longer fill the
    16 places.
  - The view cookie is named after the hub's port, so two hubs on one machine
    keep their own keys. A screen opened with an earlier link needs the link
    again.
  - The sounds page works on another screen: its script is a file now, not
    inline.
  - On another screen the notices toggle is gone, and a question or permission
    request is shown with nothing to press and a note on where to answer.
  - A view key that cannot be made private (a file mode that cannot be
    changed) is still used instead of being replaced at every start.
  - Only the machine's IPv4 addresses are accepted and printed, since the hub
    listens on `0.0.0.0`. The folders a viewer may read from `shared/` and
    `node_modules/` are matched on Windows paths too.

### Fixed

- Restarting the hub lost what it had been told only once. A villager that
  was asking you something came back as merely resting, with its question gone
  from the village. Now:
  - The village is kept in `data/village.json` (who is waiting on you, what
    each left running in the background, what each was asked) and read back
    at start if it is less than ten minutes old. Where an environment keeps
    no record, its villagers' words are left out of the file.
  - A question the hub was holding when it stopped is put to it again when
    it is back, for up to two minutes (`hooks/ask.sh`). The terminal's own
    prompt is unaffected throughout.
- Clicking a notification opened Script Editor. A village page can now show
  the notifications itself ("Notices" in the header, once allowed in the
  browser), and clicking one opens the village at the villager it is about.
  With no page open, or the page not allowed, macOS shows them as before.

- A prompt that an app driving Claude Code wraps in its own context (saved
  memories, instructions, each in a tag of its own) showed that context in the
  town crier instead of what was asked, and never became the villager's task.
  Complete tagged blocks at the start are now skipped; a prompt that is only
  such blocks reads as before.

- `npm run pair` no longer prints the pairing key when the browser opener runs
  but fails (Node's error message repeated the whole command line).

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
