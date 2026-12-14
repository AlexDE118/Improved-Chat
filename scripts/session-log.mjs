/**
 * Export the chat of a session to a journal entry: a ready-made recap.
 * Whispers are never included.
 */
import { CHAT_STYLE, mflags } from "./settings.mjs";
import { classify } from "./classify.mjs";
import { identity } from "./identity.mjs";
import { plainText } from "./format.mjs";

const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));
const SESSION_GAP = 4 * 3600 * 1000;

/** datetime-local value for a timestamp (local time). */
function localInput(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Where the latest session starts: after the last gap of 4+ hours. */
function latestSessionStart() {
  const ts = game.messages.contents.map(m => m.timestamp ?? 0).filter(Boolean).sort((a, b) => a - b);
  if (!ts.length) return Date.now() - 4 * 3600 * 1000;
  let start = ts.at(-1);
  for (let i = ts.length - 1; i > 0; i--) {
    if (ts[i] - ts[i - 1] > SESSION_GAP) { start = ts[i]; break; }
    start = ts[i - 1];
  }
  return start;
}

/** A message's content as journal HTML (our helper spans become plain). */
function cleanHTML(html) {
  const tmp = document.createElement("div");
  tmp.innerHTML = html ?? "";
  tmp.querySelectorAll(".fc-spoiler").forEach(s => s.replaceWith(...s.childNodes));
  tmp.querySelectorAll(".fc-mention").forEach(s => s.replaceWith(document.createTextNode(s.textContent)));
  tmp.querySelectorAll("blockquote.fc-quote").forEach(b => b.removeAttribute("class"));
  return tmp.innerHTML.trim();
}

function lineFor(msg, { ooc, rolls }) {
  const tab = classify(msg);
  if (!tab || tab === "whispers") return null;
  const f = mflags(msg);
  const { name } = identity(msg, tab);
  if (tab === "rolls") {
    if (!rolls || msg.isContentVisible === false) return null;
    const total = msg.rolls?.[0]?.total;
    const what = plainText(msg.flavor) || "a roll";
    const result = total ?? plainText(msg.content).slice(0, 80);
    return `<p><strong>${esc(name)}</strong> — ${esc(what)}: <strong>${esc(result)}</strong></p>`;
  }
  if (tab === "ooc") {
    if (!ooc) return null;
    return `<p style="opacity:.65"><em>[OOC] ${esc(name)}: ${esc(plainText(msg.content))}</em></p>`;
  }
  const body = cleanHTML(msg.content);
  if (f.narration) return `<p style="text-align:center"><em>${body}</em></p>`;
  const lang = f.language ? ` <em>(in ${esc(f.language)})</em>` : "";
  if (msg.style === CHAT_STYLE.EMOTE) return `<p><em>${body}</em>${lang}</p>`;
  return `<p><strong>${esc(name)}</strong>${lang}: ${body}</p>`;
}

export function canExport() {
  return game.user.isGM || !!game.user.can?.("JOURNAL_CREATE");
}

export async function exportSessionLog() {
  if (!canExport()) return ui.notifications.warn("You don't have permission to create journal entries.");
  const from0 = latestSessionStart();
  const to0 = Date.now();
  const day = new Date(from0).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
  const result = await foundry.applications.api.DialogV2.prompt({
    window: { title: "Export session log", icon: "fa-solid fa-book" },
    content: `
      <div class="form-group"><label>Title</label><input type="text" name="title" value="Session — ${esc(day)}"></div>
      <div class="form-group"><label>From</label><input type="datetime-local" name="from" value="${localInput(from0)}"></div>
      <div class="form-group"><label>To</label><input type="datetime-local" name="to" value="${localInput(to0)}"></div>
      <div class="form-group"><label><input type="checkbox" name="ooc"> Include OOC messages</label></div>
      <div class="form-group"><label><input type="checkbox" name="rolls" checked> Include rolls</label></div>
      <p style="opacity:.7;font-size:.9em">Whispers are never included. "From" starts at the latest session (after a break of 4+ hours).</p>`,
    ok: {
      label: "Create journal entry", icon: "fa-solid fa-book",
      callback: (event, button) => {
        const f = button.form.elements;
        return { title: f.title.value, from: f.from.value, to: f.to.value, ooc: f.ooc.checked, rolls: f.rolls.checked };
      },
    },
    rejectClose: false,
  });
  if (!result) return;
  const from = result.from ? new Date(result.from).getTime() : 0;
  const to = result.to ? new Date(result.to).getTime() + 59_999 : Date.now();

  const msgs = game.messages.contents
    .filter(m => (m.timestamp ?? 0) >= from && (m.timestamp ?? 0) <= to)
    .sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0));
  const parts = [];
  let lastDay = null;
  for (const m of msgs) {
    const line = lineFor(m, result);
    if (!line) continue;
    const d = new Date(m.timestamp).toDateString();
    if (d !== lastDay) {
      parts.push(`<h3>${esc(new Date(m.timestamp).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" }))}</h3>`);
      lastDay = d;
    }
    parts.push(line);
  }
  if (!parts.length) return ui.notifications.warn("No messages in that time range.");

  const JE = globalThis.JournalEntry?.implementation ?? globalThis.JournalEntry;
  const entry = await JE.create({
    name: result.title || "Session log",
    pages: [{ name: result.title || "Session log", type: "text", text: { content: parts.join("\n"), format: 1 } }],
  });
  ui.notifications.info(`Session log created: ${entry?.name}.`);
  entry?.sheet?.render(true);
  return entry;
}
