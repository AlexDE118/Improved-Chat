# Improved Chat

A floating chat window for Foundry VTT that works with any game system: separate **IC / OOC / Rolls / Whispers** tabs, editing, formatting, replies, @mentions, reactions, speaking as any character, languages, narration, search, session logs and sounds, while the system's own chat cards keep working as in the normal chat log.

- **Foundry:** v13 – v14
- **Systems:** any. Warhammer Fantasy (WFRP4e) and D&D 5e get extra care (cards, languages).

## Installation

In Foundry: **Add-on Modules → Install Module**, paste this manifest URL and click **Install**:

```
https://github.com/AlexDE118/Improved-Chat/releases/latest/download/module.json
```

Then enable **Improved Chat** in your world (*Game Settings → Manage Modules*).

### Coming from "Floating Chat" (`floating-chat`)?
Improved Chat is the same module under a new id. Disable the old one and enable this one. Your settings (and each player's) are carried over the first time it loads. Messages sent with the old version keep their edits, replies and reactions, and favorites and languages are kept too.

## Opening it
- **Alt+C** opens and closes it. You can change the key in *Configure Controls → Improved Chat*. There's also an unbound key, "Type in Improved Chat", that puts the cursor in the typing box.
- The **Improved Chat** button in the chat sidebar.
- The **Improved Chat Macros** compendium: drag *Open*, *Toggle* or *Speak as…* to the hotbar.
- From a macro: `game.modules.get("improved-chat").api.toggle()`

## The tabs

| Tab | Typing plain text… | Name shown |
|---|---|---|
| **IC** | speaks in character. Starting with your character's name makes an emote ("Jack the Rogue draws his sword"). | the character (*Jack the Rogue*) |
| **OOC** | speaks out of character | the player (*Bob*), with their character's picture. The GM shows their player avatar. |
| **Rolls** | rolls a dice formula (`2d10+3`) | the character |
| **Whispers** | whispers to the person in **To** (it replies to whoever whispered last) | the character, and who it went to |

- **OOC** button next to Send, or **Alt+Enter**: sends what you typed out of character from the IC tab.
- Foundry's commands work everywhere: `/r`, `/gmr`, `/w name`, `/em`, `/ooc`, `/ic`, `[[1d10]]`, and the system's own (`/table`…).
- Unread tabs pulse with a count: orange for the GM, blue when you're mentioned.
- Lines mark each **day** and where the **new messages** start since you last read a tab.
- **🔍 Search** (top right) searches the current tab, older messages included. Click a result to jump to it.

## Speaking

**Speak as:** the portrait button at the bottom left opens a list:
- **Automatic**: the selected token, else your assigned character. For the GM, there's also **Narrator**.
- **★ Favorites**: characters you starred, always on top, whether they're on the map or not. Drag a character from the Actors sidebar into the list to add it. Favorites are saved per player.
- **On the map**: the tokens on the scene you're viewing. The GM sees all of them (hidden ones dimmed); players see their own.

Hovering a row highlights the token on the map, and double-clicking pans to it. You can also drop a character straight onto the button.

**Speaks in [Language]:** on the IC tab, pick a language your character knows, and the message shows *speaks in Khazalid*. Languages come from WFRP's *Language (…)* skills and D&D 5e's languages. The GM can add more to any character with *✎ Edit languages…* in the same list.

**Narration (GM):** `/desc The wind howls through the pass.` shows centred scene text, with no name or picture.

## Typing
- **Formatting:** `**bold**`, `*italic*`, `__underline__`, `~~strike~~`, `` `code` ``, `||spoiler||`, and `> quote` at the start of a line. Use the toolbar or Ctrl+B / I / U.
- **Emoji:** the 😊 button. The GM's custom emoji also work in text as `:name:`.
- **@mentions:** type `@` to pick a player, a player's character, "GM", or any character in the world or on the map. A name like "Skeleton" is listed once.
  - Mentioning a character pings the players who own it, or the GM if no player does.
  - Players are only offered characters they can see. If nothing matches, the list shows the players and the GM.
  - Click a mentioned character to open its sheet.
- **Drag & drop:** drop an item, actor or journal entry into the box to insert a link to it.
- **Inline rolls** like `[[2d6]]` show 3D dice when Dice So Nice is active.
- **↑ / ↓** go back through what you sent. Each tab keeps its own draft.
- **A− / A+** change the size of everything in the window, from 80% to 200%.

## Messages
Hover a message for **React · Reply · Edit · More**, or right-click it:

| | Who |
|---|---|
| **Reply**: quotes the message. Click the quote to jump to the original. | everyone |
| **React**: standard emoji, or the GM's custom ones. Click a reaction to add or remove yours. | everyone (reacting to others' messages needs a GM online) |
| **Edit**: in place; Enter saves, Esc cancels. **Ctrl+↑** edits your last message. Inline roll results are kept. | your own; the GM: any |
| **Move to OOC / Move to IC**: for a message sent on the wrong tab | your own; the GM: any |
| **Change speaker…**: gives an IC or whisper message another name and picture | GM |
| **Make private / public**, **Copy text**, **Delete**, plus Foundry's and the system's own entries | as in Foundry |

