/**
 * The Improved Chat settings window (the cogwheel in the chat, or the
 * button in Foundry's module settings).
 */
import { MODULE_ID, setting, setSetting } from "./settings.mjs";
import { playSound } from "./sounds.mjs";
import { customEmoji } from "./reactions.mjs";
import { exportSessionLog, canExport } from "./session-log.mjs";

const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));

function def(key) { return game.settings.settings.get(`${MODULE_ID}.${key}`) ?? {}; }

function boolRow(key, extra = "") {
  const d = def(key);
  return `<label class="fc-set-row fc-set-bool">
    <input type="checkbox" data-setting="${key}" ${setting(key) ? "checked" : ""}>
    <span><b>${esc(d.name)}</b>${d.hint ? `<small>${esc(d.hint)}</small>` : ""}</span>${extra}
  </label>`;
}

function selectRow(key) {
  const d = def(key);
  const v = setting(key);
  return `<label class="fc-set-row">
    <span><b>${esc(d.name)}</b>${d.hint ? `<small>${esc(d.hint)}</small>` : ""}</span>
    <select data-setting="${key}">${Object.entries(d.choices ?? {}).map(([k, l]) =>
      `<option value="${esc(k)}" ${k === v ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>
  </label>`;
}

function rangeRow(key, fmt = (v) => v) {
  const d = def(key);
  const r = d.range ?? {};
  const v = Number(setting(key));
  return `<label class="fc-set-row">
    <span><b>${esc(d.name)}</b>${d.hint ? `<small>${esc(d.hint)}</small>` : ""}</span>
    <span class="fc-set-range">
      <input type="range" data-setting="${key}" data-type="number" min="${r.min}" max="${r.max}" step="${r.step}" value="${v}">
      <output>${esc(fmt(v))}</output>
    </span>
  </label>`;
}

const pct = (v) => Math.round(Number(v) * 100) + "%";

export class ChatSettingsApp extends foundry.applications.api.ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "improved-chat-settings",
    classes: ["fc-window", "fc-settings-window"],
    tag: "div",
    window: { title: "Improved Chat — Settings", icon: "fa-solid fa-gear", resizable: true },
    position: { width: 460, height: 620 },
  };

  async _renderHTML() {
    const isGM = game.user.isGM;
    const emoji = customEmoji();
    return `<div class="fc-root fc-settings">
      <section>
        <h3><i class="fas fa-palette"></i> Look</h3>
        ${selectRow("theme")}
        ${rangeRow("fontScale", pct)}
      </section>
      <section>
        <h3><i class="fas fa-comments"></i> Messages</h3>
        ${boolRow("groupOOC")}
        ${boolRow("rollsInIC")}
        ${boolRow("typingIndicator")}
        ${boolRow("fadeIdle")}
        ${rangeRow("fadeMinutes", (v) => `${v} min`)}
        ${rangeRow("fadeSeconds", (v) => `${v} s`)}
      </section>
      <section>
        <h3><i class="fas fa-volume-high"></i> Sounds</h3>
        ${boolRow("mentionSound", `<button type="button" class="fc-set-play" data-play="ping" title="Play"><i class="fas fa-play"></i></button>`)}
        ${boolRow("messageSound", `<button type="button" class="fc-set-play" data-play="typewriter" title="Play"><i class="fas fa-play"></i></button>`)}
        ${rangeRow("soundVolume", pct)}
      </section>
      ${isGM ? `
      <section>
        <h3><i class="fas fa-crown"></i> World (GM)</h3>
        <label class="fc-set-row">
          <span><b>${esc(def("narratorImage").name)}</b><small>${esc(def("narratorImage").hint)}</small></span>
          <span class="fc-set-file">
            <img src="${esc(setting("narratorImage"))}" alt="">
            <input type="text" data-setting="narratorImage" value="${esc(setting("narratorImage"))}">
            <button type="button" data-browse="narratorImage" title="Browse"><i class="fas fa-file-image"></i></button>
          </span>
        </label>
        ${selectRow("portraitSource")}
        ${rangeRow("pageSize")}
      </section>
      <section>
        <h3><i class="fas fa-face-smile"></i> Custom emoji (GM)</h3>
        <p class="fc-set-note">Everyone can use these as reactions, and in messages as <code>:name:</code>.</p>
        <div class="fc-emoji-rows">
          ${emoji.map((e, i) => `
            <div class="fc-emoji-row" data-i="${i}">
              <img src="${esc(e.src)}" alt="">
              <input type="text" class="fc-emoji-name" value="${esc(e.name)}" placeholder="name">
              <input type="text" class="fc-emoji-src" value="${esc(e.src)}" placeholder="path to image">
              <button type="button" data-emoji-browse="${i}" title="Browse"><i class="fas fa-file-image"></i></button>
              <button type="button" data-emoji-del="${i}" title="Remove"><i class="fas fa-trash"></i></button>
            </div>`).join("") || `<p class="fc-set-note">None yet.</p>`}
        </div>
        <button type="button" class="fc-set-btn" data-emoji-add><i class="fas fa-plus"></i> Add emoji</button>
      </section>` : ""}
      ${canExport() ? `
      <section>
        <h3><i class="fas fa-book"></i> Session log</h3>
        <p class="fc-set-note">Saves the chat of a session (IC, narration and optionally rolls/OOC) as a journal entry.</p>
        <button type="button" class="fc-set-btn" data-export><i class="fas fa-book"></i> Export session log…</button>
      </section>` : ""}
    </div>`;
  }

  _replaceHTML(result, content) {
    content.innerHTML = result;
  }

  _onRender(ctx, opts) {
    super._onRender?.(ctx, opts);
    const el = this.element;
    el.dataset.fcTheme = setting("theme") || "parchment";
    el.style.setProperty("--fc-scale", "1");
    if (this._bound) return;
    this._bound = true;

    el.addEventListener("change", async (e) => {
      const t = e.target;
      if (t.dataset.setting) {
        const key = t.dataset.setting;
        const value = t.type === "checkbox" ? t.checked
                    : t.dataset.type === "number" ? Number(t.value)
                    : t.value;
        await setSetting(key, value);
        if (key === "narratorImage") el.querySelector(".fc-set-file img")?.setAttribute("src", value);
        return;
      }
      if (t.closest(".fc-emoji-row")) await this.saveEmoji();
    });
    el.addEventListener("input", (e) => {
      const t = e.target;
      if (t.type === "range") {
        const v = Number(t.value);
        const out = t.parentElement.querySelector("output");
        if (out) out.textContent = ["fontScale", "soundVolume"].includes(t.dataset.setting) ? pct(v)
          : t.dataset.setting === "fadeMinutes" ? `${v} min` : t.dataset.setting === "fadeSeconds" ? `${v} s` : String(v);
      }
    });
    el.addEventListener("click", async (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.play) return playSound(b.dataset.play);
      if (b.dataset.browse) return this.browse(setting(b.dataset.browse), async (path) => {
        await setSetting(b.dataset.browse, path);
        this.render();
      });
      if (b.hasAttribute("data-emoji-add")) {
        const list = customEmoji();
        list.push({ name: `emoji${list.length + 1}`, src: "icons/svg/d20-highlight.svg" });
        await setSetting("customEmoji", list);
        return this.render();
      }
      if (b.dataset.emojiDel !== undefined) {
        const list = customEmoji();
        list.splice(Number(b.dataset.emojiDel), 1);
        await setSetting("customEmoji", list);
        return this.render();
      }
      if (b.dataset.emojiBrowse !== undefined) {
        const row = b.closest(".fc-emoji-row");
        return this.browse(row.querySelector(".fc-emoji-src").value, async (path) => {
          row.querySelector(".fc-emoji-src").value = path;
          await this.saveEmoji();
          this.render();
        });
      }
      if (b.hasAttribute("data-export")) return exportSessionLog();
    });
  }

  /** Read the emoji rows back; names: letters, digits, _ and -. */
  async saveEmoji() {
    const rows = [...this.element.querySelectorAll(".fc-emoji-row")];
    const seen = new Set();
    const list = [];
    for (const r of rows) {
      let name = r.querySelector(".fc-emoji-name").value.trim().replace(/^:|:$/g, "").replace(/[^\w-]/g, "_").toLowerCase();
      const src = r.querySelector(".fc-emoji-src").value.trim();
      if (!name || !src || seen.has(name)) continue;
      seen.add(name);
      list.push({ name, src });
      r.querySelector(".fc-emoji-name").value = name;
      r.querySelector("img").src = src;
    }
    await setSetting("customEmoji", list);
  }

  browse(current, callback) {
    const FP = foundry.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
    if (!FP) return ui.notifications.warn("File browser unavailable.");
    const fp = new FP({ type: "image", current, callback });
    return fp.render?.({ force: true }) ?? fp.browse?.();
  }
}

export function openSettings() {
  const open = foundry.applications.instances?.get?.("improved-chat-settings");
  if (open) { open.bringToFront?.(); return open; }
  return new ChatSettingsApp().render({ force: true });
}

