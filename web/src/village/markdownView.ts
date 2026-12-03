// Turns the tree from markdown.ts into elements. Everything is built node by
// node from text, never from HTML, so nothing an agent writes can become markup.

import type { Block, Inline } from "./markdown.ts";

/** How many letters are left to show; lets the dialogue box type a reply out. */
interface Budget {
  left: number;
}

function inlineLength(inlines: Inline[]): number {
  return inlines.reduce((n, x) => n + (x.t === "text" || x.t === "code" ? x.text.length : inlineLength(x.children)), 0);
}

/** The number of letters in the whole tree, as `renderMarkdown` counts them. */
export function markdownLength(blocks: Block[]): number {
  return blocks.reduce((n, b): number => {
    switch (b.t) {
      case "p":
      case "h":
        return n + inlineLength(b.inlines);
      case "code":
        return n + b.text.length;
      case "quote":
        return n + markdownLength(b.blocks);
      case "rule":
        return n + 1;
      case "list":
        return n + b.items.reduce((m, item) => m + markdownLength(item), 0);
      case "table":
        return n + [b.head, ...b.rows].reduce((m, row) => m + row.reduce((k, cell) => k + inlineLength(cell), 0), 0);
    }
  }, 0);
}

function take(text: string, budget: Budget): string {
  const shown = text.slice(0, budget.left);
  budget.left -= shown.length;
  return shown;
}

function inlines(parent: HTMLElement, items: Inline[], budget: Budget): void {
  for (const item of items) {
    if (budget.left <= 0) return;
    if (item.t === "text") {
      parent.append(take(item.text, budget));
    } else if (item.t === "code") {
      const code = document.createElement("code");
      code.textContent = take(item.text, budget);
      parent.append(code);
    } else if (item.t === "link") {
      const link = document.createElement("a");
      link.href = item.href;
      link.title = item.href; // so the address can be seen before it is followed
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      inlines(link, item.children, budget);
      parent.append(link);
    } else {
      const node = document.createElement(item.t);
      inlines(node, item.children, budget);
      parent.append(node);
    }
  }
}

function blocks(parent: HTMLElement, items: Block[], budget: Budget): void {
  for (const block of items) {
    if (budget.left <= 0) return;
    switch (block.t) {
      case "p": {
        const p = document.createElement("p");
        inlines(p, block.inlines, budget);
        parent.append(p);
        break;
      }
      case "h": {
        // The windows have their own headings, so a reply's are kept small: three sizes only.
        const h = document.createElement(block.level <= 1 ? "h4" : block.level === 2 ? "h5" : "h6");
        inlines(h, block.inlines, budget);
        parent.append(h);
        break;
      }
      case "code": {
        const pre = document.createElement("pre");
        const code = document.createElement("code");
        code.textContent = take(block.text, budget);
        pre.append(code);
        parent.append(pre);
        break;
      }
      case "quote": {
        const quote = document.createElement("blockquote");
        blocks(quote, block.blocks, budget);
        parent.append(quote);
        break;
      }
      case "rule":
        budget.left--;
        parent.append(document.createElement("hr"));
        break;
      case "list": {
        const list = document.createElement(block.ordered ? "ol" : "ul");
        if (block.ordered && block.start !== 1) (list as HTMLOListElement).start = block.start;
        for (const item of block.items) {
          if (budget.left <= 0) break;
          const li = document.createElement("li");
          blocks(li, item, budget);
          list.append(li);
        }
        parent.append(list);
        break;
      }
      case "table": {
        const table = document.createElement("table");
        const row = (cells: Inline[][], tag: "th" | "td"): void => {
          if (budget.left <= 0) return;
          const tr = document.createElement("tr");
          for (const cell of cells) {
            const node = document.createElement(tag);
            inlines(node, cell, budget);
            tr.append(node);
          }
          table.append(tr);
        };
        row(block.head, "th");
        for (const cells of block.rows) row(cells, "td");
        const scroll = document.createElement("div");
        scroll.className = "table";
        scroll.append(table);
        parent.append(scroll);
        break;
      }
    }
  }
}

/** Fill `target` with the tree, or with only its first `limit` letters. */
export function renderMarkdown(target: HTMLElement, tree: Block[], limit = Infinity): void {
  const holder = document.createDocumentFragment() as unknown as HTMLElement;
  blocks(holder, tree, { left: limit });
  target.replaceChildren(holder);
}
