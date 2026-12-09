# Changelog

Notable changes to Agentville. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- Seasons. The village is painted four times over and shows the one for the
  month: spring from March, summer from June, autumn from September, winter
  from December. Through December the winter village is dressed for its
  festival, with lanterns that glow and slowly brighten and dim.
  `?season=spring` (or `summer`, `autumn`, `winter`, `festive`) shows another.
- Weather: drifting clouds and their shadows, rain, storms with lightning, and
  snow in winter, with blossom on the wind in spring and leaves in autumn. The
  hub looks nothing up: the weather is worked out from the date and hour, so
  every screen shows the same sky, and it changes at most every three hours.
  Rain, wind and thunder are heard once you have generated those sounds.
  `?weather=rain` (or `clear`, `cloudy`, `storm`, `snow`) holds it there.
- Day and night, by the clock on your computer: the village dims to a deep
  blue after dark, warm at dusk and dawn, and its windows and lanterns shine.
  Nights are long in winter and short in summer, and there are fireflies in
  spring and summer.
  Villagers dim only a little and their names not at all, so they stay easy
  to read. Night has its own background sound once generated. `?time=night`
  (or `day`, `dusk`, `dawn`, or a time such as `21:30`) holds it there.
- Settings, Village tab: hold the village at a season, a weather or a time of
  day of your choosing. It stays that way in that browser until you set it
  back to Automatic or press Clear. The `?season=`, `?weather=` and `?time=`
  addresses still work, for a single look.
- Three plots along the south road, each with a path, where the village
  builds as it is used. Each work has five stages and never goes backwards:
  the garden grows with your longest run of days worked (1, 3, 7, 14, 30),
  the farm with turns finished (25, 100, 400, 1,500, 5,000) and the keep with
  the village's level (5, 10, 20, 35, 50). A new stage is announced like an
  achievement, the Chronicle's Buildings tab shows how far along each is, and
  idle villagers stroll down to whatever has been built. Each has a second
  set of pictures for winter. `?garden=3`, `?farm=3` or `?keep=3` shows a
  stage.
- Hidden things in the village. Clicking on certain parts of the map sets off
  something small: twelve to find, starting with the birds. Each has a sound
  cue of its own once you have generated it (`npm run sounds`). The Chronicle
  counts how many you have found ("Sharp Eyes") without saying where the rest
  are. `G` outlines them, with the walkable ground, for checking the layout.
- The Chronicle: stats, levels and achievements. The hub now counts what the
  village does and keeps it, per environment, in
  `<config dir>/agentville/stats.json` (numbers and folder paths only).
  - Counted for the village, for each day, for each project, for each building
    and for each villager's visit: prompts, turns finished (and those that ran
    tests), tool calls by the building they belong to, failures, helpers,
    waits on you and how quickly they were answered, background work, mail,
    time in turns, and tokens written.
  - A "Chronicle" window (header, or `C`): the village's level and run of
    days, the last thirty days as a chart, today beside the lifetime totals,
    records, projects, buildings, and every achievement with its tiers and
    how far along the next one is.
  - Experience and levels for the village and each project. Experience is
    given for outcomes (a finished turn, a helper's report, a quick answer,
    turning up day after day), never for tool calls or tokens. Buildings level
    up with the work done there, shown as pips on their labels.
  - Twenty-two achievements with tiers, and titles a villager can earn during
    one visit. Earning one shows a star over the villager, a line in the town
    crier and the record, and a sound cue (`honour`) once you have generated
    it. No desktop notification.
  - A villager's status window gains "This visit".
  - A new Chronicle starts with what the village record holds of the last
    thirty days (prompts, turns, failures, helpers, waits; not buildings,
    projects or tokens).
- The Lorekeeper, a fourth permanent resident, off until switched on in
  Settings. He keeps to the library and answers questions about the
  Chronicle in plain words. He only reads: the counting is plain code and
  works without him, and he has no connectors, no web, no files and no tool
  that changes anything. Optionally he writes a few sentences on each day
  once it is over.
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
  With no page open, or the page not allowed, the desktop shows them as before.
- A prompt that an app driving Claude Code wraps in its own context (saved
  memories, instructions, each in a tag of its own) showed that context in the
  town crier instead of what was asked, and never became the villager's task.
  Complete tagged blocks that end their line at the start of a prompt are now
  skipped, so a tag typed inline (`<Button>Save</Button> never fires, why?`)
  stays part of the ask. A prompt that is only such blocks reads as before.
  When a skipped block's closing tag turns up again later, nothing after it is
  taken as the ask. A turn Claude Code makes itself (a helper's report, a
  notice from background work, a reminder) never sets the task, however its
  text is worded. The same rule applies to the status window's last prompt, the
  stop judge and a review command.
- `npm run pair` no longer prints the pairing key when the browser opener runs
  but fails (Node's error message repeated the whole command line).
- On Linux, `npm run pair` passed the pairing link to `xdg-open` as an
  argument, which on some desktops became the browser's own and was readable
  by every account on the machine for as long as it ran. It now opens a
  forwarding page kept beside the key file, removed once the browser has had
  time to read it. Pairing also no longer waits for the browser to quit, and
  refuses without a display instead of reporting a browser that did not open.
  The command waits about ten seconds before removing that page, says so, and
  removes it on Ctrl-C too. When it cannot open a browser it again says how to
  open the village by hand.
- A notifier that is installed but fails (no notification daemon over SSH, in
  tmux or under a service) wrote each notice's text to the hub's log on every
  wait. The hub now says why once, without the text, and a failure that is
  not a missing program (a timeout, one bad exit) no longer stops later
  notices from being tried.
- `AGENTVILLE_CHROME` was ignored unless absolute and present, and a path to
  something that cannot be run left `npm run shot` crashing with its temporary
  profile behind. It is now resolved (a bare name such as `google-chrome-beta`
  is looked up on the `PATH`), checked, and reported when unusable. Chrome
  stopping partway through a screenshot now ends it with the reason instead
  of hanging.
- Notification text could carry Unicode line separators, bidirectional marks
  (including the left-to-right, right-to-left and Arabic letter marks) and
  zero-width characters through to the desktop; they are dropped like control
  characters.
- The village header and troubleshooting said macOS where they meant the
  desktop.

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
