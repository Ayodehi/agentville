// Reads the Markdown that agents write into a small tree. No page here, so it
// can be tested; markdownView.ts turns the tree into elements. Only what
// agents actually write is covered: headings, lists, code, quotes, tables,
// rules, bold, italic, strikethrough and links. Anything else stays as text.

export type Inline =
  | { t: "text"; text: string }
  | { t: "code"; text: string }
  | { t: "strong" | "em" | "del"; children: Inline[] }
  | { t: "link"; href: string; children: Inline[] };

export type Block =
  | { t: "p"; inlines: Inline[] }
  | { t: "h"; level: number; inlines: Inline[] }
  | { t: "list"; ordered: boolean; start: number; items: Block[][] }
  | { t: "code"; text: string }
  | { t: "quote"; blocks: Block[] }
  | { t: "rule" }
  | { t: "table"; head: Inline[][]; rows: Inline[][][] };

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/;
const RULE = /^ {0,3}([-*_])(?: *\1){2,} *$/;
const QUOTE = /^ {0,3}> ?/;
const ITEM = /^( *)([-*+]|\d{1,9}[.)])( +)(\S.*)$/;
const TABLE_RULE = /^ *\|? *:?-+:? *(?:\| *:?-+:? *)*\|? *$/;
/** Addresses a link may lead to. Anything else is shown as plain text. */
const SAFE_LINK = /^(?:https?:\/\/|mailto:)/i;
const BARE_LINK = /^https?:\/\/[^\s<>]+/i;
const ALNUM = /[\p{L}\p{N}]/u;

export function parseMarkdown(text: string): Block[] {
  return parseBlocks(text.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n"));
}

function isTableStart(lines: string[], i: number): boolean {
  const next = lines[i + 1];
  return lines[i]!.includes("|") && next !== undefined && next.includes("-") && (next.includes("|") || lines[i]!.trim().startsWith("|")) && TABLE_RULE.test(next);
}

/** Whether a line begins something other than more of the paragraph before it. */
function interrupts(lines: string[], i: number): boolean {
  const line = lines[i]!;
  if (FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || isTableStart(lines, i)) return true;
  const item = ITEM.exec(line);
  // As in CommonMark, only a numbered list starting at 1 may cut a paragraph short, so "2019. A good year" stays text.
  return item !== null && (!/\d/.test(item[2]!) || parseInt(item[2]!, 10) === 1);
}

function cells(line: string): Inline[][] {
  const inner = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return inner.split(/(?<!\\)\|/).map((cell) => parseInline(cell.trim().replace(/\\\|/g, "|")));
}

function parseBlocks(lines: string[]): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.trim() === "") {
      i++;
      continue;
    }

    const fence = FENCE.exec(line);
    if (fence) {
      const mark = fence[1]!;
      const indent = line.length - line.trimStart().length;
      const body: string[] = [];
      i++;
      // A fence left open, as in a reply that was cut short, runs to the end.
      while (i < lines.length) {
        const close = FENCE.exec(lines[i]!);
        if (close && close[1]![0] === mark[0] && close[1]!.length >= mark.length && close[2]!.trim() === "") break;
        body.push(lines[i]!.replace(new RegExp(`^ {0,${indent}}`), ""));
        i++;
      }
      i++;
      blocks.push({ t: "code", text: body.join("\n") });
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ t: "h", level: heading[1]!.length, inlines: parseInline(heading[2]!) });
      i++;
      continue;
    }

    if (RULE.test(line)) {
      blocks.push({ t: "rule" });
      i++;
      continue;
    }

    if (QUOTE.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i]!)) inner.push(lines[i++]!.replace(QUOTE, ""));
      blocks.push({ t: "quote", blocks: parseBlocks(inner) });
      continue;
    }

    if (isTableStart(lines, i)) {
      const head = cells(line);
      const rows: Inline[][][] = [];
      i += 2;
      while (i < lines.length && lines[i]!.includes("|") && lines[i]!.trim() !== "") rows.push(cells(lines[i++]!));
      blocks.push({ t: "table", head, rows });
      continue;
    }

    const first = ITEM.exec(line);
    if (first) {
      const ordered = /\d/.test(first[2]!);
      const indent = first[1]!.length;
      const items: Block[][] = [];
      while (i < lines.length) {
        const item = ITEM.exec(lines[i]!);
        if (!item || item[1]!.length !== indent || /\d/.test(item[2]!) !== ordered || RULE.test(lines[i]!)) break;
        const inset = indent + item[2]!.length + item[3]!.length;
        const body = [item[4]!];
        i++;
        while (i < lines.length) {
          const next = lines[i]!;
          const depth = next.length - next.trimStart().length;
          if (next.trim() === "") {
            // A blank line stays in the item only if what follows is indented under it.
            const after = lines.slice(i + 1).find((l) => l.trim() !== "");
            if (after === undefined || after.length - after.trimStart().length <= indent) break;
            body.push("");
          } else if (depth > indent) {
            body.push(next.slice(Math.min(depth, inset)));
          } else if (!interrupts(lines, i) && !ITEM.test(next) && body[body.length - 1] !== "") {
            body.push(next.trimStart()); // a paragraph carried on without its indent
          } else {
            break;
          }
          i++;
        }
        items.push(parseBlocks(body));
        while (i < lines.length && lines[i]!.trim() === "") i++;
      }
      blocks.push({ t: "list", ordered, start: ordered ? parseInt(first[2]!, 10) : 1, items });
      continue;
    }

    const paragraph = [line.trimStart()];
    i++;
    while (i < lines.length && lines[i]!.trim() !== "" && !interrupts(lines, i)) paragraph.push(lines[i++]!.trimStart());
    blocks.push({ t: "p", inlines: parseInline(paragraph.join("\n")) });
  }
  return blocks;
}

