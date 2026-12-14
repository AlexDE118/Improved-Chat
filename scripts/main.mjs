/**
 * Improved Chat — module entry.
 *
 * Open it:
 *   - the "Improved Chat" button in the chat sidebar (if enabled),
 *   - the keybinding (Configure Controls → Improved Chat; Alt+C by default),
 *   - the "Open Improved Chat" macro in the module's compendium, or
 *   - a macro:  game.modules.get("improved-chat").api.toggle();
 * Also in the API: settings(), speakAs(), exportSessionLog(), registerAdapter().
 */
import { MODULE_ID, LEGACY_ID, registerSettings, setting, setSetting, mflags } from "./settings.mjs";
import { ImprovedChatApp } from "./app.mjs";
import { registerAdapter } from "./adapters.mjs";
import { initTyping } from "./typing.mjs";
import { initReactions } from "./reactions.mjs";
import { soundForMessage } from "./sounds.mjs";
import { ChatSettingsApp, openSettings } from "./settings-app.mjs";
import { openSpeakAs } from "./speak-as.mjs";
import { exportSessionLog } from "./session-log.mjs";

/** The open window (one at a time). */
let current = null;

async function open() {
  if (current?.rendered) {
    current.bringToFront?.();
    if (current.minimized) await current.maximize?.();
    current.idle?.wake();
    current.ta?.focus();
    return current;
  }
  current = new ImprovedChatApp();
  await current.render({ force: true });
  return current;
}

async function close() {
  if (current?.rendered) await current.close();
}

async function toggle() {
  return current?.rendered ? close() : open();
}

Hooks.once("init", () => {
  const app = () => (current?.rendered ? current : null);
  registerSettings({
    look: () => app()?.applyLook(),
    redecorate: () => app()?.decorate("ooc"),
    reload: () => app()?.reload(),
    wake: () => app()?.idle?.wake(),
    speaker: () => app()?.updateSpeaker(),
  });
  game.settings.registerMenu(MODULE_ID, "settingsMenu", {
    name: "Improved Chat settings",
    label: "Open settings",
    hint: "Look, messages, sounds, custom emoji and the session log. Also the cogwheel in the chat window.",
    icon: "fa-solid fa-gear",
    type: ChatSettingsApp,
    restricted: false,
  });

  game.keybindings.register(MODULE_ID, "toggle", {
    name: "Open / close Improved Chat",
    hint: "Opens Improved Chat, or closes it if it is open.",
    editable: [{ key: "KeyC", modifiers: ["Alt"] }],
    onDown: () => { toggle(); return true; },
    precedence: CONST.KEYBINDING_PRECEDENCE?.NORMAL ?? 0,
  });
  game.keybindings.register(MODULE_ID, "focus", {
    name: "Type in Improved Chat",
    hint: "Opens Improved Chat if needed and puts the cursor in its typing box.",
    editable: [],
    onDown: () => { open().then(app => app?.ta?.focus()); return true; },
  });
});

Hooks.once("ready", async () => {
  game.modules.get(MODULE_ID).api = {
    open, close, toggle,
    /** The open window, if any. */
    get app() { return current?.rendered ? current : null; },
    /** Special handling for a game system (see scripts/adapters.mjs). */
    registerAdapter,
    settings: openSettings,
    speakAs: openSpeakAs,
    exportSessionLog,
  };

  initTyping();
  initReactions();
  await migrateFromLegacy();

  if (setting("openOnLogin")) open();
});

/**
 * Before 3.0 this module's id was "floating-chat". Its settings are copied
 * over once (each player's own, and the world's by a GM), so nothing has to
 * be set up again. Messages, favorites and languages saved under the old id
 * are read as they are (see mflags).
 */
async function migrateFromLegacy() {
  const keys = [...game.settings.settings.entries()]
    .filter(([k]) => k.startsWith(`${MODULE_ID}.`))
    .map(([k, cfg]) => [k.slice(MODULE_ID.length + 1), cfg])
    .filter(([k]) => !k.startsWith("migrated"));
  const parse = (raw) => { try { return JSON.parse(raw); } catch (_) { return raw; } };

  if (!setting("migratedClient")) {
    for (const [key, cfg] of keys) {
      if (cfg.scope !== "client") continue;
      const raw = globalThis.localStorage?.getItem(`${LEGACY_ID}.${key}`);
      if (raw == null) continue;
      try { await setSetting(key, parse(raw)); } catch (e) { console.warn(`${MODULE_ID} | migrating ${key}`, e); }
    }
    await setSetting("migratedClient", true);
  }
  if (game.user.isGM && !setting("migratedWorld")) {
    const world = game.settings.storage.get("world");
    for (const [key, cfg] of keys) {
      if (cfg.scope !== "world") continue;
      const old = world?.getSetting?.(`${LEGACY_ID}.${key}`);
      if (old?.value == null) continue;
      try { await setSetting(key, parse(old.value)); } catch (e) { console.warn(`${MODULE_ID} | migrating ${key}`, e); }
    }
    await setSetting("migratedWorld", true);
  }
}

// Sounds (ping when mentioned, typewriter for new messages), and a note when
// you're mentioned while the window is closed.
Hooks.on("createChatMessage", (msg) => {
  soundForMessage(msg);
  const ids = mflags(msg).mentions ?? [];
  if (ids.includes(game.user.id) && msg.author?.id !== game.user.id && !current?.rendered) {
    ui.notifications.info(`${msg.author?.name ?? "Someone"} mentioned you in chat.`);
  }
});

// A small button beside the chat log's controls.
Hooks.on("renderChatLog", (app, html) => {
  if (!setting("sidebarButton")) return;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!root || root.querySelector(".fc-open-btn")) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "fc-open-btn";
  btn.dataset.tooltip = "Open Improved Chat (Alt+C)";
  btn.innerHTML = `<i class="fa-solid fa-comments"></i> Improved Chat`;
  btn.addEventListener("click", () => open());
  const anchor = root.querySelector("#chat-controls, .chat-controls, #chat-form, .chat-form");
  if (anchor) anchor.insertAdjacentElement("beforebegin", btn);
  else root.append(btn);
});
