# Roadmap

What is planned, roughly in order. Nothing here is promised or dated. If you
want to work on one, open an issue first so the approach can be agreed.

[docs/HISTORY.md](docs/HISTORY.md) records what has been built and where each
piece lives in the code.

## Next

- **Start at login.** A command that installs the hub as a macOS login item,
  so the village is there without a terminal left open.
- **Answering from the village: more.** Say which villager is asking without
  selecting it; a sound of its own; perhaps plans, in a window made for long
  documents.
- **Tasks: active hours.** Let a scheduled task run only during set hours.
- **Tasks that draft.** Let a task's findings become a draft message that
  waits for the user, and be delivered by the Messenger.
- **The Tinkerer: more checks.** Sessions left running on old hooks after an
  update, and a villager's issue closing itself when its failures stop.
- **Managing: more.** Show which villagers are managed in the party list;
  manage by default for projects you name; let the Mayor hand a finished
  villager its next piece of work from a list you keep.
- **Limits in Settings.** The residents' hourly ceilings are constants in the
  code.

## Later

- **The Messenger receives.** He only sends today.
- **Calmer villagers.** A villager whose work flits between buildings stays
  put instead of running back and forth.
- **The village on another screen.** A view-only mode, and access from another
  machine on the same network with a token. The hub is local-only today.
- **Several machines, one village.** A collector that gathers sessions from
  more than one computer.
- **Linux.** Notifications are the only macOS-specific part known; nothing
  else has been tested.
- **A single plugin.** Package the hooks and the village's tools so they
  install in one step.
- **More residents.**

## Not planned

- Residents acting outside the village without the user's approval of each
  action.
- A hosted service. Agentville runs on your machine.
