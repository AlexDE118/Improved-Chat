/**
 * Typed text → chat HTML. No Foundry dependencies, so it can be tested alone.
 *
 * Supported:
 *   **bold**  *italic*  __underline__  ~~strike~~  `code`  ||spoiler||
 *   > quote (at the start of a line)
 *   @Name     a mention of a player or character (from the list given)
 *   :name:    a custom emoji (from the list given)
 *   [[1d20]]  inline rolls and @UUID[...]{...} links are left for Foundry
 * Line breaks, blank lines and runs of spaces are kept.
 */

const TOKEN = (i) => `\u0000${i}\u0000`;
const TOKEN_RE = /\u0000(\d+)\u0000/g;

export function escapeHTML(s) {
  return String(s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** Inline markdown on text that has already been escaped (or is trusted HTML). */
function inlineMarkdown(s) {
  return s
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "<strong>$1</strong>")
    .replace(/__(?=\S)(.+?)(?<=\S)__/g, "<u>$1</u>")
    .replace(/~~(?=\S)(.+?)(?<=\S)~~/g, "<s>$1</s>")
    .replace(/\|\|(?=\S)(.+?)(?<=\S)\|\|/g, `<span class="fc-spoiler" title="Click to reveal">$1</span>`)
    .replace(/(^|[^*\w])\*(?=\S)([^*]+?)(?<=\S)\*(?!\*)/g, "$1<em>$2</em>");
}

/** Keep leading spaces, tabs and runs of spaces outside tags. */
function keepSpacing(line) {
  line = line.replace(/\t/g, "    ").replace(/^ +/, m => "&nbsp;".repeat(m.length));
  // Only text between tags: a tag's own spaces are left alone.
  return line.split(/(<[^>]*>)/).map((part, i) =>
    i % 2 ? part : part.replace(/ {2,}/g, m => " " + "&nbsp;".repeat(m.length - 1))
  ).join("");
}

/** Normalise a dice formula for comparison. */
export function normFormula(f) {
  return String(f ?? "").replace(/^\/(r|roll)\s+/i, "").replace(/\s+/g, "").toLowerCase();
}

/**
 * @param {string} text            what was typed
 * @param {object} [opts]
 * @param {boolean} [opts.allowHTML]   keep HTML as typed (GMs) instead of showing it as text
 * @param {{label:string, userIds:string[]}[]} [opts.mentionables]
 * @param {Object<string,string>} [opts.emoji]  custom emoji: name → image path
 * @param {{formula:string, html:string}[]} [opts.keepRolls]  inline rolls of the message being
 *        edited, in order: a [[formula]] that is unchanged keeps its result instead of re-rolling
 * @returns {{html:string, mentions:string[], hasRolls:boolean}}
 */
export function formatTyped(text, opts = {}) {
  const { allowHTML = false, mentionables = [], keepRolls = [], emoji = {} } = opts;
  const esc = allowHTML ? (s => s) : escapeHTML;
  const tokens = [];
  const mentions = new Set();
  let rollIdx = 0;
  let hasRolls = false;
  const protect = (html) => { tokens.push(html); return TOKEN(tokens.length - 1); };

  // Longest names first so "Jack the Rogue" wins over "Jack".
  const names = [...mentionables]
    .filter(m => m?.label)
    .sort((a, b) => b.label.length - a.label.length);

  const protectLine = (line) => {
    // Inline rolls [[...]] — kept for Foundry (or their old result when editing).
    line = line.replace(/\[\[([\s\S]+?)\]\](?!\])/g, (whole, expr) => {
      const old = keepRolls[rollIdx++];
      if (old && normFormula(old.formula) === normFormula(expr)) return protect(old.html);
      hasRolls = true;
      return protect(esc(whole));
    });
    // Code spans: shown as typed.
    line = line.replace(/`([^`\n]+)`/g, (_, code) => protect(`<code>${escapeHTML(code)}</code>`));
    // Custom emoji :name: (the GM's list).
    line = line.replace(/:([\w-]+):/g, (whole, name) => {
      const src = emoji[name.toLowerCase()];
      return src ? protect(`<img class="fc-emoji" src="${escapeHTML(src)}" alt=":${escapeHTML(name)}:" title=":${escapeHTML(name)}:">`) : whole;
    });
    // Foundry links: @UUID[...]{...}, @Actor[...] etc. Left for Foundry to enrich.
    line = line.replace(/@[A-Za-z]+\[[^\]\n]+\](?:\{[^}\n]*\})?/g, m => protect(esc(m)));
    // Mentions.
    if (names.length) {
      let out = "";
      let i = 0;
      while (i < line.length) {
        const at = line.indexOf("@", i);
        if (at === -1) { out += line.slice(i); break; }
        out += line.slice(i, at);
        const before = at === 0 ? "" : line[at - 1];
        let hit = null;
        if (!/[\w]/.test(before)) {
          const rest = line.slice(at + 1);
          for (const m of names) {
            if (rest.length < m.label.length) continue;
            if (rest.slice(0, m.label.length).toLowerCase() !== m.label.toLowerCase()) continue;
            const after = rest[m.label.length] ?? "";
            if (/[\w[]/.test(after)) continue;
            hit = m; break;
          }
        }
        if (hit) {
          const shown = line.slice(at + 1, at + 1 + hit.label.length);
          (hit.userIds ?? []).forEach(id => mentions.add(id));
          const actor = hit.actorId ? ` data-actor-id="${escapeHTML(hit.actorId)}"` : "";
          out += protect(`<span class="fc-mention" data-user-ids="${escapeHTML((hit.userIds ?? []).join(","))}"${actor}>@${escapeHTML(shown)}</span>`);
          i = at + 1 + hit.label.length;
        } else {
          out += "@";
          i = at + 1;
        }
      }
      line = out;
    }
    return line;
  };

  const lines = String(text ?? "").replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let quote = null;
  const flushQuote = () => {
    if (quote) out.push(`<blockquote class="fc-quote">${quote.join("<br>")}</blockquote>`);
    quote = null;
  };

  for (const raw of lines) {
    const q = raw.match(/^>\s?(.*)$/);
    const body = q ? q[1] : raw;
    let line = protectLine(body);
    line = esc(line);
    line = inlineMarkdown(line);
    line = keepSpacing(line);
    if (q) { (quote ??= []).push(line); continue; }
    flushQuote();
    out.push(line);
  }
  flushQuote();

  // Quotes are blocks: no extra <br> right after them.
  let html = "";
  out.forEach((l, i) => {
    html += l;
    if (i < out.length - 1 && !l.startsWith("<blockquote")) html += "<br>";
  });
  // Tokens may contain other tokens (a mention never does, but be safe).
  for (let n = 0; n < 3 && TOKEN_RE.test(html); n++) {
    html = html.replace(TOKEN_RE, (_, i) => tokens[Number(i)] ?? "");
  }
  return { html, mentions: [...mentions], hasRolls };
}

/** Chat HTML → the text to put back in the box when it has no saved source. */
export function htmlToText(html, doc = globalThis.document) {
  const s = String(html ?? "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>\s*<p[^>]*>/gi, "\n")
    .replace(/<blockquote[^>]*>/gi, "\n> ").replace(/<\/blockquote>/gi, "\n")
    .replace(/<strong>|<\/strong>|<b>|<\/b>/gi, "**")
    .replace(/<em>|<\/em>|<i>|<\/i>/gi, "*")
    .replace(/<u>|<\/u>/gi, "__")
    .replace(/<s>|<\/s>/gi, "~~");
  if (!doc) return s.replace(/<[^>]+>/g, "");
  const tmp = doc.createElement("div");
  tmp.innerHTML = s;
  return (tmp.textContent ?? "").replace(/ /g, " ").replace(/^\n+|\n+$/g, "");
}

/** Plain text of some HTML (for bubbles, reply snippets). */
export function plainText(html, doc = globalThis.document) {
  if (!doc) return String(html ?? "").replace(/<[^>]+>/g, "").trim();
  const tmp = doc.createElement("div");
  tmp.innerHTML = String(html ?? "");
  tmp.querySelectorAll(".fc-reply-ref").forEach(e => e.remove());
  return (tmp.textContent ?? "").replace(/ /g, " ").replace(/\s+/g, " ").trim();
}

/** Wrap the selection of a textarea in a marker (toolbar / Ctrl+B etc.). */
export function wrapSelection(ta, before, after = before) {
  const { selectionStart: a, selectionEnd: b, value } = ta;
  const sel = value.slice(a, b);
  // Already wrapped: unwrap.
  if (value.slice(a - before.length, a) === before && value.slice(b, b + after.length) === after) {
    ta.value = value.slice(0, a - before.length) + sel + value.slice(b + after.length);
    ta.selectionStart = a - before.length;
    ta.selectionEnd = b - before.length;
    return;
  }
  ta.value = value.slice(0, a) + before + sel + after + value.slice(b);
  ta.selectionStart = a + before.length;
  ta.selectionEnd = b + before.length;
}

/** Prefix each selected line (quotes). */
export function prefixLines(ta, prefix) {
  const { selectionStart: a, selectionEnd: b, value } = ta;
  const start = value.lastIndexOf("\n", a - 1) + 1;
  const block = value.slice(start, b);
  const next = block.split("\n").map(l => l.startsWith(prefix) ? l.slice(prefix.length) : prefix + l).join("\n");
  ta.value = value.slice(0, start) + next + value.slice(b);
  ta.selectionStart = start;
  ta.selectionEnd = start + next.length;
}
