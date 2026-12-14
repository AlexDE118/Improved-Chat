/**
 * "Speak as" — a small window listing who you can speak as in character.
 *
 *   Automatic   the selected token, else your character (as before)
 *   Narrator    (GM) the narrator picture and name
 *   Favorites   characters you starred (☆): always listed, on the map or not;
 *               drag a character from the Actors sidebar into the list to add one
 *   On the map  the tokens on the scene you're viewing (the GM: all; players:
 *               their own). Hovering a row highlights the token on the map;
 *               double-clicking pans to it.
 *
 * The same window, opened with { onPick }, chooses a new speaker for an
 * existing message (GM → right-click → Change speaker…).
 */
import { MODULE_ID, setting, setSetting, mflags } from "./settings.mjs";
import { actorImage, narratorImage, NARRATOR } from "./identity.mjs";

const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));

// ── FAVORITES (per player, saved on the user so they follow you) ─────────────

export function favorites() {
  const f = mflags(game.user).favorites;
  return Array.isArray(f) ? f.filter(id => game.actors.get(id)) : [];
}

export async function setFavorite(actorId, on) {
  const list = new Set(favorites());
  if (on) list.add(actorId); else list.delete(actorId);
  await game.user.setFlag(MODULE_ID, "favorites", [...list]);
}

const canUse = (doc) => game.user.isGM || !!doc?.isOwner;

/** The token's actor id, linked or not (favorites are by character). */
const tokenActorId = (t) => t.actor?.id ?? t.actorId ?? null;

function entries({ forMessage = false } = {}) {
  const isGM = game.user.isGM;
  const list = [];
  if (!forMessage) list.push({ key: "auto", mode: "auto", group: "top", name: "Automatic", sub: "Selected token, else your character", icon: "fa-wand-magic-sparkles" });
  if (isGM) list.push({ key: "narrator", mode: "narrator", group: "top", name: NARRATOR, sub: "No character, the narrator picture", img: narratorImage() });

  const scene = canvas?.scene;
  const sceneTokens = [...(scene?.tokens ?? [])].filter(t => canUse(t));
  const onMap = new Set(sceneTokens.map(tokenActorId).filter(Boolean));
  const favs = favorites();

  for (const id of favs) {
    const a = game.actors.get(id);
    if (!a || !canUse(a)) continue;
    list.push({ key: `actor.${a.id}`, mode: "actor", id: a.id, actorId: a.id, group: "fav", fav: true,
                name: a.name, sub: onMap.has(a.id) ? "On the map" : "Not on this map",
                onMap: onMap.has(a.id), img: actorImage(a) });
  }
  for (const t of sceneTokens.sort((a, b) => a.name.localeCompare(b.name))) {
    const aid = tokenActorId(t);
    list.push({ key: `token.${t.id}`, mode: "token", scene: scene.id, id: t.id, actorId: aid, group: "map",
                fav: favs.includes(aid), name: t.name, onMap: true, tokenId: t.id,
                sub: [t.hidden ? "Hidden" : null, t.actor && !t.actorLink ? "Unlinked" : null].filter(Boolean).join(" · ") || "On the map",
                hidden: !!t.hidden, img: t.texture?.src ?? actorImage(t.actor) });
  }
  return list;
}

function currentKey() {
  const sa = setting("speakAs") ?? { mode: "auto" };
  if (sa.mode === "actor") return `actor.${sa.id}`;
  if (sa.mode === "token") return `token.${sa.id}`;
  return sa.mode;
}

export async function setSpeakAs(entry) {
  const value = entry.mode === "actor" ? { mode: "actor", id: entry.id }
              : entry.mode === "token" ? { mode: "token", scene: entry.scene, id: entry.id }
              : { mode: entry.mode };
  await setSetting("speakAs", value);
}

