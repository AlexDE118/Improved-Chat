/**
 * The right-click menu on a message: this module's entries, then Foundry's
 * and the system's own (the same ones the normal chat log offers), then any
 * card buttons the system adapter knows about.
 */
import { adapter } from "./adapters.mjs";

export function closeMenu() {
  document.querySelector("#fc-ctx")?.remove();
}

const optLabel = (o) => { const n = o.label ?? o.name ?? ""; return game.i18n.localize(n) || n; };
const optShown = (o, li) => {
  const test = o.visible ?? o.condition;
  if (test === undefined || test === null) return true;
  try { return typeof test === "function" ? !!test(li) : !!test; } catch (_) { return false; }
};
const optRun = (o, li) => typeof o.onClick === "function"
  ? o.onClick(new PointerEvent("click"), li)
  : o.callback?.(li);

/** Foundry's and the system's entries for this message element. */
export function systemOptions(li) {
  const opts = [];
  try {
    const core = ui.chat?._getEntryContextOptions?.();
    if (Array.isArray(core)) opts.push(...core);
  } catch (e) { console.warn("improved-chat | core chat options", e); }
  try { Hooks.callAll("getChatMessageContextOptions", ui.chat, opts); } catch (e) { console.warn(e); }
  try { Hooks.callAll("getChatLogEntryContext", ui.chat, opts); } catch (_) {}

  const a = adapter();
  const seen = new Set();
  const out = [];
  for (const o of opts) {
    if (typeof o.onClick !== "function" && typeof o.callback !== "function") continue;
    if (!optShown(o, li)) continue;
    const label = optLabel(o);
    if (!label || seen.has(label.toLowerCase())) continue;
    if (!a.filterOption(label)) continue;
    // This menu has its own Delete (with a confirmation).
    if (/fa-trash/.test(o.icon ?? "")) continue;
    seen.add(label.toLowerCase());
    out.push({
      label: a.labelOption(label),
      icon: o.icon?.match(/fa-[\w-]+/)?.[0] ?? "fa-cog",
      action: () => optRun(o, li),
    });
  }
  return out;
}

/** Card buttons the adapter knows, when the system menu has nothing similar. */
export function cardActionOptions(li, sysOptions, trigger) {
  const known = adapter().contentActions ?? {};
  const names = [...(li.querySelectorAll(".fc-ct [data-action]") ?? [])].map(b => b.dataset.action).filter(Boolean);
  const sysLabels = sysOptions.map(o => o.label.toLowerCase());
  const added = new Set();
  const out = [];
  for (const name of names) {
    const k = known[name];
    if (!k || (k.gmOnly && !game.user.isGM) || added.has(k.label)) continue;
    if (sysLabels.some(l => l.includes(name.toLowerCase()) || k.label.toLowerCase().includes(l))) continue;
    added.add(k.label);
    out.push({ label: k.label, icon: k.icon, action: () => trigger(name) });
  }
  return out;
}

/** items: { label, icon, action, danger } or { separator: true } */
export function showMenu(x, y, items, themeRoot) {
  closeMenu();
  while (items.length && items.at(-1).separator) items.pop();
  while (items.length && items[0].separator) items.shift();
  if (!items.some(i => !i.separator)) return;

  const menu = document.createElement("ul");
  menu.id = "fc-ctx";
  menu.className = "fc-ctx";
  // Same colours as the window.
  const theme = themeRoot?.dataset?.fcTheme;
  if (theme) menu.dataset.fcTheme = theme;
  menu.style.setProperty("--fc-scale", themeRoot?.style.getPropertyValue("--fc-scale") || "1");
  menu.style.left = x + "px";
  menu.style.top = y + "px";

  for (const item of items) {
    const li = document.createElement("li");
    if (item.separator) { li.className = "fc-ctx-sep"; menu.appendChild(li); continue; }
    li.className = "fc-ctx-item" + (item.danger ? " fc-ctx-danger" : "");
    li.innerHTML = `<i class="fas ${item.icon ?? "fa-cog"}"></i><span></span>`;
    li.querySelector("span").textContent = item.label;
    li.addEventListener("click", () => { closeMenu(); item.action(); });
    menu.appendChild(li);
  }
  document.body.appendChild(menu);

  requestAnimationFrame(() => {
    const r = menu.getBoundingClientRect();
    if (r.right > window.innerWidth) menu.style.left = Math.max(0, x - r.width) + "px";
    if (r.bottom > window.innerHeight) menu.style.top = Math.max(0, y - r.height) + "px";
  });

  const off = () => {
    document.removeEventListener("pointerdown", dismiss, true);
    document.removeEventListener("keydown", dismissKey, true);
  };
  const dismiss = (e) => { if (!menu.contains(e.target)) { closeMenu(); off(); } };
  const dismissKey = (e) => { if (e.key === "Escape") { closeMenu(); off(); } };
  setTimeout(() => {
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("keydown", dismissKey, true);
  }, 10);
}
