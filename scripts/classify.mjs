/** Which tab(s) a message belongs on. */
import { CHAT_STYLE, setting, mflags } from "./settings.mjs";
import { adapter } from "./adapters.mjs";

/** The tab a message belongs on, or null if this user can't see it. */
export function classify(msg) {
  if (!msg) return null;
  const whispered = (msg.whisper?.length ?? 0) > 0;
  if (whispered) {
    const canSee = game.user.isGM || msg.isAuthor || msg.whisper.includes(game.user.id);
    if (!canSee) return null;
  }
  // Rolls first: a private (GM-only) roll is still a roll.
  if (adapter().isRoll(msg)) return "rolls";
  if (whispered) return "whispers";
  const mine = mflags(msg);
  const chatedit = msg.flags?.chatedit;
  if (mine.narration) return "ic";
  // Sent or moved (Move to OOC / IC) with this module: that decides.
  if (mine.ooc === true) return "ooc";
  if (mine.ooc === false) return "ic";
  // Chat Edit's "Make Out of / In Character".
  if (chatedit?.ooc === true) return "ooc";
  if (chatedit?.ooc === false) return "ic";
  if (msg.style === CHAT_STYLE.OOC) return "ooc";
  return "ic";
}

/**
 * Every tab a message is shown on: its own tab, and IC too for public rolls
 * when "Show rolls in IC" is on.
 */
export function tabsOf(msg) {
  const t = classify(msg);
  if (!t) return [];
  if (t === "rolls" && setting("rollsInIC") && !(msg.whisper?.length) && msg.isContentVisible !== false) {
    return ["rolls", "ic"];
  }
  return [t];
}
