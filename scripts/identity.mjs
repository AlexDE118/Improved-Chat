/**
 * Who a message is from: the name and picture shown beside it.
 *
 *   In character  the character's name (Jack the Rogue) and picture.
 *   Out of char.  the player's name (Bob) with their character's picture,
 *                 or their player avatar if they have no character.
 *                 The GM shows their player avatar.
 */
import { setting } from "./settings.mjs";

export const DEFAULT_IMG = "icons/svg/mystery-man.svg";

export function narratorImage() {
  return setting("narratorImage") || DEFAULT_IMG;
}

export function authorOf(msg) {
  return msg.author ?? game.users.get(msg.user ?? msg._source?.author) ?? null;
}

/** An actor's picture, token art or portrait per the world setting. */
export function actorImage(actor, tokenDoc = null) {
  if (!actor && !tokenDoc) return null;
  const preferToken = setting("portraitSource") !== "actor";
  const tokenImg = tokenDoc?.texture?.src ?? actor?.prototypeToken?.texture?.src;
  const actorImg = actor?.img;
  const bad = (s) => !s || s === DEFAULT_IMG;
  if (preferToken) return !bad(tokenImg) ? tokenImg : (actorImg || tokenImg);
  return !bad(actorImg) ? actorImg : (tokenImg || actorImg);
}

function speakerToken(msg) {
  const sp = msg.speaker ?? {};
  if (!sp.scene || !sp.token) return null;
  return game.scenes.get(sp.scene)?.tokens?.get(sp.token) ?? null;
}

/** The player's own picture for OOC: their character, else their avatar. */
export function playerImage(user) {
  if (!user) return narratorImage();
  if (!user.isGM && user.character) return actorImage(user.character) || user.avatar || narratorImage();
  return user.avatar || narratorImage();
}

export function inCharacterImage(msg) {
  const cp = msg.flags?.["chat-portrait"]?.src;
  if (cp) return cp;
  const token = speakerToken(msg);
  const actor = token?.actor ?? game.actors.get(msg.speaker?.actor);
  const img = actorImage(actor, token);
  if (img) return img;
  // No actor: a player speaking as themself shows their own picture;
  // the GM narrates.
  const user = authorOf(msg);
  if (user && !user.isGM) return playerImage(user);
  return narratorImage();
}

export function inCharacterName(msg) {
  const sp = msg.speaker ?? {};
  return sp.alias
      ?? speakerToken(msg)?.name
      ?? game.actors.get(sp.actor)?.name
      ?? msg.alias
      ?? authorOf(msg)?.name
      ?? "Unknown";
}

/** Name and picture for a message shown on a given tab. */
export function identity(msg, tab) {
  if (tab === "ooc") {
    const user = authorOf(msg);
    return { name: user?.name ?? msg.alias ?? "Unknown", img: playerImage(user) };
  }
  return { name: inCharacterName(msg), img: inCharacterImage(msg) };
}

export const NARRATOR = "Narrator";

/** A token of this actor on the scene being viewed (for chat bubbles). */
function sceneTokenOf(actor) {
  try {
    const toks = actor.getActiveTokens?.(false, true) ?? [];
    return toks.find(t => t.parent?.id === canvas?.scene?.id) ?? null;
  } catch (_) { return null; }
}

/**
 * Who speaks in character. "Speak as" decides when it is set; otherwise
 * (Automatic) the selected token, else your character, else you.
 */
export function icSpeaker() {
  const sa = setting("speakAs") ?? { mode: "auto" };
  const isGM = game.user.isGM;
  if (sa.mode === "narrator" && isGM) return { alias: NARRATOR, scene: null, actor: null, token: null };
  if (sa.mode === "actor") {
    const actor = game.actors.get(sa.id);
    if (actor && (isGM || actor.isOwner)) {
      const tok = sceneTokenOf(actor);
      return tok ? ChatMessage.getSpeaker({ token: tok }) : ChatMessage.getSpeaker({ actor });
    }
  }
  if (sa.mode === "token") {
    const tok = game.scenes.get(sa.scene)?.tokens?.get(sa.id);
    if (tok && (isGM || tok.isOwner)) return ChatMessage.getSpeaker({ token: tok });
  }
  const token = canvas?.tokens?.controlled?.[0]?.document ?? null;
  if (token) return ChatMessage.getSpeaker({ token });
  if (game.user.character) return ChatMessage.getSpeaker({ actor: game.user.character });
  return { alias: game.user.name, scene: null, actor: null, token: null };
}

