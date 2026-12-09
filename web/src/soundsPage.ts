// The page at /sounds.html. Its code is a file, not inline in the page: Vite serves inline scripts as ?html-proxy modules, which a view-only screen is not allowed to fetch.
export {};
const list = document.getElementById("list")!;
const titles: Record<string, string> = { music: "Music", loop: "Ambience and places", effect: "Events" };
const about: Record<string, string> = {
  ambience: "Heard everywhere", crystal: "Scrying tower and wellspring", arrive: "A session enters through the arch",
  summon: "A helper is summoned", report: "A helper reports back and leaves", finish: "A session finishes its turn",
  error: "A tool fails", bell: "An agent is waiting on you", select: "You select a resident", send: "A message sets off", letter: "A message is read",
};
try {
  const { sounds } = (await (await fetch("/village/sounds/manifest.json")).json()) as { sounds: Array<{ id: string; kind: string; place?: string; seconds: number }> };
  list.textContent = "";
  for (const kind of ["music", "loop", "effect"]) {
    const heading = document.createElement("h2");
    heading.textContent = titles[kind]!;
    list.append(heading);
    for (const sound of sounds.filter((candidate) => candidate.kind === kind)) {
      const row = document.createElement("div");
      row.className = "sound";
      const name = document.createElement("strong");
      name.textContent = sound.id;
      const player = document.createElement("audio");
      player.controls = true;
      player.preload = "none";
      player.loop = kind === "loop";
      player.src = `/village/sounds/${sound.id}.mp3`;
      const note = document.createElement("span");
      note.textContent = `${about[sound.id] ?? (sound.place ? `Near the ${sound.place}` : "")} · ${sound.seconds}s`;
      row.append(name, player, note);
      list.append(row);
    }
  }
} catch {
  list.textContent = "No sounds yet. Run: npm run sounds -- generate";
}
