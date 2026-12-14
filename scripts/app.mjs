/**
 * Improved Chat — the floating chat window.
 *
 * Tabs: IC / OOC / Rolls / Whispers, each with unread badges. Messages are
 * drawn by Foundry's own renderer (or as the system adapter says), so system
 * cards work. Typing supports formatting, @mentions, replies, editing,
 * reactions, speaking as a character, languages, narration (/desc) and
 * Foundry's commands (/r, /w, /em, /ooc, [[1d10]], /table...).
 */
import { MODULE_ID, CHAT_STYLE, setting, setSetting, FONT_MIN, FONT_MAX, FONT_STEP, mflags } from "./settings.mjs";
import {
  identity, icSpeaker, playerColor, mentionables, authorOf, narratorImage, MENTION_RANK,
  NARRATOR, speakerActor, currentSpeakerInfo,
} from "./identity.mjs";
import { formatTyped, htmlToText, plainText, wrapSelection, prefixLines, escapeHTML } from "./format.mjs";
import { adapter } from "./adapters.mjs";
import { classify, tabsOf } from "./classify.mjs";
import { emitTyping, emitStopTyping, onTypingChange } from "./typing.mjs";
import { showMenu, closeMenu, systemOptions, cardActionOptions } from "./context-menu.mjs";
import { reactionsOf, toggleReaction, emojiHTML, emojiMap, openEmojiPicker, closeEmojiPicker } from "./reactions.mjs";
import { languagesOf, editLanguages } from "./languages.mjs";
import { openSpeakAs, setSpeakAs, speakerFor } from "./speak-as.mjs";
import { openSettings } from "./settings-app.mjs";


export const TABS = ["ic", "ooc", "rolls", "whispers"];
const TAB_LABEL = { ic: "IC", ooc: "OOC", rolls: "Rolls", whispers: "Whispers" };
const PLACEHOLDER = {
  ic: "Say something in character…",
  ooc: "Out of character…",
  rolls: "A dice formula (e.g. 1d100, 2d10+3) or any /command…",
  whispers: "A private message…",
};
const GROUP_MS = 5 * 60 * 1000;
const MENTION_ROWS = 5;

const TE = () => foundry.applications?.ux?.TextEditor?.implementation ?? globalThis.TextEditor;
const esc = (s) => (foundry.utils?.escapeHTML ?? escapeHTML)(String(s ?? ""));

// ── HELPERS ───────────────────────────────────────────────────────────────────

/** How the message body is drawn: our own text, the system's raw card, or Foundry's renderer. */
function renderMode(msg) {
  if (mflags(msg).source != null) return "talk";
  const style = msg.style;
  if ([CHAT_STYLE.IC, CHAT_STYLE.OOC, CHAT_STYLE.EMOTE].includes(style) && !msg.isRoll) return "talk";
  return adapter().renderMode(msg) === "content" ? "content" : "native";
}

function canModify(msg) {
  return game.user.isGM || msg.isAuthor;
}

function canEdit(msg) {
  if (!msg || !canModify(msg)) return false;
  if (adapter().isRoll(msg)) return false;
  if (mflags(msg).source != null) return true;
  if ([CHAT_STYLE.IC, CHAT_STYLE.OOC, CHAT_STYLE.EMOTE].includes(msg.style)) return true;
  // A whisper typed in the normal chat: plain text, no card.
  return (msg.whisper?.length ?? 0) > 0 && !/<(div|button|table|section|form|img|ol|ul)\b/i.test(msg.content ?? "");
}

function timeAgo(ts) {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

function dayLabel(ts) {
  const d = new Date(ts);
  const today = new Date();
  const yest = new Date(Date.now() - 86400000);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yest.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, {
    weekday: "long", day: "numeric", month: "long",
    ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}),
  });
}

/** Decode an inline roll's data-roll attribute. */
function rollDataOf(a) {
  const raw = a.dataset?.roll;
  if (!raw) return null;
  for (const dec of [decodeURIComponent, globalThis.unescape, (s) => s]) {
    try { return JSON.parse(dec(raw)); } catch (_) {}
  }
  return null;
}

/** The inline rolls of some chat HTML, in order (kept when a message is edited). */
function inlineRollsOf(html) {
  const tmp = document.createElement("div");
  tmp.innerHTML = html ?? "";
  return [...tmp.querySelectorAll("a.inline-roll")].map(a => {
    let formula = rollDataOf(a)?.formula ?? "";
    if (!formula) formula = (a.getAttribute("title") ?? a.dataset.tooltip ?? "").replace(/\s*=.*$/, "");
    return { formula, html: a.outerHTML };
  });
}

/** Users a whisper target names: "gm", "players", a player or a character. */
function resolveTargets(spec) {
  const names = spec.replace(/^\[|\]$/g, "").split(",").map(s => s.trim()).filter(Boolean);
  const ids = new Set();
  for (const n of names) {
    const low = n.toLowerCase();
    if (low === "gm" || low === "gms") { game.users.filter(u => u.isGM).forEach(u => ids.add(u.id)); continue; }
    if (low === "players") { game.users.filter(u => !u.isGM).forEach(u => ids.add(u.id)); continue; }
    const user = game.users.find(u => u.name.toLowerCase() === low)
              ?? game.users.find(u => u.character?.name?.toLowerCase() === low);
    if (!user) return null;
    ids.add(user.id);
  }
  return ids.size ? [...ids] : null;
}

const SHELL = `
<div class="fc-root">
  <nav class="fc-tabs">
    ${TABS.map(t => `<button type="button" class="fc-tab" data-tab="${t}">${TAB_LABEL[t]}</button>`).join("")}
    <button type="button" class="fc-tool" data-tool="search" title="Search this tab"><i class="fas fa-magnifying-glass"></i></button>
    <button type="button" class="fc-tool" data-tool="settings" title="Improved Chat settings"><i class="fas fa-gear"></i></button>
  </nav>
  <div class="fc-search" hidden>
    <i class="fas fa-magnifying-glass"></i>
    <input type="search" class="fc-search-input" placeholder="Search…" autocomplete="off">
    <span class="fc-search-count"></span>
    <button type="button" class="fc-search-close" title="Close search (Esc)"><i class="fas fa-times"></i></button>
  </div>
  <div class="fc-panels">
    ${TABS.map(t => `<div class="fc-panel" data-tab="${t}"></div>`).join("")}
    <div class="fc-results" hidden></div>
    <button type="button" class="fc-scroll-btn" title="Scroll to the newest"><i class="fas fa-chevron-down"></i></button>
  </div>
  <div class="fc-typing">
    <span class="fc-typing-text"></span>
    <span class="fc-typing-dot" title="Lit while others can see you typing"></span>
  </div>
  <div class="fc-handle" title="Drag to resize the typing area"><div class="fc-grip"></div></div>
  <div class="fc-iarea">
    <div class="fc-reply-bar" hidden>
      <i class="fas fa-reply"></i>
      <span class="fc-reply-text"></span>
      <button type="button" class="fc-reply-cancel" title="Cancel the reply (Esc)"><i class="fas fa-times"></i></button>
    </div>
    <div class="fc-toolbar">
      <button type="button" class="fc-tbtn" data-fmt="bold" title="Bold — **text** (Ctrl+B)"><i class="fas fa-bold"></i></button>
      <button type="button" class="fc-tbtn" data-fmt="italic" title="Italic — *text* (Ctrl+I)"><i class="fas fa-italic"></i></button>
      <button type="button" class="fc-tbtn" data-fmt="underline" title="Underline — __text__ (Ctrl+U)"><i class="fas fa-underline"></i></button>
      <button type="button" class="fc-tbtn" data-fmt="strike" title="Strikethrough — ~~text~~"><i class="fas fa-strikethrough"></i></button>
      <button type="button" class="fc-tbtn" data-fmt="code" title="Code — \`text\`"><i class="fas fa-code"></i></button>
      <button type="button" class="fc-tbtn" data-fmt="spoiler" title="Spoiler (click to reveal) — ||text||"><i class="fas fa-eye-slash"></i></button>
      <button type="button" class="fc-tbtn" data-fmt="quote" title="Quote — > at the start of a line"><i class="fas fa-quote-left"></i></button>
      <button type="button" class="fc-tbtn" data-fmt="mention" title="Mention a player or character — @name"><i class="fas fa-at"></i></button>
      <button type="button" class="fc-tbtn" data-fmt="emoji" title="Emoji"><i class="fas fa-face-smile"></i></button>
      <span class="fc-spacer"></span>
      <button type="button" class="fc-tbtn fc-snd" data-snd="mentionSound" title="Ping when mentioned"><i class="fas fa-bell"></i></button>
      <button type="button" class="fc-tbtn fc-snd" data-snd="messageSound" title="Typewriter on new messages"><i class="fas fa-comment-dots"></i></button>
      <span class="fc-sep"></span>
      <button type="button" class="fc-tbtn fc-font-down" title="Smaller text">A−</button>
      <span class="fc-font-val" title="Text size"></span>
      <button type="button" class="fc-tbtn fc-font-up" title="Larger text">A+</button>
    </div>
    <div class="fc-ta-wrap">
      <textarea class="fc-ta" spellcheck="true"></textarea>
    </div>
    <div class="fc-ibar">
      <button type="button" class="fc-speaker" title="Speak as… (drop a character here too)">
        <img alt=""><span class="fc-speaker-name"></span><i class="fas fa-caret-down"></i>
      </button>
      <label class="fc-lang" title="Speaks in…">
        <i class="fas fa-language"></i><select class="fc-lang-sel"></select>
      </label>
      <label class="fc-to" title="Who the whisper goes to">To <select class="fc-to-sel"></select></label>
      <span class="fc-hint">Enter send · Alt+Enter OOC · Shift+Enter new line · ↑ history · Ctrl+↑ edit last</span>
      <button type="button" class="fc-ooc-send" title="Send out of character (Alt+Enter)">OOC</button>
      <button type="button" class="fc-send">Send</button>
    </div>
  </div>
  <ul class="fc-mention-pop" hidden></ul>
</div>`;