/** Where the run of `mark` that closes the one ending at `from` starts, or -1. */
function closer(s: string, from: number, mark: string): number {
  const word = mark[0] === "_";
  for (let j = from; j < s.length; j++) {
    const c = s[j]!;
    if (c === "\\") {
      j++;
    } else if (c === "`") {
      // Marks inside a code span do not count.
      let run = 1;
      while (s[j + run] === "`") run++;
      const end = s.indexOf("`".repeat(run), j + run);
      j = end === -1 ? j + run - 1 : end + run - 1;
    } else if (s.startsWith(mark, j)) {
      let at = j;
      if (mark.length === 1 && s[j + 1] === mark) {
        j++; // a doubled mark inside single ones belongs to something nested
        continue;
      }
      // With three in a row, the last two close the bold and the first belongs inside it.
      if (mark.length === 2) while (s[at + 2] === mark[0]) at++;
      const before = s[at - 1] ?? " ";
      const after = s[at + mark.length] ?? " ";
      if (at > from && !/\s/.test(before) && !(word && ALNUM.test(after))) return at;
      j = at + mark.length - 1;
    }
  }
  return -1;
}

export function parseInline(s: string): Inline[] {
  const out: Inline[] = [];
  let plain = "";
  const flush = (): void => {
    if (plain) out.push({ t: "text", text: plain });
    plain = "";
  };
  let i = 0;
  while (i < s.length) {
    const c = s[i]!;
    const prev = s[i - 1] ?? " ";

    if (c === "\\" && /[!-/:-@[-`{-~]/.test(s[i + 1] ?? "")) {
      plain += s[i + 1];
      i += 2;
      continue;
    }

    if (c === "`") {
      let run = 1;
      while (s[i + run] === "`") run++;
      const end = s.indexOf("`".repeat(run), i + run);
      if (end !== -1) {
        let code = s.slice(i + run, end).replace(/\n/g, " ");
        if (code.startsWith(" ") && code.endsWith(" ") && code.trim() !== "") code = code.slice(1, -1);
        flush();
        out.push({ t: "code", text: code });
        i = end + run;
        continue;
      }
      plain += s.slice(i, i + run);
      i += run;
      continue;
    }

    if (c === "*" || c === "_" || c === "~") {
      const mark = s[i + 1] === c ? c + c : c;
      const next = s[i + mark.length] ?? " ";
      // An underscore inside a word, as in snake_case, is only an underscore.
      const opens = !/\s/.test(next) && !(c === "_" && ALNUM.test(prev)) && !(c === "~" && mark.length === 1);
      const end = opens ? closer(s, i + mark.length, mark) : -1;
      if (end !== -1) {
        flush();
        out.push({ t: c === "~" ? "del" : mark.length === 2 ? "strong" : "em", children: parseInline(s.slice(i + mark.length, end)) });
        i = end + mark.length;
        continue;
      }
      plain += mark;
      i += mark.length;
      continue;
    }

    if (c === "[") {
      const link = linkAt(s, i);
      if (link) {
        const children = parseInline(link.label);
        flush();
        if (SAFE_LINK.test(link.href)) out.push({ t: "link", href: link.href, children });
        else out.push(...children);
        i = link.end;
        continue;
      }
    }

    if (c === "<") {
      const auto = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i.exec(s.slice(i));
      if (auto) {
        flush();
        out.push({ t: "link", href: auto[1]!, children: [{ t: "text", text: auto[1]!.replace(/^mailto:/i, "") }] });
        i += auto[0].length;
        continue;
      }
    }

    if ((c === "h" || c === "H") && !ALNUM.test(prev)) {
      const bare = BARE_LINK.exec(s.slice(i));
      if (bare) {
        let href = bare[0];
        // Punctuation that ends the sentence is not part of the address; nor is a bracket the address never opened.
        for (;;) {
          const last = href[href.length - 1]!;
          if (/[.,;:!?'"*_~]/.test(last) || (last === ")" && !balanced(href))) href = href.slice(0, -1);
          else break;
        }
        flush();
        out.push({ t: "link", href, children: [{ t: "text", text: href }] });
        i += href.length;
        continue;
      }
    }

    plain += c;
    i++;
  }
  flush();
  return out;
}

function balanced(s: string): boolean {
  return s.split("(").length === s.split(")").length;
}

/** A `[label](address)` link starting at `i`. */
function linkAt(s: string, i: number): { label: string; href: string; end: number } | null {
  let depth = 0;
  let j = i;
  for (; j < s.length; j++) {
    if (s[j] === "\\") j++;
    else if (s[j] === "[") depth++;
    else if (s[j] === "]" && --depth === 0) break;
  }
  if (j >= s.length || s[j + 1] !== "(") return null;
  let k = j + 2;
  for (depth = 1; k < s.length; k++) {
    if (s[k] === "\\") k++;
    else if (s[k] === "(") depth++;
    else if (s[k] === ")" && --depth === 0) break;
    else if (s[k] === "\n") return null;
  }
  if (k >= s.length) return null;
  // An optional title in quotes after the address is dropped.
  const href = s.slice(j + 2, k).trim().replace(/\s+["'(].*$/, "").replace(/^<(.*)>$/, "$1");
  if (href === "" || /\s/.test(href)) return null;
  return { label: s.slice(i + 1, j), href, end: k + 1 };
}

function inlineText(inlines: Inline[]): string {
  return inlines.map((x) => (x.t === "text" || x.t === "code" ? x.text : inlineText(x.children))).join("");
}

function blockText(blocks: Block[]): string[] {
  return blocks.flatMap((b): string[] => {
    switch (b.t) {
      case "p":
      case "h":
        return [inlineText(b.inlines)];
      case "code":
        return [b.text];
      case "quote":
        return blockText(b.blocks);
      case "rule":
        return [];
      case "list":
        return b.items.map((item, n) => `${b.ordered ? `${b.start + n}.` : "•"} ${blockText(item).join(" ")}`);
      case "table":
        return [b.head, ...b.rows].map((row) => row.map(inlineText).join(" · "));
    }
  });
}

/** The words alone, for places too small for formatting: speech bubbles and one-line logs. */
export function plainText(text: string): string {
  return blockText(parseMarkdown(text)).join("\n");
}
