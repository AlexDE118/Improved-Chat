/**
 * Built-in typing indicator, over this module's socket.
 *
 * While you type, a small message goes to the others every so often; they
 * show "Bob is typing… (OOC)" for a few seconds. Typing on the Whispers tab
 * is only announced to the person you're whispering to (and the GMs).
 * Typing in Foundry's own chat is shown too when the Cautious Gamemaster's
 * Pack is active, as before.
 */
import { MODULE_ID, setting } from "./settings.mjs";

const SOCKET = `module.${MODULE_ID}`;
const CGMP = "CautiousGamemastersPack";
const SHOW_MS = 3500;

/** userId → { tab, timer } */
const typing = new Map();
const listeners = new Set();

function changed() {
  for (const fn of listeners) { try { fn(typing); } catch (e) { console.error(e); } }
}

function remote(userId, tab, stop = false) {
  if (!userId || userId === game.user.id) return;
  const prev = typing.get(userId);
  if (prev) clearTimeout(prev.timer);
  if (stop) { typing.delete(userId); return changed(); }
  typing.set(userId, {
    tab: tab ?? prev?.tab ?? null,
    timer: setTimeout(() => { typing.delete(userId); changed(); }, SHOW_MS),
  });
  changed();
}

export function initTyping() {
  game.socket.on(SOCKET, (data) => {
    if (data?.type !== "typing") return;
    if (Array.isArray(data.to) && data.to.length && !data.to.includes(game.user.id) && !game.user.isGM) return;
    remote(data.userId, data.tab, !!data.stop);
  });
  // Cautious Gamemaster's Pack: someone typing in the normal chat.
  if (game.modules.get(CGMP)?.active) {
    game.socket.on(`module.${CGMP}`, (data) => {
      const uid = data?.userId ?? data?.user ?? data?.senderId ?? data?.id ?? (typeof data === "string" ? data : null);
      if (uid && !typing.get(uid)?.tab) remote(uid, null);
    });
  }
}

/** Subscribe to changes; returns an unsubscribe function. */
export function onTypingChange(fn) {
  listeners.add(fn);
  fn(typing);
  return () => listeners.delete(fn);
}

let lastSent = 0;
/** Tell the others you're typing (throttled). `to` limits who is told. */
export function emitTyping(tab, to = null) {
  if (!setting("typingIndicator")) return;
  const now = Date.now();
  if (now - lastSent < 1500) return;
  lastSent = now;
  game.socket.emit(SOCKET, { type: "typing", userId: game.user.id, tab, to });
}

/** Tell the others you stopped (after sending, or emptying the box). */
export function emitStopTyping(tab, to = null) {
  if (!lastSent) return;
  lastSent = 0;
  game.socket.emit(SOCKET, { type: "typing", userId: game.user.id, tab, to, stop: true });
}