export class ImprovedChatApp extends foundry.applications.api.ApplicationV2 {

  static DEFAULT_OPTIONS = {
    id: "improved-chat",
    classes: ["fc-window"],
    tag: "div",
    window: { title: "Improved Chat", icon: "fa-solid fa-comments", resizable: true, minimizable: true },
    position: { width: 440, height: 600 },
  };

  constructor(options = {}) {
    const st = setting("windowState") ?? {};
    const position = { width: st.width || 440, height: st.height || 600 };
    if (Number.isFinite(st.left)) position.left = Math.max(0, Math.min(st.left, window.innerWidth - 200));
    if (Number.isFinite(st.top)) position.top = Math.max(0, Math.min(st.top, window.innerHeight - 100));
    super(foundry.utils.mergeObject({ position }, options));
    this.tabs = Object.fromEntries(TABS.map(t => [t, { msgs: [], hidden: 0, loading: false, gm: false, mention: false, count: 0 }]));
    this.activeTab = TABS.includes(st.tab) ? st.tab : "ic";
    this.inputHeight = st.inputHeight || 104;
    this.drafts = Object.fromEntries(TABS.map(t => [t, ""]));
    this.history = [];
    this.histIdx = null;
    this.replyTo = null;
    this.editing = null;
    this.toChosen = null;
    this.langChoice = {};
    this.cleanups = [];
    this.built = false;
    // "New messages" line: messages after this time, per tab.
    const seen = setting("lastSeen") ?? {};
    this.lastSeen = { ...seen };
    this.newSince = Object.fromEntries(TABS.map(t => [t, Number.isFinite(seen[t]) ? seen[t] : null]));
  }

  // ── APPLICATION ─────────────────────────────────────────────────────────────

  async _renderHTML() { return SHELL; }

  _replaceHTML(result, content) {
    if (this.built) return;
    content.innerHTML = result;
    this.built = true;
  }

  async _onFirstRender(context, options) {
    await super._onFirstRender?.(context, options);
    await this.setup();
  }

  setPosition(position) {
    const r = super.setPosition(position);
    this.saveStateSoon();
    return r;
  }

  _onClose(options) {
    super._onClose?.(options);
    for (const fn of this.cleanups) { try { fn(); } catch (e) { console.error(e); } }
    this.cleanups = [];
    closeMenu();
    closeEmojiPicker();
    emitStopTyping(this.activeTab);
    this.markSeen(this.activeTab);
    this.saveState();
  }