/** The actor behind a speaker, if any. */
export function speakerActor(sp) {
  if (!sp) return null;
  if (sp.scene && sp.token) {
    const t = game.scenes.get(sp.scene)?.tokens?.get(sp.token);
    if (t?.actor) return t.actor;
  }
  return sp.actor ? game.actors.get(sp.actor) ?? null : null;
}

/** Name and picture of who you'd speak as right now (for the speaker button). */
export function currentSpeakerInfo() {
  const sp = icSpeaker();
  const sa = setting("speakAs") ?? { mode: "auto" };
  if (sp.alias === NARRATOR && !sp.actor) return { name: NARRATOR, img: narratorImage(), mode: sa.mode };
  const tok = sp.scene && sp.token ? game.scenes.get(sp.scene)?.tokens?.get(sp.token) : null;
  const actor = speakerActor(sp);
  const img = actorImage(actor, tok) || (game.user.isGM ? narratorImage() : playerImage(game.user));
  return { name: sp.alias ?? actor?.name ?? game.user.name, img, mode: sa.mode };
}

export function playerColor(msg) {
  const c = authorOf(msg)?.color;
  if (!c) return "var(--fc-border)";
  return typeof c === "string" ? c : (c.css ?? String(c));
}

/**
 * Everyone who can be @mentioned: each player by name, their assigned
 * character by name, and "GM". Each entry lists the users it pings.
 */
export function mentionables() {
  const list = [];
  const gms = game.users.filter(u => u.isGM).map(u => u.id);
  if (gms.length) list.push({ label: "GM", userIds: gms, img: null, kind: "gm" });
  // Players' characters first, then the players themselves.
  for (const u of game.users) {
    if (u.character && !u.isGM) {
      list.push({ label: u.character.name, userIds: [u.id], img: actorImage(u.character),
                  kind: "character", sub: u.name, actorId: u.character.id });
    }
  }
  for (const u of game.users) list.push({ label: u.name, userIds: [u.id], img: u.avatar, kind: "player" });

  // Other characters: world actors, and tokens on the scene (a token may be
  // renamed, e.g. "Bandit Leader"). Players only get the ones they can see.
  const isGM = game.user.isGM;
  const owners = (actor) => {
    const ids = game.users
      .filter(u => !u.isGM && (actor?.testUserPermission?.(u, "OWNER") ?? false))
      .map(u => u.id);
    return ids.length ? ids : gms;   // nobody's: the GM speaks for it
  };
  const ownerNames = (ids) => ids === gms ? "GM" : ids.map(id => game.users.get(id)?.name).filter(Boolean).join(", ");
  const tokens = canvas?.scene?.tokens ?? [];
  for (const t of tokens) {
    if (!t?.name || (!isGM && t.hidden)) continue;
    const ids = owners(t.actor);
    list.push({ label: t.name, userIds: ids, img: t.texture?.src ?? actorImage(t.actor),
                kind: "token", sub: ownerNames(ids), actorId: t.actor?.id ?? t.actorId ?? null });
  }
  for (const a of game.actors ?? []) {
    if (!a?.name) continue;
    if (!isGM && !(a.visible ?? a.testUserPermission?.(game.user, "LIMITED"))) continue;
    const ids = owners(a);
    list.push({ label: a.name, userIds: ids, img: actorImage(a), kind: "actor", sub: ownerNames(ids), actorId: a.id });
  }

  // One entry per name ("Skeleton" twice is one entry). The first one kept
  // wins (a player's character over an NPC of the same name); who it pings
  // is everyone behind that name.
  const byLabel = new Map();
  for (const m of list) {
    const k = m.label.trim().toLowerCase();
    if (!k) continue;
    const prev = byLabel.get(k);
    if (prev) prev.userIds = [...new Set([...prev.userIds, ...m.userIds])];
    else byLabel.set(k, { ...m, label: m.label.trim(), userIds: [...m.userIds] });
  }
  return [...byLabel.values()];
}

/** Sort order in the @ list. */
export const MENTION_RANK = { gm: 0, character: 1, player: 2, token: 3, actor: 4 };