/** The speaker data for a picked entry (to change an existing message). */
export function speakerFor(entry) {
  if (entry.mode === "narrator") return { alias: NARRATOR, scene: null, actor: null, token: null };
  if (entry.mode === "token") {
    const tok = game.scenes.get(entry.scene)?.tokens?.get(entry.id);
    if (tok) return ChatMessage.getSpeaker({ token: tok });
  }
  const actor = game.actors.get(entry.actorId ?? entry.id);
  if (!actor) return null;
  const tok = (actor.getActiveTokens?.(false, true) ?? []).find(t => t.parent?.id === canvas?.scene?.id);
  return tok ? ChatMessage.getSpeaker({ token: tok }) : ChatMessage.getSpeaker({ actor });
}

/** Highlight a token on the map, like the combat tracker does. */
function hoverToken(tokenId, on) {
  const obj = canvas?.tokens?.get?.(tokenId) ?? canvas?.scene?.tokens?.get(tokenId)?.object;
  if (!obj) return;
  try {
    if (on) { if (obj.isVisible ?? obj.visible) obj._onHoverIn?.(new PointerEvent("pointerenter"), { hoverOutOthers: true }); }
    else obj._onHoverOut?.(new PointerEvent("pointerleave"));
  } catch (_) {}
}

function panToToken(tokenId) {
  const obj = canvas?.tokens?.get?.(tokenId) ?? canvas?.scene?.tokens?.get(tokenId)?.object;
  if (!obj?.center) return;
  try { canvas.animatePan({ x: obj.center.x, y: obj.center.y, duration: 250 }); } catch (_) {}
}