  saveStateSoon() {
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this.saveState(), 600);
  }

  saveState() {
    if (this.rendered && !this.minimized) {
      const p = this.position ?? {};
      const st = {
        left: p.left, top: p.top, width: p.width, height: p.height,
        inputHeight: this.inputHeight, tab: this.activeTab,
      };
      const prev = setting("windowState") ?? {};
      if (JSON.stringify(prev) !== JSON.stringify(st)) setSetting("windowState", st).catch(() => {});
    }
    const seen = setting("lastSeen") ?? {};
    if (JSON.stringify(seen) !== JSON.stringify(this.lastSeen)) setSetting("lastSeen", { ...this.lastSeen }).catch(() => {});
  }

  markSeen(tab) {
    this.lastSeen[tab] = Date.now();
    this.saveStateSoon();
  }

  // ── SETUP ───────────────────────────────────────────────────────────────────

  q(sel) { return this.element.querySelector(sel); }
  panel(tab) { return this.element.querySelector(`.fc-panel[data-tab="${tab}"]`); }
  tabBtn(tab) { return this.element.querySelector(`.fc-tab[data-tab="${tab}"]`); }
  msgEl(id, tab = null) {
    const scope = tab ? this.panel(tab) : this.element;
    return scope?.querySelector(`.fc-msg[data-message-id="${id}"]`) ?? null;
  }

  async setup() {
    const el = this.element;
    this.root = this.q(".fc-root");
    this.ta = this.q(".fc-ta");
    this.toSel = this.q(".fc-to-sel");
    this.langSel = this.q(".fc-lang-sel");
    this.q(".fc-iarea").style.height = this.inputHeight + "px";
    if (game.user.isGM) this.q(".fc-hint").textContent += " · /desc narrate";
    this.applyLook();
    this.checkStylesheet();

    el.querySelectorAll(".fc-tab").forEach(b => b.addEventListener("click", () => this.switchTab(b.dataset.tab)));
    el.querySelector('[data-tool="settings"]').addEventListener("click", () => openSettings());
    el.querySelector('[data-tool="search"]').addEventListener("click", () => this.toggleSearch());

    this.collect();
    this.switchTab(this.activeTab, { initial: true });
    await Promise.all(TABS.map(t => this.seed(t)));
    this.scrollToNewOrBottom(this.activeTab);

    this.bindPanels();
    this.bindInput();
    this.bindSearch();
    this.bindHooks();
    this.bindTyping();
    this.bindHandle();
    this.bindIdle();

    const ts = setInterval(() => {
      el.querySelectorAll(".fc-ts[data-ts]").forEach(s => { s.textContent = timeAgo(Number(s.dataset.ts)); });
    }, 60_000);
    this.cleanups.push(() => clearInterval(ts));

    // Reply to whoever whispered last.
    const lastWh = this.tabs.whispers.msgs.at(-1);
    if (lastWh) this.suggestWhisperTarget(lastWh);
    this.updateInputBar();
  }

  /** Sort every message into its tab(s). */
  collect() {
    for (const t of TABS) this.tabs[t].msgs = [];
    for (const msg of game.messages.contents) {
      for (const t of tabsOf(msg)) this.tabs[t].msgs.push(msg);
    }
  }

  /** Redraw everything (after "Show rolls in IC" changes). */
  async reload() {
    this.collect();
    await Promise.all(TABS.map(t => this.seed(t)));
    this.scrollBottom(this.activeTab);
  }

  /** Theme, text size, typing bar, sound toggles. */
  applyLook() {
    if (!this.root) return;
    const scale = Number(setting("fontScale")) || 1;
    this.element.dataset.fcTheme = setting("theme") || "parchment";
    this.element.style.setProperty("--fc-scale", String(scale));
    const val = this.q(".fc-font-val");
    if (val) val.textContent = Math.round(scale * 100) + "%";
    this.q(".fc-typing")?.classList.toggle("fc-typing-enabled", !!setting("typingIndicator"));
    this.element.querySelectorAll(".fc-snd").forEach(b => {
      const on = !!setting(b.dataset.snd);
      b.classList.toggle("fc-on", on);
      const what = b.dataset.snd === "mentionSound" ? "Ping when mentioned" : "Typewriter on new messages";
      b.title = `${what}: ${on ? "on" : "off"} (click to switch)`;
    });
  }

  /** An old stylesheet kept by the browser cache breaks the layout: say so. */
  checkStylesheet() {
    try {
      const v = getComputedStyle(this.root).getPropertyValue("--fc-css-version").trim();
      if (v === "6") return;   // raise with --fc-css-version in the stylesheet
      ui.notifications.warn(
        "Improved Chat: the window's styles are out of date (an older copy is cached). "
        + "Reload with Ctrl+F5 (Cmd+Shift+R on a Mac); in the desktop app, close it fully and open it again.",
        { permanent: true });
    } catch (_) {}
  }

  async changeFont(dir) {
    const cur = Number(setting("fontScale")) || 1;
    const next = Math.round(Math.min(FONT_MAX, Math.max(FONT_MIN, cur + dir * FONT_STEP)) * 10) / 10;
    if (next !== cur) await setSetting("fontScale", next);
    this.applyLook();
  }

  // ── TABS & UNREAD ───────────────────────────────────────────────────────────

  switchTab(tab, { initial = false } = {}) {
    const prev = this.activeTab;
    const hadUnread = this.tabs[tab].count > 0;
    this.clearTabNew(tab);
    if (tab !== prev && !initial) {
      this.drafts[prev] = this.ta?.value ?? "";
      if (this.ta) this.ta.value = this.drafts[tab] ?? "";
      this.histIdx = null;
      emitStopTyping(prev);
      // Leaving a tab: what was there is read.
      this.markSeen(prev);
      this.newSince[prev] = null;
      if (this.panel(prev)) this.decorate(prev);
    }
    this.activeTab = tab;
    for (const t of TABS) {
      this.tabBtn(t)?.classList.toggle("fc-tab-on", t === tab);
      this.panel(t)?.classList.toggle("fc-active", t === tab);
    }
    if (this.searchOpen) this.runSearch();
    this.updateInputBar();
    if (!initial) {
      if (hadUnread) this.decorate(tab);
      this.scrollToNewOrBottom(tab);
    }
    this.saveStateSoon();
  }

  markTabNew(tab, { gm = false, mention = false, ts = Date.now() } = {}) {
    if (this.activeTab === tab) return;
    const s = this.tabs[tab];
    if (s.count === 0 && this.newSince[tab] == null) this.newSince[tab] = ts - 1;
    s.count += 1;
    s.gm ||= gm;
    s.mention ||= mention;
    const b = this.tabBtn(tab);
    if (!b) return;
    b.dataset.newCount = String(s.count);
    b.classList.add("fc-tab-new");
    b.classList.toggle("fc-tab-new-gm", s.gm && !s.mention);
    b.classList.toggle("fc-tab-new-mention", s.mention);
  }

  clearTabNew(tab) {
    Object.assign(this.tabs[tab], { count: 0, gm: false, mention: false });
    const b = this.tabBtn(tab);
    if (!b) return;
    b.dataset.newCount = "";
    b.classList.remove("fc-tab-new", "fc-tab-new-gm", "fc-tab-new-mention");
  }

  // ── DRAWING MESSAGES ────────────────────────────────────────────────────────

  /** A message element (filled in asynchronously; `ready` resolves when done). */
  buildMessage(msg, tab) {
    const { name, img } = identity(msg, tab);
    const mode = renderMode(msg);
    const f = mflags(msg);
    const author = authorOf(msg);
    const mentioned = (f.mentions ?? []).includes(game.user.id) && author?.id !== game.user.id;

    const el = document.createElement("div");
    el.className = "fc-msg";
    if (mode === "content") el.classList.add("chat-message", "message");
    if (msg.style === CHAT_STYLE.EMOTE) el.classList.add("fc-emote");
    if (f.narration) el.classList.add("fc-narration");
    if (mentioned) el.classList.add("fc-mentioned");
    if ((msg.whisper?.length ?? 0) > 0) el.classList.add("fc-whisper");
    el.dataset.messageId = msg.id;
    el.dataset.msgId = msg.id;
    el.dataset.author = author?.id ?? "";
    el.dataset.ts = String(msg.timestamp ?? 0);
    el.style.setProperty("--fc-player", playerColor(msg));

    const when = new Date(msg.timestamp ?? Date.now());
    const toLine = (msg.whisper?.length ?? 0) > 0
      ? msg.whisper.map(id => { const u = game.users.get(id); return u?.isGM ? "GM" : u?.name; })
          .filter((v, i, a) => v && a.indexOf(v) === i).join(", ")
      : "";

    el.innerHTML = `
      <img class="fc-av" alt="">
      <div class="fc-bd">
        <div class="fc-hd">
          <span class="fc-nm"></span>
          ${toLine ? `<span class="fc-to-line" title="Whispered to"><i class="fas fa-arrow-right"></i> ${esc(toLine)}</span>` : ""}
          <span class="fc-ts" data-ts="${msg.timestamp ?? 0}" title="${esc(when.toLocaleString())}">${timeAgo(msg.timestamp ?? Date.now())}</span>
          ${f.editedAt ? `<span class="fc-edited" title="Edited ${esc(new Date(f.editedAt).toLocaleString())}">(edited)</span>` : ""}
        </div>
        ${f.replyTo ? `<div class="fc-reply-ref" data-ref-id="${esc(f.replyTo.id)}" title="Go to the message">
            <i class="fas fa-reply"></i><b>${esc(f.replyTo.name)}</b> <span>${esc(f.replyTo.text)}</span></div>` : ""}
        ${f.language ? `<div class="fc-lang-line"><i class="fas fa-language"></i> speaks in <b>${esc(f.language)}</b></div>` : ""}
        <div class="fc-fl" hidden></div>
        <div class="fc-ct"></div>
        ${this.reactionsHTML(msg)}
      </div>
      <div class="fc-acts">
        <button type="button" data-fc="react" title="React"><i class="fas fa-face-smile"></i></button>
        <button type="button" data-fc="reply" title="Reply"><i class="fas fa-reply"></i></button>
        ${canEdit(msg) ? `<button type="button" data-fc="edit" title="Edit"><i class="fas fa-pen"></i></button>` : ""}
        <button type="button" data-fc="more" title="More"><i class="fas fa-ellipsis-h"></i></button>
      </div>`;
    el.querySelector(".fc-nm").textContent = name;
    el.querySelector(".fc-nm").title = tab === "ooc" ? (msg.alias ?? "") : (author?.name ?? "");
    const av = el.querySelector(".fc-av");
    av.addEventListener("error", () => { if (av.src.endsWith(narratorImage())) return; av.src = narratorImage(); }, { once: true });
    av.src = img;

    const ready = this.fillContent(msg, el, mode).catch(err => {
      console.error("improved-chat | drawing message", msg.id, err);
      el.querySelector(".fc-ct").innerHTML = msg.content ?? "";
    });
    return { el, ready };
  }

  reactionsHTML(msg) {
    const list = reactionsOf(msg);
    if (!list.length) return "";
    const name = (id) => game.users.get(id)?.name ?? "?";
    return `<div class="fc-reacts">${list.map(r => `
      <button type="button" class="fc-react${r.u.includes(game.user.id) ? " fc-mine" : ""}" data-fc="react-toggle"
              data-k="${esc(r.k)}" title="${esc(r.u.map(name).join(", "))}">${emojiHTML(r.k)}<span>${r.u.length}</span></button>`).join("")}
      <button type="button" class="fc-react fc-react-add" data-fc="react" title="Add a reaction"><i class="fas fa-plus"></i></button>
    </div>`;
  }

  async fillContent(msg, el, mode) {
    const ct = el.querySelector(".fc-ct");
    const fl = el.querySelector(".fc-fl");
    const setFlavor = (html) => { if (html) { fl.innerHTML = html; fl.hidden = false; } };

    // Blind / private results the user isn't allowed to see.
    if (msg.isContentVisible === false) {
      const who = authorOf(msg)?.name ?? "Someone";
      ct.innerHTML = `<em class="fc-hidden-roll"><i class="fas fa-eye-slash"></i> ${esc(who)} rolled privately — only the GM sees the result.</em>`;
      return;
    }

    if (mode === "talk") {
      setFlavor(msg.flavor);
      let html = msg.content ?? "";
      try {
        html = await TE().enrichHTML(html, { secrets: msg.isOwner, rolls: false, relativeTo: msg });
      } catch (_) {}
      ct.innerHTML = html;
      ct.classList.add("fc-text");
      if (!/<[a-z!/]/i.test(msg.content ?? "") && /\n/.test(msg.content ?? "")) ct.classList.add("fc-plain");
      return;
    }

    ct.classList.add("fc-card");
    if (mode === "content") {
      setFlavor(msg.flavor);
      ct.innerHTML = msg.content ?? "";
      return;
    }

    // Native: Foundry's renderer, with the system's listeners attached.
    let html = null;
    try {
      html = typeof msg.renderHTML === "function" ? await msg.renderHTML({ canDelete: false, canClose: false })
           : await msg.getHTML?.();
    } catch (err) {
      console.warn("improved-chat | renderHTML failed, showing content", err);
    }
    if (html && !(html instanceof HTMLElement)) html = html[0] ?? null;   // jQuery (old)
    if (html) {
      html.classList.add("fc-native");
      ct.replaceChildren(html);
    } else {
      setFlavor(msg.flavor);
      ct.innerHTML = msg.content ?? "";
    }
  }

  bannerEl(n) {
    const d = document.createElement("div");
    d.className = "fc-banner";
    d.textContent = `▲ ${n} older message${n === 1 ? "" : "s"} — click or scroll up`;
    return d;
  }

  async renderRange(tab, start, end) {
    const frag = document.createDocumentFragment();
    const waits = [];
    for (let i = start; i < end; i++) {
      const { el, ready } = this.buildMessage(this.tabs[tab].msgs[i], tab);
      frag.appendChild(el);
      waits.push(ready);
    }
    await Promise.all(waits);
    return frag;
  }

  pageSize() { return Math.max(10, Number(setting("pageSize")) || 50); }

  async seed(tab) {
    const s = this.tabs[tab];
    const panel = this.panel(tab);
    s.hidden = Math.max(0, s.msgs.length - this.pageSize());
    const frag = await this.renderRange(tab, s.hidden, s.msgs.length);
    panel.replaceChildren();
    if (s.hidden > 0) panel.appendChild(this.bannerEl(s.hidden));
    panel.appendChild(frag);
    this.emptyNote(tab);
    this.decorate(tab);
    this.scrollBottom(tab);
  }

  async loadMore(tab) {
    const s = this.tabs[tab];
    if (s.hidden <= 0 || s.loading) return;
    s.loading = true;
    try {
      const panel = this.panel(tab);
      const end = s.hidden;
      const start = Math.max(0, end - this.pageSize());
      const frag = await this.renderRange(tab, start, end);
      const prevH = panel.scrollHeight;
      const prevTop = panel.scrollTop;
      panel.querySelector(".fc-banner")?.remove();
      panel.prepend(frag);
      if (start > 0) panel.prepend(this.bannerEl(start));
      s.hidden = start;
      this.decorate(tab);
      panel.scrollTop = panel.scrollHeight - prevH + prevTop;
    } finally {
      s.loading = false;
    }
  }

  emptyNote(tab) {
    const panel = this.panel(tab);
    const has = !!panel.querySelector(".fc-msg");
    const note = panel.querySelector(".fc-empty");
    if (has) note?.remove();
    else if (!note) panel.insertAdjacentHTML("beforeend", `<p class="fc-empty">Nothing here yet.</p>`);
  }

  /**
   * Day lines, the "New messages" line, and OOC grouping (messages in a row
   * from the same player share one header; a line between them breaks it).
   */
  decorate(tab) {
    const panel = this.panel(tab);
    if (!panel) return;
    panel.querySelectorAll(".fc-day, .fc-new-line").forEach(e => e.remove());
    const group = tab === "ooc" && !!setting("groupOOC");
    const since = this.newSince[tab];
    let prev = null, prevDay = null, newDone = false;
    for (const m of panel.querySelectorAll(".fc-msg")) {
      const ts = Number(m.dataset.ts);
      const day = new Date(ts).toDateString();
      let brk = false;
      if (day !== prevDay) {
        const d = document.createElement("div");
        d.className = "fc-day";
        d.innerHTML = `<span>${esc(dayLabel(ts))}</span>`;
        m.before(d);
        prevDay = day;
        brk = true;
      }
      if (!newDone && since != null && ts > since && m.dataset.author !== game.user.id) {
        const n = document.createElement("div");
        n.className = "fc-new-line";
        n.innerHTML = `<span>New messages</span>`;
        m.before(n);
        newDone = true;
        brk = true;
      }
      const grouped = group && !brk && prev
        && prev.dataset.author && prev.dataset.author === m.dataset.author
        && ts - Number(prev.dataset.ts) < GROUP_MS
        && !m.classList.contains("fc-narration") && !prev.classList.contains("fc-narration");
      m.classList.toggle("fc-grouped", !!grouped);
      prev = m;
    }
  }

  isAtBottom(tab) {
    const p = this.panel(tab);
    return p.scrollHeight - p.scrollTop - p.clientHeight < 60;
  }

  scrollBottom(tab) {
    const p = this.panel(tab);
    if (!p) return;
    p.scrollTop = p.scrollHeight;
    if (tab === this.activeTab) this.updateScrollBtn();
  }

  /** Show the "New messages" line near the top, if there is one; else the newest. */
  scrollToNewOrBottom(tab) {
    const p = this.panel(tab);
    const line = p?.querySelector(".fc-new-line");
    if (line) {
      p.scrollTop = Math.max(0, line.offsetTop - 30);
      if (tab === this.activeTab) this.updateScrollBtn();
    } else this.scrollBottom(tab);
  }

  updateScrollBtn() {
    this.q(".fc-scroll-btn")?.classList.toggle("fc-visible", !this.isAtBottom(this.activeTab));
  }

  /**
   * Put a message in a tab in time order. Older than what is loaded: it only
   * joins the "older messages" (returns false, the element is not used).
   */
  insertSorted(tab, el, msg) {
    const s = this.tabs[tab];
    const ts = msg.timestamp ?? 0;
    let i = s.msgs.findIndex(m => (m.timestamp ?? 0) > ts);
    if (i === -1) i = s.msgs.length;
    s.msgs.splice(i, 0, msg);
    if (i < s.hidden) {
      s.hidden += 1;
      this.panel(tab).querySelector(".fc-banner")?.replaceWith(this.bannerEl(s.hidden));
      return false;
    }
    const panel = this.panel(tab);
    const after = [...panel.querySelectorAll(".fc-msg")].find(m => Number(m.dataset.ts) > ts);
    if (after) panel.insertBefore(el, after);
    else panel.appendChild(el);
    return true;
  }

  removeFromTab(t, id) {
    const s = this.tabs[t];
    const i = s.msgs.findIndex(m => m.id === id);
    if (i === -1) return false;
    s.msgs.splice(i, 1);
    if (i < s.hidden) {
      s.hidden -= 1;
      const banner = this.panel(t).querySelector(".fc-banner");
      if (banner) {
        if (s.hidden > 0) banner.replaceWith(this.bannerEl(s.hidden));
        else banner.remove();
      }
    }
    return true;
  }

  // ── PANEL EVENTS ────────────────────────────────────────────────────────────

  bindPanels() {
    const el = this.element;
    this.q(".fc-scroll-btn").addEventListener("click", () => this.scrollBottom(this.activeTab));

    for (const tab of TABS) {
      const panel = this.panel(tab);
      panel.addEventListener("scroll", () => {
        if (panel.scrollTop < 60) this.loadMore(tab);
        if (tab === this.activeTab) this.updateScrollBtn();
      }, { passive: true });

      panel.addEventListener("click", (e) => this.onPanelClick(e));
      panel.addEventListener("contextmenu", (e) => {
        const m = e.target.closest(".fc-msg");
        if (!m || e.target.closest("textarea")) return;
        e.preventDefault();
        this.openMenu(m, e.clientX, e.clientY);
      });
    }
    el.addEventListener("click", (e) => {
      const banner = e.target.closest(".fc-banner");
      if (banner) this.loadMore(banner.closest(".fc-panel").dataset.tab);
    });
  }

  async onPanelClick(e) {
    const t = e.target;
    const msgEl = t.closest(".fc-msg");
    if (!msgEl) return;
    const id = msgEl.dataset.messageId;
    const msg = game.messages.get(id);

    // Our own buttons.
    const own = t.closest("[data-fc]");
    if (own && msgEl.contains(own)) {
      e.preventDefault();
      const what = own.dataset.fc;
      if (what === "reply") return this.startReply(id);
      if (what === "edit") return this.startEdit(id);
      if (what === "react") return openEmojiPicker(own, this.element, (k) => toggleReaction(msg, k));
      if (what === "react-toggle") return toggleReaction(msg, own.dataset.k);
      if (what === "more") {
        const r = own.getBoundingClientRect();
        return this.openMenu(msgEl, r.left, r.bottom);
      }
      return;
    }
    // Spoilers.
    const sp = t.closest(".fc-spoiler");
    if (sp) { sp.classList.toggle("fc-revealed"); return; }
    // Jump to the replied-to message.
    const ref = t.closest(".fc-reply-ref");
    if (ref) return this.jumpTo(ref.dataset.refId);
    // A mention of a character: open its sheet, if you may see it.
    const mention = t.closest(".fc-mention[data-actor-id]");
    if (mention) {
      const actor = game.actors.get(mention.dataset.actorId);
      if (actor?.testUserPermission?.(game.user, "LIMITED")) actor.sheet?.render(true);
      return;
    }
    if (!msg) return;

    const ct = t.closest(".fc-ct");
    if (!ct) return;

    // System buttons: let the adapter pass them on (native cards wire their own).
    const actionEl = t.closest("[data-action]");
    if (actionEl && ct.contains(actionEl)) {
      const handled = await adapter().onAction(msg, e, actionEl);
      if (handled) return;
    }
    // Dice tooltips (the normal chat log does this itself).
    const dice = t.closest(".dice-roll");
    if (dice && !t.closest("button, a, input, [data-action]")) {
      const tip = dice.querySelector(".dice-tooltip");
      if (tip) {
        const open = !tip.classList.contains("expanded");
        tip.classList.toggle("expanded", open);
        tip.style.display = open ? "block" : "none";
      }
    }
  }

  openMenu(msgEl, x, y) {
    const id = msgEl.dataset.messageId;
    const msg = game.messages.get(id);
    if (!msg) return;
    const items = [];
    items.push({ label: "Reply", icon: "fa-reply", action: () => this.startReply(id) });
    items.push({
      label: "React", icon: "fa-face-smile",
      action: () => openEmojiPicker(msgEl.querySelector('[data-fc="more"]') ?? msgEl, this.element, (k) => toggleReaction(msg, k)),
    });
    if (canEdit(msg)) items.push({ label: "Edit", icon: "fa-pen", action: () => this.startEdit(id) });
    items.push({
      label: "Copy text", icon: "fa-copy",
      action: async () => {
        const text = mflags(msg).source ?? plainText(msg.content);
        try { await navigator.clipboard.writeText(text); ui.notifications.info("Copied."); } catch (_) {}
      },
    });
    if (canModify(msg) && !adapter().isRoll(msg)) {
      const isWh = (msg.whisper?.length ?? 0) > 0;
      items.push({
        label: isWh ? "Make public" : "Make private (GM only)",
        icon: isWh ? "fa-lock-open" : "fa-lock",
        action: () => msg.update({ whisper: isWh ? [] : game.users.filter(u => u.isGM).map(u => u.id) }),
      });
    }
    // Move between IC and OOC (anyone, their own messages; the GM, any).
    const tab = classify(msg);
    const f = mflags(msg);
    if (canModify(msg) && (tab === "ic" || tab === "ooc") && !f.narration) {
      items.push(tab === "ic"
        ? { label: "Move to OOC", icon: "fa-comment-slash", action: () => this.moveTo(msg, "ooc") }
        : { label: "Move to IC", icon: "fa-comment", action: () => this.moveTo(msg, "ic") });
    }
    // GM: who said it (name and picture).
    if (game.user.isGM && !adapter().isRoll(msg) && tab !== "ooc" && !f.narration) {
      items.push({ label: "Change speaker…", icon: "fa-masks-theater", action: () => this.changeSpeaker(msg) });
    }
    if (canModify(msg)) {
      items.push({
        label: "Delete", icon: "fa-trash", danger: true,
        action: async () => {
          const ok = await foundry.applications.api.DialogV2.confirm({
            window: { title: "Delete message" },
            content: "<p>Delete this message permanently?</p>",
            rejectClose: false,
          });
          if (ok) await msg.delete();
        },
      });
    }
    const sys = systemOptions(msgEl);
    if (sys.length) items.push({ separator: true }, ...sys);
    const cards = cardActionOptions(msgEl, sys, (action) => {
      msgEl.querySelector(`.fc-ct [data-action="${CSS.escape(action)}"]`)?.click();
    });
    if (cards.length) items.push({ separator: true }, ...cards);
    showMenu(x, y, items, this.element);
  }

  /** Move a message to the IC or OOC tab. */
  async moveTo(msg, tab) {
    const data = { [`flags.${MODULE_ID}.ooc`]: tab === "ooc" };
    if (tab === "ooc") {
      // Remember an emote, so moving back keeps it.
      if (msg.style === CHAT_STYLE.EMOTE) data[`flags.${MODULE_ID}.wasEmote`] = true;
      data.style = CHAT_STYLE.OOC;
    } else {
      data.style = mflags(msg).wasEmote ? CHAT_STYLE.EMOTE : CHAT_STYLE.IC;
      // Sent OOC (no character): in character it speaks as the author's character.
      const sp = msg.speaker ?? {};
      const author = authorOf(msg);
      if (!sp.actor && !sp.token && author?.character) {
        data.speaker = ChatMessage.getSpeaker({ actor: author.character });
      }
    }
    if (msg.flags?.chatedit && "ooc" in msg.flags.chatedit) data["flags.chatedit.ooc"] = tab === "ooc";
    try { await msg.update(data); } catch (e) { ui.notifications.error(e.message ?? String(e)); }
  }

  /** GM: pick a new speaker for a message (its name and picture). */
  changeSpeaker(msg) {
    openSpeakAs({
      pickTitle: "Change speaker…",
      onPick: async (entry) => {
        const speaker = speakerFor(entry);
        if (!speaker) return ui.notifications.warn("That character is gone.");
        const data = { speaker };
        // Chat Portrait keeps its own picture: let it follow the new speaker.
        if (msg.flags?.["chat-portrait"]?.src) data["flags.chat-portrait.-=src"] = null;
        try { await msg.update(data); } catch (e) { ui.notifications.error(e.message ?? String(e)); }
      },
    });
  }

  async jumpTo(id, preferTab = null) {
    const msg = game.messages.get(id);
    const tabs = msg ? tabsOf(msg) : [];
    if (!msg || !tabs.length) return ui.notifications.info("That message is no longer here.");
    const tab = preferTab && tabs.includes(preferTab) ? preferTab
              : tabs.includes(this.activeTab) ? this.activeTab : tabs[0];
    if (tab !== this.activeTab) this.switchTab(tab);
    let el = this.msgEl(id, tab);
    for (let n = 0; !el && this.tabs[tab].hidden > 0 && n < 50; n++) {
      await this.loadMore(tab);
      el = this.msgEl(id, tab);
    }
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.classList.remove("fc-flash");
    void el.offsetWidth;
    el.classList.add("fc-flash");
  }

  // ── HOOKS ───────────────────────────────────────────────────────────────────

  bindHooks() {
    const on = (name, fn) => { const id = Hooks.on(name, fn); this.cleanups.push(() => Hooks.off(name, id)); };

    on("createChatMessage", (msg) => {
      const tabs = tabsOf(msg);
      if (!tabs.length) return;
      for (const tab of tabs) {
        const atBottom = this.isAtBottom(tab);
        const { el, ready } = this.buildMessage(msg, tab);
        this.tabs[tab].msgs.push(msg);
        this.panel(tab).appendChild(el);
        this.emptyNote(tab);
        this.decorate(tab);
        const follow = atBottom || msg.isAuthor;
        ready.then(() => { if (follow) this.scrollBottom(tab); else if (tab === this.activeTab) this.updateScrollBtn(); });
        if (this.activeTab === tab) { if (follow) this.scrollBottom(tab); else this.updateScrollBtn(); }
      }
      // Badge: only if none of its tabs is the one being looked at.
      if (!tabs.includes(this.activeTab)) {
        const user = authorOf(msg);
        if (user?.id !== game.user.id) {
          const mention = (mflags(msg).mentions ?? []).includes(game.user.id);
          this.markTabNew(tabs[0], { gm: !!user?.isGM, mention, ts: msg.timestamp });
          this.decorate(tabs[0]);
        }
      }
      if (tabs.includes("whispers")) this.suggestWhisperTarget(msg);
      if (this.searchOpen) this.runSearch();
      this.idle?.wake();
    });

    on("updateChatMessage", (msg) => {
      if (this.editing?.id === msg.id) this.cancelEdit();
      const want = tabsOf(msg);
      for (const t of TABS) {
        const has = this.tabs[t].msgs.some(m => m.id === msg.id);
        const wanted = want.includes(t);
        const old = this.msgEl(msg.id, t);
        if (has && wanted) {
          const arr = this.tabs[t].msgs;
          arr[arr.findIndex(m => m.id === msg.id)] = msg;
          if (old) {
            const wasBottom = this.isAtBottom(t);
            const { el, ready } = this.buildMessage(msg, t);
            old.replaceWith(el);
            this.decorate(t);
            ready.then(() => { if (wasBottom) this.scrollBottom(t); });
          }
        } else if (has && !wanted) {
          old?.remove();
          this.removeFromTab(t, msg.id);
          this.emptyNote(t);
          this.decorate(t);
        } else if (!has && wanted) {
          const wasBottom = this.isAtBottom(t);
          const { el, ready } = this.buildMessage(msg, t);
          if (!this.insertSorted(t, el, msg)) continue;
          this.emptyNote(t);
          this.decorate(t);
          ready.then(() => { if (wasBottom) this.scrollBottom(t); });
        }
      }
    });

    on("deleteChatMessage", (msg) => {
      for (const t of TABS) {
        const el = this.msgEl(msg.id, t);
        el?.remove();
        if (this.removeFromTab(t, msg.id) || el) { this.emptyNote(t); this.decorate(t); }
      }
      if (this.replyTo?.id === msg.id) this.cancelReply();
    });

    // Who "Automatic" speaks as follows the selected token.
    on("controlToken", () => this.updateSpeaker());
    on("canvasReady", () => this.updateSpeaker());
    on("updateActor", () => this.updateSpeaker());
  }

  // ── TYPING INDICATOR ────────────────────────────────────────────────────────

  bindTyping() {
    const bar = this.q(".fc-typing");
    const text = this.q(".fc-typing-text");
    const dot = this.q(".fc-typing-dot");
    const off = onTypingChange((map) => {
      const parts = [...map.entries()].map(([uid, v]) => {
        const name = game.users.get(uid)?.name ?? "Someone";
        return v.tab ? `${name} (${TAB_LABEL[v.tab] ?? v.tab})` : name;
      });
      const any = parts.length > 0 && !!setting("typingIndicator");
      text.textContent = !any ? "" : parts.length === 1
        ? `${parts[0]} is typing…`
        : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)} are typing…`;
      text.classList.toggle("fc-active", any);
      bar.classList.toggle("fc-typing-on", any);
    });
    this.cleanups.push(off);

    let localTimer = null;
    this.onLocalTyping = () => {
      if (!setting("typingIndicator")) return;
      dot.classList.add("fc-active");
      clearTimeout(localTimer);
      localTimer = setTimeout(() => dot.classList.remove("fc-active"), 3000);
      emitTyping(this.activeTab, this.typingAudience());
    };
    this.stopLocalTyping = () => {
      clearTimeout(localTimer);
      dot.classList.remove("fc-active");
      emitStopTyping(this.activeTab, this.typingAudience());
    };
  }

  /** Whisper typing is only shown to the recipients (and GMs). */
  typingAudience() {
    if (this.activeTab !== "whispers") return null;
    return this.whisperIds() ?? null;
  }

  // ── INPUT BAR ───────────────────────────────────────────────────────────────

  updateInputBar() {
    if (!this.ta) return;
    this.ta.placeholder = this.replyTo ? `Reply to ${this.replyTo.name}…` : (PLACEHOLDER[this.activeTab] ?? "");
    this.q(".fc-to")?.classList.toggle("fc-to-on", this.activeTab === "whispers");
    // The OOC button: on IC (on OOC, Send already is OOC).
    this.q(".fc-ooc-send")?.classList.toggle("fc-hidden", this.activeTab !== "ic");
    // Speaking as someone: everywhere but OOC.
    this.q(".fc-speaker")?.classList.toggle("fc-hidden", this.activeTab === "ooc");
    if (this.activeTab === "whispers") this.fillWhisperTargets();
    this.updateSpeaker();
  }

  /** The speaker button and the language list follow who you speak as. */
  updateSpeaker() {
    const btn = this.q(".fc-speaker");
    if (!btn) return;
    const info = currentSpeakerInfo();
    btn.querySelector("img").src = info.img;
    btn.querySelector(".fc-speaker-name").textContent = info.name;
    btn.classList.toggle("fc-speaker-auto", info.mode === "auto");
    btn.title = `Speaking as ${info.name}${info.mode === "auto" ? " (automatic)" : ""} — click to change. You can also drop a character here.`;
    this.fillLanguages();
  }

  speakerKey() {
    const sp = icSpeaker();
    return speakerActor(sp)?.id ?? sp.alias ?? "";
  }

  fillLanguages() {
    const sel = this.langSel;
    const wrap = this.q(".fc-lang");
    if (!sel || !wrap) return;
    const actor = speakerActor(icSpeaker());
    const langs = languagesOf(actor);
    const show = this.activeTab === "ic" && (langs.length > 0 || (game.user.isGM && !!actor));
    wrap.classList.toggle("fc-hidden", !show);
    if (!show) return;
    const key = this.speakerKey();
    const cur = this.langChoice[key] ?? "";
    sel.innerHTML = `<option value="">Language…</option>`
      + langs.map(l => `<option value="${esc(l)}" ${l === cur ? "selected" : ""}>${esc(l)}</option>`).join("")
      + (game.user.isGM && actor ? `<option value="__edit">✎ Edit languages…</option>` : "");
    if (!langs.includes(cur)) { sel.value = ""; this.langChoice[key] = ""; }
    wrap.classList.toggle("fc-lang-on", !!sel.value);
    wrap.title = sel.value ? `Speaks in ${sel.value}` : "Speaks in… (the language shows above your message)";
  }

  currentLanguage() {
    if (this.activeTab !== "ic") return null;
    const v = this.langSel?.value;
    return v && v !== "__edit" ? v : null;
  }

  fillWhisperTargets() {
    const sel = this.toSel;
    if (!sel) return;
    const keep = this.toChosen ?? sel.value;
    const others = game.users.filter(u => u.id !== game.user.id && !u.isGM);
    sel.innerHTML = `<option value="gm">GM</option>`
      + others.map(u => `<option value="${u.id}">${esc(u.name)}${u.character ? ` (${esc(u.character.name)})` : ""}</option>`).join("");
    if ([...sel.options].some(o => o.value === keep)) sel.value = keep;
  }

  whisperIds() {
    const to = this.toSel?.value || "gm";
    if (to === "gm") return game.users.filter(u => u.isGM).map(u => u.id);
    return [to];
  }

  /** Reply to whoever whispered last (unless a draft is under way). */
  suggestWhisperTarget(msg) {
    if (!this.toSel || (this.ta?.value && this.activeTab === "whispers")) return;
    const author = authorOf(msg);
    let target = null;
    if (author && author.id !== game.user.id) target = author.isGM ? "gm" : author.id;
    else {
      const rid = (msg.whisper ?? []).find(id => id !== game.user.id);
      const r = rid ? game.users.get(rid) : null;
      if (r) target = r.isGM ? "gm" : r.id;
    }
    if (!target) return;
    this.toChosen = target;
    this.fillWhisperTargets();
  }

  /** Drag data from a drop event ({type, uuid} for documents), or null. */
  dropData(e) {
    try {
      const d = TE()?.getDragEventData?.(e);
      if (d && Object.keys(d).length) return d;
    } catch (_) {}
    try { return JSON.parse(e.dataTransfer?.getData("text/plain") || "null"); } catch (_) { return null; }
  }

  insertAtCaret(text) {
    const ta = this.ta;
    const a = ta.selectionStart ?? ta.value.length;
    const b = ta.selectionEnd ?? a;
    const pre = a > 0 && !/\s/.test(ta.value[a - 1]) ? " " : "";
    ta.value = ta.value.slice(0, a) + pre + text + ta.value.slice(b);
    ta.selectionStart = ta.selectionEnd = a + pre.length + text.length;
    ta.focus();
    ta.dispatchEvent(new Event("input"));
  }

  bindInput() {
    const ta = this.ta;
    this.toSel.addEventListener("change", () => { this.toChosen = this.toSel.value; });
    this.q(".fc-send").addEventListener("click", () => this.send());
    this.q(".fc-ooc-send").addEventListener("click", () => this.send({ ooc: true }));
    this.q(".fc-reply-cancel").addEventListener("click", () => this.cancelReply());
    this.q(".fc-font-down").addEventListener("click", () => this.changeFont(-1));
    this.q(".fc-font-up").addEventListener("click", () => this.changeFont(1));
    this.element.querySelectorAll(".fc-snd").forEach(b => b.addEventListener("click", async () => {
      await setSetting(b.dataset.snd, !setting(b.dataset.snd));
      this.applyLook();
    }));

    // Speak as: click to pick; drop a character on it.
    const speaker = this.q(".fc-speaker");
    speaker.addEventListener("click", () => openSpeakAs());
    speaker.addEventListener("dragover", (e) => e.preventDefault());
    speaker.addEventListener("drop", async (e) => {
      e.preventDefault();
      const data = this.dropData(e);
      const doc = data?.uuid ? await fromUuid(data.uuid).catch(() => null) : null;
      const actor = doc?.documentName === "Actor" ? doc : doc?.actor ?? null;
      if (!actor) return ui.notifications.warn("Drop a character (an actor) to speak as it.");
      if (!game.user.isGM && !actor.isOwner) return ui.notifications.warn("You can only speak as characters you own.");
      await setSpeakAs({ mode: "actor", id: actor.id });
    });

    // Language.
    this.langSel.addEventListener("change", async () => {
      if (this.langSel.value === "__edit") {
        this.langSel.value = this.langChoice[this.speakerKey()] ?? "";
        await editLanguages(speakerActor(icSpeaker()));
        return this.fillLanguages();
      }
      this.langChoice[this.speakerKey()] = this.langSel.value;
      this.fillLanguages();
    });
    this.langSel.addEventListener("focus", () => this.fillLanguages());

    this.element.querySelectorAll(".fc-tbtn[data-fmt]").forEach(b => b.addEventListener("click", () => {
      if (b.dataset.fmt === "emoji") {
        return openEmojiPicker(b, this.element, (k) => this.insertAtCaret(k + " "));
      }
      this.applyFormat(ta, b.dataset.fmt);
      ta.focus();
    }));

    // Drop an item, actor, journal entry... into the box: a link to it.
    ta.addEventListener("dragover", (e) => e.preventDefault());
    ta.addEventListener("drop", async (e) => {
      const data = this.dropData(e);
      if (!data?.uuid && !(data?.type && data?.id)) return;     // plain text: as usual
      e.preventDefault();
      const uuid = data.uuid ?? `${data.type}.${data.id}`;
      let name = data.name;
      try { name = (await fromUuid(uuid))?.name ?? name; } catch (_) {}
      this.insertAtCaret(`@UUID[${uuid}]{${name ?? uuid}}`);
    });

    ta.addEventListener("keydown", (e) => {
      if (this.mentionKey(e)) return;
      if (this.formatKey(e, ta)) return;
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        this.send({ ooc: e.altKey });
        return;
      }
      if (e.key === "Escape" && this.replyTo) { e.preventDefault(); e.stopPropagation(); this.cancelReply(); return; }
      // Ctrl+↑ on an empty box: edit your last message on this tab.
      if (e.key === "ArrowUp" && (e.ctrlKey || e.metaKey) && !ta.value) {
        e.preventDefault();
        const mine = [...this.tabs[this.activeTab].msgs].reverse().find(m => m.isAuthor && canEdit(m));
        if (mine) this.startEdit(mine.id);
        return;
      }
      // ↑ on an empty box (or while going through history): your last messages; ↓ back.
      if (e.key === "ArrowUp" && this.history.length && (!ta.value || this.histIdx !== null) && ta.selectionStart === 0) {
        e.preventDefault();
        this.histIdx = this.histIdx === null ? this.history.length - 1 : Math.max(0, this.histIdx - 1);
        ta.value = this.history[this.histIdx];
      } else if (e.key === "ArrowDown" && this.histIdx !== null && ta.selectionEnd === ta.value.length) {
        e.preventDefault();
        this.histIdx = this.histIdx + 1 >= this.history.length ? null : this.histIdx + 1;
        ta.value = this.histIdx === null ? "" : this.history[this.histIdx];
      }
    });
    ta.addEventListener("input", () => {
      this.updateMentionPop();
      if (ta.value.trim()) this.onLocalTyping?.();
      else this.stopLocalTyping?.();
    });
    ta.addEventListener("click", () => this.updateMentionPop());
    ta.addEventListener("blur", () => setTimeout(() => this.hideMentionPop(), 150));
  }

  applyFormat(ta, fmt) {
    const marks = { bold: "**", italic: "*", underline: "__", strike: "~~", code: "`", spoiler: "||" };
    if (marks[fmt]) wrapSelection(ta, marks[fmt]);
    else if (fmt === "quote") prefixLines(ta, "> ");
    else if (fmt === "mention") {
      const a = ta.selectionStart;
      const pre = a > 0 && !/\s/.test(ta.value[a - 1]) ? " @" : "@";
      ta.value = ta.value.slice(0, a) + pre + ta.value.slice(ta.selectionEnd);
      ta.selectionStart = ta.selectionEnd = a + pre.length;
    }
    ta.dispatchEvent(new Event("input"));
  }

  /** Ctrl+B / I / U. Returns true if handled. */
  formatKey(e, ta) {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return false;
    const k = e.key.toLowerCase();
    const fmt = k === "b" ? "bold" : k === "i" ? "italic" : k === "u" ? "underline" : null;
    if (!fmt) return false;
    e.preventDefault();
    this.applyFormat(ta, fmt);
    return true;
  }

  // ── SEARCH ──────────────────────────────────────────────────────────────────

  bindSearch() {
    const input = this.q(".fc-search-input");
    let timer = null;
    input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => this.runSearch(), 180); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); this.toggleSearch(false); }
      if (e.key === "Enter") { e.preventDefault(); this.q(".fc-results [data-id]")?.click(); }
    });
    this.q(".fc-search-close").addEventListener("click", () => this.toggleSearch(false));
    this.q(".fc-results").addEventListener("click", (e) => {
      const row = e.target.closest("[data-id]");
      if (!row) return;
      const tab = this.activeTab;
      this.toggleSearch(false);
      this.jumpTo(row.dataset.id, tab);
    });
  }

  toggleSearch(open = !this.searchOpen) {
    this.searchOpen = open;
    this.q(".fc-search").hidden = !open;
    this.q('[data-tool="search"]').classList.toggle("fc-on", open);
    const input = this.q(".fc-search-input");
    if (open) { input.focus(); input.select(); this.runSearch(); }
    else { input.value = ""; this.q(".fc-results").hidden = true; }
  }

  runSearch() {
    const input = this.q(".fc-search-input");
    const results = this.q(".fc-results");
    const count = this.q(".fc-search-count");
    input.placeholder = `Search ${TAB_LABEL[this.activeTab]}…`;
    const words = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) { results.hidden = true; count.textContent = ""; return; }
    const tab = this.activeTab;
    const hits = [];
    const msgs = this.tabs[tab].msgs;
    for (let i = msgs.length - 1; i >= 0 && hits.length < 100; i--) {
      const m = msgs[i];
      if (m.isContentVisible === false) continue;
      const { name } = identity(m, tab);
      const text = plainText(m.content);
      const hay = `${name} ${text} ${plainText(m.flavor)}`.toLowerCase();
      if (words.every(w => hay.includes(w))) hits.push({ m, name, text });
    }
    count.textContent = hits.length >= 100 ? "100+" : String(hits.length);
    const mark = (s) => {
      let out = esc(s);
      for (const w of words) out = out.replace(new RegExp(`(${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi"), "<mark>$1</mark>");
      return out;
    };
    const snippet = (text) => {
      const low = text.toLowerCase();
      const at = Math.max(0, low.indexOf(words[0]) - 40);
      const s = text.slice(at, at + 140);
      return (at > 0 ? "…" : "") + s + (at + 140 < text.length ? "…" : "");
    };
    results.innerHTML = hits.length ? hits.map(h => `
      <div class="fc-result" data-id="${h.m.id}">
        <div class="fc-result-hd"><b>${mark(h.name)}</b><span>${esc(new Date(h.m.timestamp).toLocaleString())}</span></div>
        <div class="fc-result-tx">${mark(snippet(h.text) || "(no text)")}</div>
      </div>`).join("") : `<p class="fc-empty">No messages match.</p>`;
    results.hidden = false;
  }

  // ── MENTIONS POPUP ──────────────────────────────────────────────────────────

  updateMentionPop() {
    const ta = this.ta;
    const pop = this.q(".fc-mention-pop");
    const before = ta.value.slice(0, ta.selectionStart);
    const m = before.match(/(^|[^\w])@([^\n@]{0,30})$/);
    if (!m || ta.selectionStart !== ta.selectionEnd) return this.hideMentionPop();
    const query = m[2].toLowerCase();
    const mine = new Set([game.user.name.toLowerCase(), game.user.character?.name?.toLowerCase()]);
    const all = mentionables().filter(x => !mine.has(x.label.toLowerCase()));
    const rank = (a, b) => ((MENTION_RANK[a.kind] ?? 9) - (MENTION_RANK[b.kind] ?? 9)) || a.label.localeCompare(b.label);
    // Names starting with what was typed first, then by kind, then A–Z.
    let list = all
      .map(x => {
        const l = x.label.toLowerCase();
        const starts = l.startsWith(query) || l.split(/\s+/).some(w => w.startsWith(query));
        return { x, starts, hit: starts || (query.length >= 2 && l.includes(query)) };
      })
      .filter(r => r.hit)
      .sort((a, b) => (b.starts - a.starts) || rank(a.x, b.x))
      .slice(0, 30)
      .map(r => r.x);
    // Nothing matches: the players and the GM.
    let fallback = false;
    if (!list.length) {
      list = all.filter(x => ["gm", "character", "player"].includes(x.kind)).sort(rank).slice(0, 30);
      fallback = true;
    }
    if (!list.length) return this.hideMentionPop();
    this.mention = { start: before.length - m[2].length - 1, list, idx: 0, fallback };
    pop.innerHTML = (fallback ? `<li class="fc-pop-note">No match — players &amp; GM</li>` : "")
      + list.map((x, i) => `
      <li class="fc-pop-item ${i === 0 ? "fc-sel" : ""}" data-i="${i}">
        ${x.img ? `<img src="${esc(x.img)}" alt="">` : `<i class="fas ${x.kind === "gm" ? "fa-crown" : "fa-user"}"></i>`}
        <span>${esc(x.label)}</span>${x.sub ? `<small>${esc(x.sub)}</small>` : ""}
      </li>`).join("");
    pop.querySelectorAll("li[data-i]").forEach(li => li.addEventListener("mousedown", (e) => {
      e.preventDefault();
      this.pickMention(Number(li.dataset.i));
    }));
    // Above the typing box, inside the window (never clipped by the input area).
    const rr = this.root.getBoundingClientRect();
    const tr = ta.getBoundingClientRect();
    pop.style.left = Math.max(4, tr.left - rr.left) + "px";
    pop.style.bottom = Math.max(4, rr.bottom - tr.top + 2) + "px";
    pop.style.setProperty("--fc-rows", String(MENTION_ROWS));
    pop.hidden = false;
  }

  hideMentionPop() {
    this.mention = null;
    const pop = this.q(".fc-mention-pop");
    if (pop) pop.hidden = true;
  }

  pickMention(i) {
    const m = this.mention;
    const item = m?.list[i];
    if (!item) return;
    const ta = this.ta;
    const insert = "@" + item.label + " ";
    ta.value = ta.value.slice(0, m.start) + insert + ta.value.slice(ta.selectionStart);
    ta.selectionStart = ta.selectionEnd = m.start + insert.length;
    this.hideMentionPop();
    ta.focus();
  }

  /** Keys while the popup is open. Returns true if handled. */
  mentionKey(e) {
    const m = this.mention;
    if (!m) return false;
    // The text changed under the popup (pasted over, cleared...): close it.
    const before = this.ta.value.slice(0, this.ta.selectionStart);
    const still = before.match(/(^|[^\w])@([^\n@]{0,30})$/);
    if (!still || before.length - still[2].length - 1 !== m.start) { this.hideMentionPop(); return false; }
    const pop = this.q(".fc-mention-pop");
    const move = (d) => {
      m.idx = (m.idx + d + m.list.length) % m.list.length;
      pop.querySelectorAll("li[data-i]").forEach((li, i) => {
        li.classList.toggle("fc-sel", i === m.idx);
        if (i === m.idx) li.scrollIntoView({ block: "nearest" });
      });
    };
    if (e.key === "ArrowDown") { e.preventDefault(); move(1); return true; }
    if (e.key === "ArrowUp") { e.preventDefault(); move(-1); return true; }
    if (e.key === "Enter" && !e.shiftKey) {
      // The name is typed in full, or nothing matched: Enter sends.
      const typed = this.ta.value.slice(m.start + 1, this.ta.selectionStart).toLowerCase();
      if (m.fallback || m.list.some(x => x.label.toLowerCase() === typed)) { this.hideMentionPop(); return false; }
      e.preventDefault(); this.pickMention(m.idx); return true;
    }
    if (e.key === "Tab") { e.preventDefault(); this.pickMention(m.idx); return true; }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); this.hideMentionPop(); return true; }
    return false;
  }

  // ── REPLY ───────────────────────────────────────────────────────────────────

  startReply(id) {
    const msg = game.messages.get(id);
    if (!msg) return;
    const tab = classify(msg);
    const { name } = identity(msg, tab);
    let text = plainText(msg.content);
    if (!text) text = plainText(msg.flavor) || "a message";
    if (text.length > 80) text = text.slice(0, 77) + "…";
    this.replyTo = { id, name, text };
    // Plain text on the Rolls tab is a dice formula: reply in character.
    if (this.activeTab === "rolls") this.switchTab("ic");
    if (this.activeTab === "whispers") this.suggestWhisperTarget(msg);
    const bar = this.q(".fc-reply-bar");
    bar.querySelector(".fc-reply-text").innerHTML = `Replying to <b>${esc(name)}</b> <span>${esc(text)}</span>`;
    bar.hidden = false;
    this.updateInputBar();
    this.ta.focus();
  }

  cancelReply() {
    this.replyTo = null;
    const bar = this.q(".fc-reply-bar");
    if (bar) bar.hidden = true;
    this.updateInputBar();
  }

  // ── EDIT ────────────────────────────────────────────────────────────────────

  startEdit(id) {
    const msg = game.messages.get(id);
    if (!canEdit(msg)) return ui.notifications.warn("You can't edit that message.");
    const el = this.msgEl(id, this.activeTab) ?? this.msgEl(id);
    if (!el) return;
    if (this.editing) this.cancelEdit();
    const ct = el.querySelector(".fc-ct");
    const source = mflags(msg).source ?? htmlToText(msg.content);

    const box = document.createElement("div");
    box.className = "fc-edit";
    box.innerHTML = `
      <textarea class="fc-edit-ta" spellcheck="true"></textarea>
      <div class="fc-edit-bar">Enter save · Shift+Enter new line · Esc cancel
        <span class="fc-spacer"></span>
        <button type="button" data-e="cancel">Cancel</button>
        <button type="button" data-e="save">Save</button>
      </div>`;
    const ta = box.querySelector("textarea");
    ta.value = source;
    ct.hidden = true;
    ct.after(box);
    el.classList.add("fc-editing");
    this.editing = { id, el, box, ct };

    const fit = () => { ta.style.height = "auto"; ta.style.height = Math.min(240, ta.scrollHeight + 2) + "px"; };
    ta.addEventListener("input", fit);
    ta.addEventListener("keydown", (e) => {
      if (this.formatKey(e, ta)) return;
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); this.saveEdit(); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); this.cancelEdit(); }
    });
    box.querySelector('[data-e="save"]').addEventListener("click", () => this.saveEdit());
    box.querySelector('[data-e="cancel"]').addEventListener("click", () => this.cancelEdit());
    fit();
    ta.focus();
    ta.selectionStart = ta.selectionEnd = ta.value.length;
    el.scrollIntoView({ block: "nearest" });
  }

  cancelEdit() {
    const ed = this.editing;
    if (!ed) return;
    this.editing = null;
    ed.box.remove();
    ed.ct.hidden = false;
    ed.el.classList.remove("fc-editing");
  }

  async saveEdit() {
    const ed = this.editing;
    if (!ed) return;
    const msg = game.messages.get(ed.id);
    const text = ed.box.querySelector("textarea").value.replace(/\s+$/, "");
    const before = mflags(msg).source ?? htmlToText(msg?.content);
    if (!msg || text === before) return this.cancelEdit();
    if (!text.trim()) return ui.notifications.warn("A message can't be empty. To remove it, use Delete.");
    try {
      const { html, mentions, hasRolls } = formatTyped(text, {
        allowHTML: !!authorOf(msg)?.isGM,
        mentionables: mentionables(),
        emoji: emojiMap(),
        keepRolls: inlineRollsOf(msg.content),
      });
      const content = hasRolls ? await this.rollInline(html, msg.speaker) : html;
      this.cancelEdit();
      await msg.update({
        content,
        [`flags.${MODULE_ID}.source`]: text,
        [`flags.${MODULE_ID}.editedAt`]: Date.now(),
        [`flags.${MODULE_ID}.mentions`]: mentions,
      });
    } catch (err) {
      ui.notifications.error(err.message ?? String(err));
    }
  }

  // ── SEND ────────────────────────────────────────────────────────────────────

  async rollInline(html, speaker) {
    const actor = speakerActor(speaker);
    return TE().enrichHTML(html, {
      rolls: true, documents: false, links: false, secrets: false, embeds: false,
      rollData: actor?.getRollData?.() ?? {},
    });
  }

  /** Dice So Nice: show the 3D dice for inline rolls typed in a message. */
  diceSoNice(msg) {
    const d3d = game.dice3d;
    if (!d3d?.showForRoll || !msg) return;
    const tmp = document.createElement("div");
    tmp.innerHTML = msg.content ?? "";
    for (const a of tmp.querySelectorAll("a.inline-roll")) {
      const data = rollDataOf(a);
      if (!data) continue;
      try {
        const roll = Roll.fromData(data);
        const whisper = msg.whisper?.length ? msg.whisper : null;
        d3d.showForRoll(roll, game.user, true, whisper, false, msg.id, msg.speaker);
      } catch (e) { console.warn("improved-chat | Dice So Nice", e); }
    }
  }

  /**
   * A typed message to chat.
   * kind: "ic" | "emote" | "ooc" | "whisper" | "narration"
   */
  async talk(kind, text, { whisper = null } = {}) {
    const isGM = game.user.isGM;
    const { html, mentions, hasRolls } = formatTyped(text, {
      allowHTML: isGM, mentionables: mentionables(), emoji: emojiMap(),
    });
    const speaker = kind === "ooc" ? { alias: game.user.name, scene: null, actor: null, token: null }
                  : kind === "narration" ? { alias: NARRATOR, scene: null, actor: null, token: null }
                  : icSpeaker();
    const content = hasRolls ? await this.rollInline(html, speaker) : html;
    const style = kind === "ooc" ? CHAT_STYLE.OOC
                : kind === "emote" ? CHAT_STYLE.EMOTE
                : kind === "ic" ? CHAT_STYLE.IC
                : CHAT_STYLE.OTHER;
    const flags = { source: text, mentions, ooc: kind === "ooc" };
    if (kind === "narration") flags.narration = true;
    const lang = (kind === "ic" || kind === "emote") ? this.currentLanguage() : null;
    if (lang) flags.language = lang;
    if (this.replyTo) flags.replyTo = this.replyTo;
    const data = { speaker, content, style, author: game.user.id, flags: { [MODULE_ID]: flags } };
    if (whisper) data.whisper = whisper;
    const msg = await ChatMessage.implementation.create(data);
    if (kind === "ic" || kind === "emote") this.bubble(msg, kind === "emote");
    if (hasRolls) this.diceSoNice(msg);
    return msg;
  }

  /** A chat bubble over the speaking token, for everyone. */
  bubble(msg, emote) {
    try {
      if (!msg || !game.settings.get("core", "chatBubbles")) return;
      const sp = msg.speaker ?? {};
      if (!sp.token || sp.scene !== canvas?.scene?.id) return;
      const tokenDoc = canvas.scene.tokens.get(sp.token);
      if (!tokenDoc) return;
      const tmp = document.createElement("div");
      tmp.innerHTML = msg.content ?? "";
      tmp.querySelectorAll(".fc-spoiler").forEach(s => { s.textContent = "▒▒▒"; });
      let text = (tmp.textContent ?? "").replace(/\s+/g, " ").trim();
      if (!text) return;
      if (text.length > 200) text = text.slice(0, 197) + "…";
      const bubbles = canvas.hud?.bubbles ?? canvas.interface?.chatBubbles ?? canvas.hud?.chatBubbles;
      const opts = { cssClasses: emote ? ["emote"] : [] };
      if (typeof bubbles?.broadcast === "function") bubbles.broadcast(tokenDoc, text, opts);
      else bubbles?.say?.(tokenDoc.object, text, opts);
    } catch (e) { console.warn("improved-chat | bubble", e); }
  }

  /** What to do with what was typed. Returns a function that sends it, or null. */
  plan(raw, { ooc = false } = {}) {
    const text = raw.replace(/\s+$/, "");
    const cmd = text.match(/^\/(\S+)/)?.[1]?.toLowerCase();
    if (cmd) {
      const body = text.match(/^\/\S+\s*([\s\S]*)$/)?.[1] ?? "";
      if (cmd === "ic") return () => this.talk("ic", body);
      if (["em", "emote", "me"].includes(cmd)) return () => this.talk("emote", `${icSpeaker().alias} ${body}`);
      if (cmd === "ooc") return () => this.talk("ooc", body);
      if (["desc", "describe", "narrate", "narration"].includes(cmd)) {
        if (!game.user.isGM) { ui.notifications.warn("Only the GM can narrate (/desc)."); return null; }
        if (!body.trim()) return null;
        return () => this.talk("narration", body);
      }
      if (["w", "whisper"].includes(cmd)) {
        const m = text.match(/^\/\S+\s+(\[[^\]]*\]|\S+)\s*([\s\S]*)$/);
        const ids = m ? resolveTargets(m[1]) : null;
        if (ids && m[2].trim()) return () => this.talk("whisper", m[2], { whisper: ids });
      }
      // /r, /gmr, /table and the system's commands: Foundry's own handler.
      return () => ui.chat?.processMessage
        ? ui.chat.processMessage(text)
        : ChatMessage.create({ content: text, speaker: ChatMessage.getSpeaker() });
    }
    if (ooc) return () => this.talk("ooc", text);
    switch (this.activeTab) {
      case "ooc": return () => this.talk("ooc", text);
      case "rolls": {
        let ok = false;
        try { ok = Roll.validate(text); } catch (_) {}
        if (!ok) {
          ui.notifications.warn(`"${text}" isn't a dice formula. Use the IC or OOC tab for messages.`);
          return null;
        }
        return () => ui.chat.processMessage(`/r ${text}`, { speaker: icSpeaker() });
      }
      case "whispers": return () => this.talk("whisper", text, { whisper: this.whisperIds() });
      default: {
        // Starting with your character's name: an emote ("Hans draws his sword").
        const alias = icSpeaker().alias;
        const emote = !!alias && text.length > alias.length && text.startsWith(alias + " ");
        return () => this.talk(emote ? "emote" : "ic", text);
      }
    }
  }

  async send({ ooc = false } = {}) {
    const ta = this.ta;
    const text = ta.value ?? "";
    if (!text.trim()) return;
    this.hideMentionPop();
    const run = this.plan(text, { ooc });
    if (!run) return;
    this.history.push(text);
    if (this.history.length > 30) this.history.shift();
    this.histIdx = null;
    ta.value = "";
    this.drafts[this.activeTab] = "";
    this.stopLocalTyping?.();
    const reply = this.replyTo;
    ta.focus();
    try {
      await run();
      if (reply) this.cancelReply();
    } catch (err) {
      ui.notifications.error(err.message ?? String(err));
      ta.value = text;          // give the text back to fix it
    }
  }

  // ── INPUT AREA RESIZE ───────────────────────────────────────────────────────

  bindHandle() {
    const handle = this.q(".fc-handle");
    const iarea = this.q(".fc-iarea");
    let y0 = 0, h0 = 0;
    const move = (e) => {
      this.inputHeight = Math.max(80, Math.min(320, h0 + y0 - e.clientY));
      iarea.style.height = this.inputHeight + "px";
    };
    const up = () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      this.saveStateSoon();
    };
    handle.addEventListener("pointerdown", (e) => {
      y0 = e.clientY; h0 = iarea.offsetHeight;
      document.addEventListener("pointermove", move);
      document.addEventListener("pointerup", up);
      e.preventDefault();
    });
    this.cleanups.push(up);
  }

  // ── IDLE FADE ───────────────────────────────────────────────────────────────
  // With no new messages for a few minutes (settings), the window slowly fades
  // to fully transparent and lets clicks through to the map. A new message, or
  // the mouse over where it sits, brings it back. Not while you're typing.

  bindIdle() {
    const el = this.element;
    const ta = this.ta;
    const idle = {
      timer: null,
      faded: false,
      enabled: () => !!setting("fadeIdle"),
      fadeMs: () => Math.max(1, Number(setting("fadeSeconds")) || 10) * 1000,
      waitMs: () => Math.max(0.25, Number(setting("fadeMinutes")) || 3) * 60000,
      busy: () => document.activeElement === ta || ta.value.trim() !== "" || !!this.editing || this.searchOpen,
      fade: () => {
        if (!this.rendered || !idle.enabled()) return;
        if (idle.busy() || el.matches(":hover") || document.querySelector("#fc-ctx, .fc-emoji-pick")) return idle.schedule();
        idle.faded = true;
        el.style.transition = `opacity ${idle.fadeMs() / 1000}s ease-in`;
        el.classList.add("fc-faded");
      },
      wake: () => {
        if (!this.rendered) return;
        if (idle.faded) {
          idle.faded = false;
          el.style.transition = "opacity 0.35s ease-out";
          el.classList.remove("fc-faded");
        }
        idle.schedule();
      },
      schedule: () => {
        clearTimeout(idle.timer);
        idle.timer = idle.enabled() ? setTimeout(idle.fade, idle.waitMs()) : null;
      },
    };
    let last = 0;
    const onMove = (e) => {
      const now = Date.now();
      if (now - last < 120) return;
      last = now;
      const r = el.getBoundingClientRect();
      if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) idle.wake();
    };
    document.addEventListener("mousemove", onMove, { passive: true });
    ta.addEventListener("input", () => idle.wake());
    ta.addEventListener("focus", () => idle.wake());
    this.cleanups.push(() => { clearTimeout(idle.timer); document.removeEventListener("mousemove", onMove); });
    this.idle = idle;
    idle.schedule();
  }
}