## Sounds
- **Ping** when you or your character are mentioned. On by default.
- **Typewriter** when someone else sends a message. Off by default.

Switch them with the 🔔 and 💬 buttons in the toolbar, or in the settings window, which also has volume and a play button for each.

## Settings (⚙ in the chat)
- **Look:** theme (*Parchment* or *Slate*) and text size.
- **Messages:**
  - group OOC messages
  - **show rolls in IC too** (off by default: useful for D&D, busy for WFRP)
  - typing indicator
  - fade out when quiet (after how long, how slowly)
- **Sounds:** ping, typewriter, volume.
- **World (GM):** narrator picture, token art or portrait for characters, messages per page, **custom emoji** (a name and an image each).
- **Session log:** saves IC, narration and optionally rolls and OOC between two times as a journal entry. It suggests the latest session automatically. Whispers are never included.

Foundry's own module settings keep the sidebar button, *Open on login*, and a button that opens this window.

## Game systems
Messages are drawn by Foundry's own renderer, so chat cards and their buttons work as they do in the normal chat log. WFRP4e has an adapter that keeps its cards and actions (Fortune, Dark Deal, Opposed, tables).

Another system, or a module, can add its own adapter:

```js
game.modules.get("improved-chat").api.registerAdapter("mysystem", {
  isRoll: (msg) => msg.type === "roll-card",  // goes to the Rolls tab
  renderMode: (msg) => "native",              // or "content" for the raw card
  onAction: async (msg, event, el) => false,  // a click on [data-action]; true if handled
});
```

See [`scripts/adapters.mjs`](scripts/adapters.mjs) for every field.

### API
`game.modules.get("improved-chat").api` provides `open()`, `close()`, `toggle()`, `app`, `settings()`, `speakAs()`, `exportSessionLog()` and `registerAdapter(systemId, adapter)`.

## Works with
- **Cautious Gamemaster's Pack** (optional): also shows people typing in Foundry's own chat.
- **Chat Edit**: its "Make In/Out of Character" is respected.
- **Chat Portrait**: its pictures are used.
- **Dice So Nice**: 3D dice for inline rolls.

## Development
The module is plain JavaScript with no build step. The macro compendium is built from `src/packs/macros` with the Foundry CLI:

```
npm install
npm run pack      # src/packs/macros → packs/macros
npm run unpack    # packs/macros → src/packs/macros
```

**Releasing:** set `version` in `module.json`, commit, then publish a GitHub release tagged `v<version>` (e.g. `v3.0.1`). The workflow in `.github/workflows/release.yml` fills in the download link and attaches `module.json` and `module.zip` to the release, which is what the manifest URL points at.

## Credits
By Alex. The sounds (`sounds/ping.ogg`, `sounds/typewriter.ogg`) were supplied by the author.

© Alex. All rights reserved. No license has been granted yet.
