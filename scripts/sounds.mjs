/**
 * Sounds: a ping when you (or your character) are @mentioned, and an
 * optional typewriter for other people's new messages. Both can be switched
 * on and off in the chat window's toolbar and in the settings window.
 */
import { MODULE_ID, setting, mflags } from "./settings.mjs";
import { classify } from "./classify.mjs";

export const SOUNDS = {
  ping: `modules/${MODULE_ID}/sounds/ping.ogg`,
  typewriter: `modules/${MODULE_ID}/sounds/typewriter.ogg`,
};

let lastTypewriter = 0;

export function playSound(kind) {
  const src = SOUNDS[kind];
  if (!src) return;
  const volume = Math.max(0, Math.min(1, Number(setting("soundVolume") ?? 0.8)));
  try {
    const AH = foundry.audio?.AudioHelper ?? globalThis.AudioHelper;
    AH?.play({ src, volume, autoplay: true, loop: false }, false);
  } catch (e) { console.warn("improved-chat | sound", e); }
}

/** Called for every new chat message. */
export function soundForMessage(msg) {
  const author = msg.author ?? game.users.get(msg.user);
  if (!author || author.id === game.user.id) return;
  if (!classify(msg)) return;                       // not visible to this user
  const mentioned = (mflags(msg).mentions ?? []).includes(game.user.id);
  if (mentioned && setting("mentionSound")) return playSound("ping");
  if (setting("messageSound")) {
    const now = Date.now();
    if (now - lastTypewriter < 1200) return;        // a burst of messages: one sound
    lastTypewriter = now;
    playSound("typewriter");
  }
}
