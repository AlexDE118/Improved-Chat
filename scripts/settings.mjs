export const MODULE_ID = "improved-chat";

/** The id this module had before 3.0. Its settings are carried over once, and
 *  data it saved on messages, users and actors is still read. */
export const LEGACY_ID = "floating-chat";

/** This module's flags on a document, including those saved under the old id. */
export function mflags(doc) {
  const now = doc?.flags?.[MODULE_ID];
  const old = doc?.flags?.[LEGACY_ID];
  return old ? { ...old, ...(now ?? {}) } : (now ?? {});
}

/** Foundry's message styles (CONST.CHAT_MESSAGE_STYLES). */
export const CHAT_STYLE = { OTHER: 0, OOC: 1, IC: 2, EMOTE: 3 };

export const setting = (key) => {
  try { return game.settings.get(MODULE_ID, key); } catch (_) { return undefined; }
};
export const setSetting = (key, value) => game.settings.set(MODULE_ID, key, value);

export const FONT_MIN = 0.8;
export const FONT_MAX = 2;
export const FONT_STEP = 0.1;

/**
 * Most settings live in the Improved Chat settings window (the cogwheel in
 * the chat); Foundry's settings list only has a button that opens it, plus
 * the two that matter before the chat is open.
 */
export function registerSettings(onChange) {
  const reg = (key, data) => game.settings.register(MODULE_ID, key, { config: false, ...data });

  // ── Look ──
  reg("theme", {
    name: "Theme", scope: "client", type: String, default: "parchment",
    choices: { parchment: "Parchment (warm brown, serif)", slate: "Slate (dark grey, sans-serif)" },
    onChange: () => onChange.look(),
  });
  reg("fontScale", {
    name: "Text size", scope: "client", type: Number, default: 1,
    range: { min: FONT_MIN, max: FONT_MAX, step: FONT_STEP },
    onChange: () => onChange.look(),
  });

  // ── Messages ──
  reg("groupOOC", {
    name: "Group OOC messages",
    hint: "Messages in a row from the same player on the OOC tab share one name and picture.",
    scope: "client", type: Boolean, default: true,
    onChange: () => onChange.redecorate(),
  });
  reg("rollsInIC", {
    name: "Show rolls in IC too",
    hint: "Public rolls also appear in the IC tab, in the flow of the story. Handy for D&D; busy for systems with many test cards.",
    scope: "client", type: Boolean, default: false,
    onChange: () => onChange.reload(),
  });
  reg("typingIndicator", {
    name: "Typing indicator",
    hint: "Shows who is typing (and on which tab). Others see you typing while this is on.",
    scope: "client", type: Boolean, default: true,
    onChange: () => onChange.look(),
  });
  reg("fadeIdle", {
    name: "Fade out when quiet",
    hint: "With no new messages for a while, the chat slowly fades to fully transparent (and lets clicks through). A new message, or the mouse over it, brings it back.",
    scope: "client", type: Boolean, default: true,
    onChange: () => onChange.wake(),
  });
  reg("fadeMinutes", {
    name: "Fade out after (minutes)", scope: "client", type: Number, default: 3,
    range: { min: 0.5, max: 30, step: 0.5 },
    onChange: () => onChange.wake(),
  });
  reg("fadeSeconds", {
    name: "Fade duration (seconds)", scope: "client", type: Number, default: 10,
    range: { min: 1, max: 60, step: 1 },
  });

  // ── Sounds ──
  reg("mentionSound", {
    name: "Ping when mentioned",
    hint: "A ping when someone @mentions you or your character.",
    scope: "client", type: Boolean, default: true,
    onChange: () => onChange.look(),
  });
  reg("messageSound", {
    name: "Typewriter on new messages",
    hint: "A short typewriter sound when someone else sends a message.",
    scope: "client", type: Boolean, default: false,
    onChange: () => onChange.look(),
  });
  reg("soundVolume", {
    name: "Sound volume", scope: "client", type: Number, default: 0.8,
    range: { min: 0, max: 1, step: 0.05 },
  });

  // ── World (GM) ──
  reg("narratorImage", {
    name: "Narrator picture",
    hint: "Beside the GM's narration and messages with no character.",
    scope: "world", type: String, default: "icons/svg/mystery-man.svg",
    filePicker: "image",
  });
  reg("portraitSource", {
    name: "Character pictures",
    hint: "Which picture stands for a character: its token art or its portrait.",
    scope: "world", type: String, default: "token",
    choices: { token: "Token art", actor: "Portrait" },
  });
  reg("pageSize", {
    name: "Messages per page",
    hint: "How many messages each tab shows before 'older messages' (scroll up for more).",
    scope: "world", type: Number, default: 50,
    range: { min: 10, max: 200, step: 10 },
  });
  reg("customEmoji", {
    name: "Custom emoji",
    scope: "world", type: Array, default: [],
  });

  // ── In Foundry's own settings list ──
  reg("sidebarButton", {
    name: "Button in the chat sidebar",
    hint: "Adds an Improved Chat button beside the chat controls.",
    scope: "client", config: true, type: Boolean, default: true,
    requiresReload: true,
  });
  reg("openOnLogin", {
    name: "Open on login",
    hint: "Opens Improved Chat when you join the game.",
    scope: "client", config: true, type: Boolean, default: false,
  });

  // ── Remembered (not shown) ──
  reg("windowState", {
    scope: "client", type: Object,
    default: { left: null, top: null, width: 420, height: 580, inputHeight: 96, tab: "ic" },
  });
  reg("speakAs", {
    scope: "client", type: Object, default: { mode: "auto" },
    onChange: () => onChange.speaker(),
  });
  reg("lastSeen", { scope: "client", type: Object, default: {} });
  reg("migratedClient", { scope: "client", type: Boolean, default: false });
  reg("migratedWorld", { scope: "world", type: Boolean, default: false });

}
