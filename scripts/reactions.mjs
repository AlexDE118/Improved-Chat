/**
 * Reactions on messages: standard emoji and the GM's custom emoji
 * (Settings → Custom emoji; also usable in text as :name:).
 *
 * Only a message's author and the GM may change a message, so a reaction on
 * someone else's message is passed to the GM's client, which applies it.
 * With no GM online, you can still react to your own messages.
 */
import { MODULE_ID, setting, mflags } from "./settings.mjs";

const SOCKET = `module.${MODULE_ID}`;
const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));

export const STANDARD_EMOJI = ["👍", "❤️", "😂", "😮", "😢", "😡", "🎲", "💀", "⚔️", "🛡️", "🔥", "👀", "🤔", "🙏", "✅", "❌"];

/** [{ name, src }] — names are letters, digits, _ and -. */
export function customEmoji() {
  const list = setting("customEmoji");
  return Array.isArray(list) ? list.filter(e => e?.name && e?.src) : [];
}

export function emojiMap() {
  return Object.fromEntries(customEmoji().map(e => [e.name.toLowerCase(), e.src]));
}

export function validKey(key) {
  if (STANDARD_EMOJI.includes(key)) return true;
  const m = /^:([\w-]+):$/.exec(key ?? "");
  return !!(m && emojiMap()[m[1].toLowerCase()]);
}

/** How a reaction key looks: the emoji itself, or the custom picture. */
export function emojiHTML(key) {
  const m = /^:([\w-]+):$/.exec(key ?? "");
  if (m) {
    const src = emojiMap()[m[1].toLowerCase()];
    return src ? `<img class="fc-emoji" src="${esc(src)}" alt="${esc(key)}" title="${esc(key)}">` : esc(key);
  }
  return esc(key);
}

export function reactionsOf(msg) {
  const r = mflags(msg).reactions;
  return Array.isArray(r) ? r.filter(x => x?.k && Array.isArray(x.u) && x.u.length) : [];
}

const canChange = (msg, user = game.user) =>
  msg.canUserModify?.(user, "update") ?? (user.isGM || msg.author?.id === user.id);

/** Add or remove a user's reaction (done by someone allowed to change the message). */
export async function applyReaction(msg, key, userId) {
  if (!msg || !validKey(key)) return;
  const list = reactionsOf(msg).map(x => ({ k: x.k, u: [...x.u] }));
  let entry = list.find(x => x.k === key);
  if (!entry) list.push(entry = { k: key, u: [] });
  const i = entry.u.indexOf(userId);
  if (i === -1) entry.u.push(userId); else entry.u.splice(i, 1);
  await msg.update({ [`flags.${MODULE_ID}.reactions`]: list.filter(x => x.u.length) });
}

export async function toggleReaction(msg, key) {
  if (!msg) return;
  if (canChange(msg)) return applyReaction(msg, key, game.user.id);
  const gm = game.users.activeGM ?? game.users.find(u => u.isGM && u.active);
  if (!gm) return ui.notifications.warn("Reacting to someone else's message needs a GM online.");
  game.socket.emit(SOCKET, { type: "react", msgId: msg.id, key, userId: game.user.id });
}

/** The GM's client applies reactions sent by players. */
export function initReactions() {
  game.socket.on(SOCKET, async (data) => {
    if (data?.type !== "react") return;
    const me = game.users.activeGM ?? game.users.find(u => u.isGM && u.active);
    if (!me || me.id !== game.user.id) return;          // one GM does it
    const msg = game.messages.get(data.msgId);
    const user = game.users.get(data.userId);
    if (!msg || !user) return;
    // Only reactions on messages the user can see.
    const wh = msg.whisper ?? [];
    if (wh.length && !wh.includes(user.id) && msg.author?.id !== user.id) return;
    try { await applyReaction(msg, data.key, user.id); } catch (e) { console.warn("improved-chat | reaction", e); }
  });
}

export function closeEmojiPicker() {
  document.querySelector(".fc-emoji-pick")?.remove();
}

/** A small emoji palette by an element; calls onPick(key). */
export function openEmojiPicker(anchor, themeRoot, onPick) {
  closeEmojiPicker();
  const pick = document.createElement("div");
  pick.className = "fc-emoji-pick";
  const theme = themeRoot?.dataset?.fcTheme;
  if (theme) pick.dataset.fcTheme = theme;
  const custom = customEmoji();
  pick.innerHTML = `
    <div class="fc-emoji-grid">${STANDARD_EMOJI.map(e => `<button type="button" data-k="${esc(e)}">${esc(e)}</button>`).join("")}</div>
    ${custom.length ? `<div class="fc-emoji-sep">Custom</div>
      <div class="fc-emoji-grid">${custom.map(e => `<button type="button" data-k=":${esc(e.name)}:" title=":${esc(e.name)}:"><img src="${esc(e.src)}" alt=""></button>`).join("")}</div>` : ""}`;
  document.body.appendChild(pick);
  const r = anchor.getBoundingClientRect();
  const pr = pick.getBoundingClientRect();
  pick.style.left = Math.max(4, Math.min(window.innerWidth - pr.width - 4, r.right - pr.width)) + "px";
  pick.style.top = (r.top - pr.height - 4 > 4 ? r.top - pr.height - 4 : r.bottom + 4) + "px";
  pick.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-k]");
    if (!b) return;
    closeEmojiPicker(); off();
    onPick(b.dataset.k);
  });
  const off = () => {
    document.removeEventListener("pointerdown", outside, true);
    document.removeEventListener("keydown", key, true);
  };
  const outside = (e) => { if (!pick.contains(e.target) && e.target !== anchor) { closeEmojiPicker(); off(); } };
  const key = (e) => { if (e.key === "Escape") { closeEmojiPicker(); off(); } };
  setTimeout(() => {
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", key, true);
  }, 10);
}
