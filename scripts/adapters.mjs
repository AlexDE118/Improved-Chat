/**
 * System adapters: the only place where a game system gets special treatment.
 *
 * The generic adapter works for any system: messages are drawn by Foundry's
 * own renderer (ChatMessage#renderHTML), so the system's card buttons, dice
 * tooltips and links behave as in the normal chat log.
 *
 * Another module or a world script can add an adapter for its system:
 *   game.modules.get("improved-chat").api.registerAdapter("mysystem", { ... });
 * Any field left out falls back to the generic one.
 *
 * Fields:
 *   isRoll(msg)                 true → the message goes to the Rolls tab
 *   renderMode(msg)             "native" (Foundry's renderer) or "content" (msg.content as is)
 *   onAction(msg, event, el)    a click on [data-action] in a message; return true if handled
 *   contentActions              { actionName: { label, icon, gmOnly } } — buttons in a card
 *                               offered in the right-click menu when the system has no entry
 *   filterOption(label)         false hides a system right-click entry
 *   labelOption(label)          rewrite a system right-click label
 */

const generic = {
  id: "generic",
  isRoll: (msg) => !!(msg.isRoll || msg.rolls?.length),
  renderMode: () => "native",
  onAction: async () => false,
  contentActions: {},
  filterOption: () => true,
  labelOption: (label) => label,
};

const wfrp4e = {
  id: "wfrp4e",
  isRoll: (msg) => msg.type === "test" || !!(msg.isRoll || msg.rolls?.length),
  // WFRP keeps its whole card in msg.content and wires its buttons through
  // onChatAction, so the card is shown as it is and clicks are passed on.
  renderMode: () => "content",
  onAction: async (msg, event, el) => {
    const action = el.dataset.action;
    if (action === "clickTable") {
      try { await game.wfrp4e.utility.handleTableClick.call(msg, event, el); } catch (_) {}
      return true;
    }
    if (typeof msg.onChatAction === "function") {
      await msg.onChatAction(event, el);
      return true;
    }
    return false;
  },
  contentActions: {
    fortuneReroll: { label: "Reroll (Fortune)",                          icon: "fa-dice" },
    fortuneAddSL:  { label: "Use a Fortune point to add +1 SL",          icon: "fa-plus-circle" },
    fortuneSL:     { label: "Use a Fortune point to add +1 SL",          icon: "fa-plus-circle" },
    darkDeal:      { label: "Take a Dark Deal to reroll (+1 Corruption)", icon: "fa-skull" },
    "dark-deal":   { label: "Take a Dark Deal to reroll (+1 Corruption)", icon: "fa-skull" },
    startOpposed:  { label: "Start Opposed — Requires a target.",         icon: "fa-swords" },
    "start-opposed": { label: "Start Opposed — Requires a target.",       icon: "fa-swords" },
    editTest:      { label: "Edit Test", icon: "fa-edit", gmOnly: true },
    "edit-test":   { label: "Edit Test", icon: "fa-edit", gmOnly: true },
  },
  filterOption: (label) => game.user.isGM || !label.toLowerCase().includes("edit test"),
  labelOption: (label) => label.toLowerCase().includes("opposed") && !label.includes("Requires a target")
    ? `${label} — Requires a target.` : label,
};

const registry = new Map([["generic", generic], ["wfrp4e", wfrp4e]]);

export function registerAdapter(systemId, adapter) {
  registry.set(systemId, { ...generic, ...adapter, id: systemId });
}

/** The adapter for the running system. */
export function adapter() {
  const a = registry.get(game.system?.id);
  return a ? { ...generic, ...a } : generic;
}