export class SpeakAsPicker extends foundry.applications.api.ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "improved-chat-speak-as",
    classes: ["fc-window", "fc-speak-window"],
    tag: "div",
    window: { title: "Speak as…", icon: "fa-solid fa-masks-theater", resizable: true },
    position: { width: 320, height: 460 },
  };

  /** options.onPick(entry): choose for something else (a message) instead of "speak as". */
  constructor(options = {}) {
    super(options);
    this.onPick = options.onPick ?? null;
    this.pickTitle = options.pickTitle ?? null;
  }

  get title() { return this.pickTitle ?? super.title; }

  async _renderHTML() {
    return `<div class="fc-root fc-picker">
      <div class="fc-picker-search"><i class="fas fa-search"></i><input type="search" placeholder="Search…" autocomplete="off"></div>
      <ul class="fc-picker-list"></ul>
      <div class="fc-picker-foot">☆ pins a character to the top · drag one from the Actors sidebar here to add it · double-click a token to find it on the map</div>
    </div>`;
  }

  _replaceHTML(result, content) {
    if (this._built) return;
    content.innerHTML = result;
    this._built = true;
  }

  async _onFirstRender(ctx, opts) {
    await super._onFirstRender?.(ctx, opts);
    const el = this.element;
    el.dataset.fcTheme = setting("theme") || "parchment";
    el.style.setProperty("--fc-scale", String(Number(setting("fontScale")) || 1));
    const input = el.querySelector("input");
    const list = el.querySelector(".fc-picker-list");
    const forMessage = !!this.onPick;

    const row = (e, cur) => `
      <li data-key="${esc(e.key)}" class="${e.key === cur && !forMessage ? "fc-on" : ""}${e.hidden ? " fc-hidden-token" : ""}"
          ${e.tokenId ? `data-token="${esc(e.tokenId)}"` : ""}>
        ${e.img ? `<img src="${esc(e.img)}" alt="">` : `<i class="fas ${e.icon ?? "fa-user"}"></i>`}
        <span><b>${esc(e.name)}</b><small>${e.onMap && e.group === "fav" ? `<i class="fas fa-location-dot"></i> ` : ""}${esc(e.sub ?? "")}</small></span>
        ${e.key === cur && !forMessage ? `<i class="fas fa-check fc-cur"></i>` : ""}
        ${e.actorId ? `<button type="button" class="fc-star${e.fav ? " fc-fav" : ""}" data-star="${esc(e.actorId)}"
            title="${e.fav ? "Remove from favorites" : "Add to favorites"}">${e.fav ? "★" : "☆"}</button>` : ""}
      </li>`;

    const draw = () => {
      this.all = entries({ forMessage });
      const q = input.value.trim().toLowerCase();
      const cur = currentKey();
      const match = (e) => !q || e.name.toLowerCase().includes(q) || e.sub?.toLowerCase().includes(q);
      const head = (t) => `<li class="fc-group">${t}</li>`;
      const top = this.all.filter(e => e.group === "top" && match(e));
      const fav = this.all.filter(e => e.group === "fav" && match(e));
      const map = this.all.filter(e => e.group === "map" && match(e));
      let html = top.map(e => row(e, cur)).join("");
      if (fav.length) html += head(`<i class="fas fa-star"></i> Favorites`) + fav.map(e => row(e, cur)).join("");
      html += head(`<i class="fas fa-map"></i> On the map${canvas?.scene ? ` — ${esc(canvas.scene.name)}` : ""}`)
        + (map.map(e => row(e, cur)).join("") || `<li class="fc-none">${q ? "No match." : "No tokens you can speak as on this map."}</li>`);
      list.innerHTML = html;
    };
    this.redraw = draw;

    input.addEventListener("input", draw);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") list.querySelector("li[data-key]")?.click();
    });

    list.addEventListener("click", async (e) => {
      const star = e.target.closest("[data-star]");
      if (star) {
        e.stopPropagation();
        await setFavorite(star.dataset.star, !star.classList.contains("fc-fav"));
        return draw();
      }
      const li = e.target.closest("li[data-key]");
      if (!li) return;
      const entry = this.all.find(x => x.key === li.dataset.key);
      if (!entry) return;
      if (li.dataset.token) hoverToken(li.dataset.token, false);
      if (this.onPick) await this.onPick(entry);
      else await setSpeakAs(entry);
      this.close();
    });
    list.addEventListener("dblclick", (e) => {
      const li = e.target.closest("li[data-token]");
      if (li) panToToken(li.dataset.token);
    });
    // Hover: highlight the token on the map.
    list.addEventListener("mouseover", (e) => {
      const li = e.target.closest("li[data-token]");
      if (li && li.dataset.token !== this._hovered) {
        if (this._hovered) hoverToken(this._hovered, false);
        this._hovered = li.dataset.token;
        hoverToken(this._hovered, true);
      }
    });
    list.addEventListener("mouseleave", () => {
      if (this._hovered) hoverToken(this._hovered, false);
      this._hovered = null;
    });

    // Drag a character from the Actors sidebar into the list: a favorite.
    el.addEventListener("dragover", (e) => e.preventDefault());
    el.addEventListener("drop", async (e) => {
      e.preventDefault();
      let data = null;
      try { data = JSON.parse(e.dataTransfer?.getData("text/plain") || "null"); } catch (_) {}
      const doc = data?.uuid ? await fromUuid(data.uuid).catch(() => null) : null;
      const actor = doc?.documentName === "Actor" ? doc : doc?.actor ?? null;
      if (!actor) return ui.notifications.warn("Drop a character (an actor) to add it to your favorites.");
      if (!canUse(actor)) return ui.notifications.warn("You can only add characters you own.");
      await setFavorite(actor.id, true);
      draw();
    });

    // The map changes while the window is open.
    const refresh = () => this.rendered && draw();
    this._hooks = ["canvasReady", "createToken", "deleteToken", "updateToken"].map(h => [h, Hooks.on(h, refresh)]);

    draw();
    setTimeout(() => input.focus(), 50);
  }

  _onClose(opts) {
    super._onClose?.(opts);
    if (this._hovered) hoverToken(this._hovered, false);
    for (const [h, id] of this._hooks ?? []) Hooks.off(h, id);
  }
}

export async function openSpeakAs(options = {}) {
  const open = foundry.applications.instances?.get?.("improved-chat-speak-as");
  if (open) {
    if (!open.onPick && !options.onPick) { open.bringToFront?.(); return open; }
    await open.close();
  }
  return new SpeakAsPicker(options).render({ force: true });
}

