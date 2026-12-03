import assert from "node:assert/strict";
import { test } from "node:test";
import { parseInline, parseMarkdown, plainText, type Block } from "../web/src/village/markdown.ts";

const text = (s: string) => ({ t: "text" as const, text: s });

test("bold, italic, strikethrough and code inside a sentence", () => {
  assert.deepEqual(parseInline("a **b** *c* _d_ ~~e~~ `f*g*`"), [
    text("a "),
    { t: "strong", children: [text("b")] },
    text(" "),
    { t: "em", children: [text("c")] },
    text(" "),
    { t: "em", children: [text("d")] },
    text(" "),
    { t: "del", children: [text("e")] },
    text(" "),
    { t: "code", text: "f*g*" },
  ]);
});

test("marks that are not formatting stay as written", () => {
  for (const plain of ["snake_case_name and other_name", "2 * 3 * 4", "a lone * star", "cost ~5 or ~6", "open `tick", "5 ** 2", "not_bold__ and my__var__name"]) {
    assert.deepEqual(parseInline(plain), [text(plain)], plain);
  }
});

test("bold holding italic, and three stars", () => {
  assert.deepEqual(parseInline("**a *b* c**"), [{ t: "strong", children: [text("a "), { t: "em", children: [text("b")] }, text(" c")] }]);
  assert.deepEqual(parseInline("***x***"), [{ t: "strong", children: [{ t: "em", children: [text("x")] }] }]);
  assert.deepEqual(parseInline("*a **b** c*"), [{ t: "em", children: [text("a "), { t: "strong", children: [text("b")] }, text(" c")] }]);
});

test("a mark inside code does not close one outside it", () => {
  assert.deepEqual(parseInline("**a `**` b**"), [{ t: "strong", children: [text("a "), { t: "code", text: "**" }, text(" b")] }]);
});

test("escaped marks are shown as themselves", () => {
  assert.deepEqual(parseInline("\\*not\\* \\`code\\`"), [text("*not* `code`")]);
});

test("links: named, bare and in angle brackets", () => {
  assert.deepEqual(parseInline("see [the docs](https://example.com/a_(b)) now"), [
    text("see "),
    { t: "link", href: "https://example.com/a_(b)", children: [text("the docs")] },
    text(" now"),
  ]);
  assert.deepEqual(parseInline("(at https://example.com/x_y.)"), [text("(at "), { t: "link", href: "https://example.com/x_y", children: [text("https://example.com/x_y")] }, text(".)")]);
  assert.deepEqual(parseInline("<https://example.com>"), [{ t: "link", href: "https://example.com", children: [text("https://example.com")] }]);
});

test("a link to anything but the web or mail is only its words", () => {
  assert.deepEqual(parseInline("[click](javascript:alert(1))"), [text("click")]);
  assert.deepEqual(parseInline("[file](file:///etc/passwd) [x](data:text/html,hi)"), [text("file"), text(" "), text("x")]);
  assert.deepEqual(parseInline("[a] (b) and [c]"), [text("[a] (b) and [c]")]);
});

test("headings, paragraphs and rules", () => {
  assert.deepEqual(parseMarkdown("# One\n\nline a\nline b\n\n---\n### Three ##"), [
    { t: "h", level: 1, inlines: [text("One")] },
    { t: "p", inlines: [text("line a\nline b")] },
    { t: "rule" },
    { t: "h", level: 3, inlines: [text("Three")] },
  ]);
  assert.deepEqual(parseMarkdown("#hashtag and #1"), [{ t: "p", inlines: [text("#hashtag and #1")] }]);
});

test("a list straight after a paragraph, with nesting", () => {
  const blocks = parseMarkdown("Things:\n- one\n- two\n  - inner\n  - more\n- three\n\nafter");
  assert.deepEqual(blocks, [
    { t: "p", inlines: [text("Things:")] },
    {
      t: "list",
      ordered: false,
      start: 1,
      items: [
        [{ t: "p", inlines: [text("one")] }],
        [
          { t: "p", inlines: [text("two")] },
          { t: "list", ordered: false, start: 1, items: [[{ t: "p", inlines: [text("inner")] }], [{ t: "p", inlines: [text("more")] }]] },
        ],
        [{ t: "p", inlines: [text("three")] }],
      ],
    },
    { t: "p", inlines: [text("after")] },
  ] satisfies Block[]);
});

test("numbered lists keep their start, and a year does not start one", () => {
  const [list] = parseMarkdown("3. c\n4. d\n\n   more of d\n5. e");
  assert.ok(list?.t === "list" && list.ordered);
  assert.equal(list.start, 3);
  assert.equal(list.items.length, 3);
  assert.deepEqual(list.items[1], [
    { t: "p", inlines: [text("d")] },
    { t: "p", inlines: [text("more of d")] },
  ]);
  assert.deepEqual(parseMarkdown("It was\n2019. A good year."), [{ t: "p", inlines: [text("It was\n2019. A good year.")] }]);
});

test("a bulleted list and a numbered one are separate lists", () => {
  assert.deepEqual(
    parseMarkdown("- a\n1. b").map((b) => b.t === "list" && b.ordered),
    [false, true],
  );
});

test("fenced code is kept exactly, even when the fence is never closed", () => {
  assert.deepEqual(parseMarkdown("```ts\nconst a = *b*;\n\n  # not a heading\n```\nafter"), [
    { t: "code", text: "const a = *b*;\n\n  # not a heading" },
    { t: "p", inlines: [text("after")] },
  ]);
  assert.deepEqual(parseMarkdown("```\ncut off"), [{ t: "code", text: "cut off" }]);
});

test("code fenced inside a list item", () => {
  const [list] = parseMarkdown("1. Run:\n   ```\n   npm test\n   ```\n2. Done");
  assert.ok(list?.t === "list");
  assert.deepEqual(list.items[0], [
    { t: "p", inlines: [text("Run:")] },
    { t: "code", text: "npm test" },
  ]);
  assert.equal(list.items.length, 2);
});

test("quotes hold other blocks", () => {
  assert.deepEqual(parseMarkdown("> said **this**\n> - and that"), [
    {
      t: "quote",
      blocks: [
        { t: "p", inlines: [text("said "), { t: "strong", children: [text("this")] }] },
        { t: "list", ordered: false, start: 1, items: [[{ t: "p", inlines: [text("and that")] }]] },
      ],
    },
  ]);
});

test("tables", () => {
  assert.deepEqual(parseMarkdown("| Name | Count |\n|---|--:|\n| `a` | 1 |\n| b \\| c | 2 |\nafter"), [
    {
      t: "table",
      head: [[text("Name")], [text("Count")]],
      rows: [
        [[{ t: "code", text: "a" }], [text("1")]],
        [[text("b | c")], [text("2")]],
      ],
    },
    { t: "p", inlines: [text("after")] },
  ]);
  assert.deepEqual(parseMarkdown("a | b\nc"), [{ t: "p", inlines: [text("a | b\nc")] }]);
});

test("plain words for the small places", () => {
  assert.equal(plainText("## Done\n\n**All** `129` tests pass, see [the log](https://example.com).\n\n- one\n- two"), "Done\nAll 129 tests pass, see the log.\n• one\n• two");
  assert.equal(plainText("…"), "…");
  assert.equal(plainText(""), "");
});
