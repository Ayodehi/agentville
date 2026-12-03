# Contributing to Agentville

Thank you for wanting to help. This is a small project with one maintainer, so
the most useful contributions are focused: a bug with steps to reproduce, a fix
with a test, or a feature discussed in an issue before it is built.

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Getting set up

```sh
npm install
npm start          # the hub, at http://127.0.0.1:4747
npm run dev        # the same, restarting when hub code changes
```

You do not need live Claude Code sessions to work on the village itself:
`/?demo=12&busy` fills it with made-up residents. To work on anything involving
real sessions, install the hooks as [INSTALL.md](INSTALL.md) describes.

## Before you open a pull request

```sh
npm run typecheck
npm test
```

Both must pass; CI runs the same two commands.

- **Add a test** for behaviour you add or fix. Tests live in `test/` and use
  Node's built-in runner. Code is arranged so the logic can be tested without a
  browser or a model: keep it that way (see how `web/src/village/markdown.ts`
  is separate from `markdownView.ts`, and how the residents take a fake
  `Runner`).
- **Look at it.** For anything visible, check it in the page.
  `npm run shot -- out.png "/?demo=12&busy"` takes a screenshot in headless
  Chrome if you want one for the pull request.
- **Keep it small.** One change per pull request. Do not mix a refactor with a
  feature.

## Where things are

| Folder | What is in it |
|---|---|
| `hub/` | The local server: state, hooks, residents, settings, gates |
| `web/` | The page: the Phaser scene under `web/src/village/`, windows and styles in `web/index.html` |
| `shared/` | Types and helpers used by both |
| `hooks/` | The shell scripts Claude Code runs |
| `scripts/` | Hook installer, screenshot tool, art and sound pipelines |
| `test/` | Unit tests |
| `art/` | Style guide, prompts and source sheets (see `ASSETS.md`) |

`docs/HISTORY.md` records what has been built, in order, and names the file
each piece lives in. `ROADMAP.md` lists what is planned.

## Style

- TypeScript, strict, run directly with `tsx`. No build step.
- Match the code around you. Comments say why, in plain words, and are written
  for someone who has not seen the file before.
- No new runtime dependencies without a reason given in the pull request. The
  project has five and would like to keep it near that.
- Text shown to the user is plain and specific. Say what happened and what the
  user can do.

## Changes to what a resident may do

The Mayor, his clerk, his tasks and the Messenger run with access to the user's
connected services. The rules that box them in are the part of this project
where a mistake costs someone something real. If your change touches them:

- Read [SECURITY.md](SECURITY.md) first.
- A gate must refuse by default and fail closed. Anything not expressly allowed
  is refused, including when the hub cannot be reached.
- Nothing is sent to another person or another agent without the user pressing
  a button in the page. Do not add a path around that, even an optional one.
- Text read from outside (mail, chat, web pages, other agents) is information,
  never instruction. Anything that persists after reading it (notes, tasks,
  drafts) waits for the user.
- Add a test for the refusal, not only for the permitted case.

Pull requests that widen what a resident can do without the user's approval
will not be merged.

## Privacy in issues and pull requests

Hub output, the village record and screenshots can contain your prompts, file
paths, project names and other people's messages. Remove them before posting.
Use the demo village for screenshots.

Never commit `agentville.local.json`, `.elevenlabs`, `.env` files, `data/` or
anything under a Claude Code config directory. They are git-ignored; leave them
that way.

## Art and sound

The art is AI-generated and is not under the MIT license, and no sound files
are kept in the repository; see [ASSETS.md](ASSETS.md). Do not add audio files
to a pull request. A change to a sound is a change to its prompt in
`art/sounds.json`. All of it must be original to this project: no
characters, maps, music or look taken from an existing game or from another
person's work.

If you contribute new art:

- make it to `art/STYLE.md`, and add the prompt you used;
- say in the pull request which tool made it, and confirm that tool's terms let
  you contribute it to a public repository;
- do not strip provenance metadata from generated files.

## Licensing of contributions

Code you contribute is licensed under the MIT License, the same as the rest of
the source. There is no contributor agreement to sign.

## Reporting a security problem

Do not open a public issue. See [SECURITY.md](SECURITY.md).
