/**
 * Languages a character knows, for "speaks in [Language]".
 *
 *   WFRP4e    skills named "Language (Khazalid)" (also Lengua, Idioma, Sprache, Langue, Lingua...)
 *   D&D 5e    the character's languages trait (and its custom languages)
 *   any       a list the GM sets by hand (stored on the actor, added to the above)
 */
import { MODULE_ID, mflags } from "./settings.mjs";

const LANGUAGE_SKILL = /^\s*(?:language|lengua|idioma|sprache|langue|lingua|język|lingua|língua|taal)\s*\(([^)]+)\)\s*$/i;

/** A label in a nested config object: { common: "Common" } or { standard: { children: { common: {label} } } }. */
function findLabel(obj, key, depth = 0) {
  if (!obj || typeof obj !== "object" || depth > 6) return null;
  for (const [k, v] of Object.entries(obj)) {
    if (k === key) return typeof v === "string" ? v : (v?.label ?? null);
    const inner = v?.children ?? (typeof v === "object" && !v?.label ? v : null);
    const hit = inner ? findLabel(inner, key, depth + 1) : null;
    if (hit) return hit;
  }
  return null;
}

const loc = (s) => { try { return game.i18n.localize(s); } catch (_) { return s; } };
const nice = (s) => String(s).replace(/[-_]/g, " ").replace(/\b\w/g, c => c.toUpperCase());

export function manualLanguages(actor) {
  const list = mflags(actor).languages;
  return Array.isArray(list) ? list.filter(Boolean) : [];
}

export function languagesOf(actor) {
  if (!actor) return [];
  const out = [];

  // Skills like "Language (Reikspiel)" — WFRP and similar.
  for (const item of actor.items ?? []) {
    if (item.type !== "skill") continue;
    const m = item.name?.match(LANGUAGE_SKILL);
    if (m) out.push(m[1].trim());
  }

  // D&D 5e (and systems shaped like it).
  const L = actor.system?.traits?.languages;
  if (L) {
    const labels = L.labels?.languages;
    if (Array.isArray(labels) && labels.length) out.push(...labels);
    else {
      const keys = L.value instanceof Set ? [...L.value] : Array.isArray(L.value) ? L.value : [];
      for (const k of keys) out.push(loc(findLabel(globalThis.CONFIG?.DND5E?.languages, k) ?? nice(k)));
    }
    if (typeof L.custom === "string") out.push(...L.custom.split(/[;,]/).map(s => s.trim()).filter(Boolean));
  }
  // A plain list some systems keep.
  if (Array.isArray(actor.system?.languages)) out.push(...actor.system.languages.filter(s => typeof s === "string"));

  out.push(...manualLanguages(actor));
  const seen = new Set();
  return out.map(s => String(s).trim()).filter(s => {
    const k = s.toLowerCase();
    if (!s || seen.has(k)) return false;
    seen.add(k); return true;
  }).sort((a, b) => a.localeCompare(b));
}

/** GM: set the extra languages of a character by hand. */
export async function editLanguages(actor) {
  if (!actor || !game.user.isGM) return;
  const current = manualLanguages(actor).join(", ");
  const found = languagesOf(actor).filter(l => !manualLanguages(actor).includes(l));
  const esc = foundry.utils.escapeHTML;
  const value = await foundry.applications.api.DialogV2.prompt({
    window: { title: `Languages — ${actor.name}` },
    content: `
      <p>Extra languages for <b>${esc(actor.name)}</b>, separated by commas.</p>
      ${found.length ? `<p style="opacity:.75">Already known from the sheet: ${esc(found.join(", "))}</p>` : ""}
      <input type="text" name="langs" value="${esc(current)}" placeholder="Khazalid, Eltharin" autofocus style="width:100%">`,
    ok: { label: "Save", callback: (event, button) => button.form.elements.langs.value },
    rejectClose: false,
  });
  if (value == null) return;
  const list = String(value).split(",").map(s => s.trim()).filter(Boolean);
  await actor.update({ [`flags.${MODULE_ID}.languages`]: list });
}
