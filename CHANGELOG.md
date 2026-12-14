# Changelog

## 3.0.0
- **New id: `improved-chat`** (was `floating-chat`). The first time it loads, each player's settings and the world's are carried over. Messages, favorites and languages saved by the old version keep working.
- Published on GitHub: install and update from the manifest URL.
- New macro in the compendium: *Improved Chat: Speak as…*.
- The `/desc` hint only shows for the GM.
- Cleanup: removed unused code, and the narrator-picture workaround tied to one world.

## 2.2.0
- **Speak as** lists only tokens on the current map (the GM: all; players: their own), plus **★ Favorites** that stay on top on any map. Drag a character from the Actors sidebar into the list to add one.
- Hovering a row highlights the token on the map; double-clicking pans to it.
- **Move to OOC / Move to IC** from the right-click menu (your own messages; the GM: any).
- **Change speaker…** (GM) on IC and whisper messages: new name and picture.
- The typewriter sound switch uses a chat bubble icon.

## 2.1.1
- Fixed: the window header's minimize/close icons showed as empty boxes.

## 2.1.0
- @ list no longer cut off; shows 5 rows; lists players and GM when nothing matches.
- **Speak as** window; **narration** (`/desc`, GM); **Speaks in [Language]** (WFRP skills, D&D 5e languages, or set by the GM).
- **Reactions** with the GM's **custom emoji** (also `:name:` in text).
- Day lines and a **New messages** line; **search** in a tab.
- Option: **show rolls in IC too** (off by default).
- **Session log** export to a journal entry.
- Drag & drop documents into the box as links; Dice So Nice for inline rolls.
- **Sounds:** ping when mentioned (on), typewriter for new messages (off), with toolbar switches and volume.
- **Settings window** (⚙ in the chat).

## 2.0.3
- @mentions include characters in the world and on the map (listed once per name); mentioning a character pings its owners or the GM. Click a mentioned character to open its sheet.

## 2.0.2
- Renamed the stylesheet so an old cached copy can't break the layout; the window warns if its styles are out of date.

## 2.0.1
- Renamed to "Improved Chat" everywhere players see it.

## 2.0.0
- System-agnostic rewrite: messages drawn by Foundry's renderer, with a WFRP4e adapter.
- IC always shows the character, OOC the player (with the character's picture).
- OOC button / Alt+Enter; no more guessing OOC from parentheses.
- Edit messages in place, formatting, replies, @mentions, OOC grouping, built-in typing indicator, text size 80–200%, themes, remembered window layout, keybinding and macro compendium.
- Fixed: blind rolls hidden from their roller; private rolls on the Rolls tab; names escaped.

## 1.3.0
- The original Chat v2 for WFRP4e.
