# Art and sound

The MIT license in `LICENSE` covers Agentville's source code. It does **not**
cover the art, which is described here. No sound files are included at all;
the second half of this page says how to add your own.

## Art

### What is covered

- `web/public/village/` - the village map and character sheets the page loads
- `art/` - the source sheets those were cut from and the reference images

### Terms

These images are included so that Agentville runs as intended. You may use,
copy and modify them **as part of Agentville or a fork of it**.

They are not offered for separate reuse. In particular you may not:

- use them to train, fine-tune or otherwise improve a machine learning model;
- remove provenance metadata embedded in the files.

These limits are not a choice about openness. They follow from the terms of the
service the images were made with, which the project has to pass on.

### How they were made

All of it is original to this project and AI-generated, with an image model
through Higgsfield, from the prompts in `art/` and the style rules in
`art/STYLE.md`. The PNG files carry the generating service's job identifier as
metadata.

AI-generated output may not be unique, and no claim is made that these files
are protected by copyright in every jurisdiction.

### Making your own

`npm run characters -- generate` and `npm run characters -- slice` rebuild the
character sheets (needs the Higgsfield CLI and an account). Images you generate
are yours to license as your own account's terms allow.

The text prompts and style notes in `art/` are MIT, like the code.

## Sound

Agentville has a full soundscape (ambience for each building, cues for arrivals and messages,
and two pieces of music), but **the repository contains no audio**. The
project's own sounds were made with ElevenLabs, whose terms do not allow
generated sound effects to be published as separate audio files, which is what
files in a public repository are.

Without sound files the village is silent apart from the residents' talk
blips, which the page synthesises itself. Everything else works.

You can add sound in two ways. Either way the files stay on your machine:
`web/public/village/sounds/` is git-ignored.

### Generate the project's sounds yourself

The prompts for all 26 sounds are in `art/sounds.json`, with the direction they
were written to in `art/SOUND.md`.

1. Get an ElevenLabs API key. Sound generation uses your account's credits.
2. Put the key, and nothing else, in a file called `.elevenlabs` at the top of
   the repository. The file is git-ignored.
3. Run:

   ```sh
   npm run sounds -- generate
   ```

It skips sounds that already exist. To redo one after editing its prompt:
`npm run sounds -- generate <id> --force`. The key is read only by
`scripts/sounds.ts`, sent only to ElevenLabs, and never printed or logged.

What you generate is covered by your own agreement with ElevenLabs. Do not
commit or redistribute the files.

### Use your own recordings

Any MP3 will do, from any source you have the right to use.

1. Name each file after the sound it replaces: `<id>.mp3`, using the ids in
   `art/sounds.json` (for example `forge.mp3`, `bell.mp3`, `theme-calm.mp3`).
   That file also says what each one is for and how long the original ran.
2. Put them in `web/public/village/sounds/`.
3. Run `npm run sounds -- manifest`, which lists the files that are present so
   the page knows what to load.

You do not need all of them: a sound with no file is simply not played. Sounds
of kind `loop` repeat, so they should join cleanly end to start.

### Hearing them

Reload the village and switch sound on in the header (it starts off). `M`
opens the mixer. `/sounds.html` lists every sound that is present, with a
player for each.
