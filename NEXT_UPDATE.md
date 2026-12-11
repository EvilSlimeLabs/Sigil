# Next Update

## Expansions

Not requested, not planned, recorded so the shape of the system is on paper.
Roughly in order of value per unit of work.

- **A war leaderboard.** Kill totals per member already persist per war, and
  `endedCountsByClan` already aggregates. An all-time standings board is mostly
  a rendering job over data that exists.
- **Clan territory claims.** Would give outposts a spatial meaning beyond a
  promotion tier. Large: needs chunk-level storage and a permission check on
  block events, which is the first thing in this project that would run on a
  hot path.
- **Configurable war objectives** beyond kills — captures, duration,
  structures. The scoreboard objective is already indirected through the
  catalogue, so the rendering side is ready; the scoring side is not.

## Unverified in game

Everything below needs a live world on **Minecraft 26.70**. Tick each item off
before `beta` is merged to `master` and released. Each says what to do, what
should happen, and what would mean the assumption behind it is wrong.

### Loading on 26.70

- [ ] **The pack loads with Beta APIs on.** New world, both packs, Beta APIs on.
  The content log should show no module-not-found or script errors, `/clan`
  should exist, and the Ledger should open the menu. Any module error naming
  `@minecraft/server` or `@minecraft/server-ui` means the re-pin is wrong.
- [ ] **Chat tags render.** Join a clan and send a chat message; the clan tag
  should sit before the name.
- [ ] **What Beta APIs off does.** Same world with the experiment off. Expected:
  the scripts do not load at all (content log error, no `/clan`). If instead
  everything but chat works, the README and PLAN can go back to "only chat
  needs it".
- [ ] **A 1.11.0 world upgrades cleanly.** Open a world saved with 1.11.0. Clans,
  members, wars, records and settings should all be as they were.

### War Map support

- [ ] **Breaking the wall drops the map at once.** Hang a map on a wall and mine
  the block behind it. It should drop immediately. A drop up to five seconds
  later means `onNeighborChanged` did not fire and only the slower tick caught
  it.
- [ ] **Other removal paths.** Repeat with a piston pulling the wall block, TNT,
  `/setblock ~ ~ ~ air` and `/fill` in replace mode on the wall block. Each
  should drop the map, at once or within five seconds. Note which were
  immediate: a path that is only ever caught by the tick is a reason to keep it.
- [ ] **A floor map drops when its floor goes.** Same test from below.
- [ ] **Unrelated changes leave it alone.** Place and break blocks beside the
  map, and a torch next to it. It must stay up.
- [ ] **One item per collapse.** Every drop above should give exactly one War
  Map. Two would mean the event and the tick both collapsed the same block.
- [ ] **Placing while switched off.** With the War Map off, try to place one. The
  item should stay in hand and the message should appear once. A map that
  places, or a message that shows twice, means the cancel or the deferred send
  is not behaving as assumed.

### Input forms (every input screen is now a data-driven form)

- [ ] **Current values load.** Open System Settings. Every toggle, slider and
  dropdown should show the value saved, not a default.
- [ ] **Save saves, closing cancels.** Change several values and press Save;
  reopen and confirm. Change them again and leave with the corner X, the
  bottom Close button, and Escape or Back on a controller. Nothing should
  change.
- [ ] **Dependent controls hide and show live.** In System Settings, switch the
  war system off: the acceptance toggle and the war cap should disappear while
  the form is open, and come back when it is switched on. Same for alliances
  (outposts may ally) and chat notifications (the eight per-event toggles). In
  Nametag Display, turning the clan role off should hide role position, role
  brackets and role bracket colour; setting any brackets to None should hide
  their colour. Same for the Admin title, staff role and Peaceful Role forms.
- [ ] **Peaceful brackets stick.** Give the Peaceful marker brackets and a
  bracket colour, save, then reopen and save again without touching them. The
  brackets should still show on a Peaceful player's nametag and in chat.
- [ ] **A hidden value survives.** Switch wars off, save, reopen and switch wars
  on: the war cap should be what it was.
- [ ] **Text fields.** The example under each field ("e.g. Wolves") should read
  as a hint, and renaming a clan should start with the current name filled in.
- [ ] **Layout.** Long labels should wrap rather than run off the panel, colour
  codes should render, and button labels should be readable on the button
  colour. Check on a phone or tablet screen as well as a desktop one.
- [ ] **Slider steps.** The order sliders should move in fives.
- [ ] **Opening from chat.** Run `/clan` from chat. The menu should still open
  once chat closes (the busy-retry path).
- [ ] **Controller and touch.** Work a settings form end to end on each.

### Text filter

- [ ] **A rude name is refused.** With profanity filtering on in your own
  settings, try to create a clan with a filtered word in its name. The form
  should close with "That text was blocked by the text filter".
- [ ] **Ordinary names pass.** Create clans and roles with plain names, names with
  digits, and names several words long. None should be refused. A clean name
  that is refused means the filter returns altered text even for clean input
  (casing or spacing, say); note exactly what was typed.
- [ ] **Offline and filtering off.** In Creator settings, Text Filtering, make the
  service unreachable; a filtered word should then be accepted, with a warning
  in the content log. A player with filtering switched off is also accepted;
  that is how the platform filter works, not a Sigil fault.

### List picker

- [ ] **A long list searches and pages on one screen.** Open a list with more than
  forty entries (a big clan's members, or a player picker on a busy server).
  There should be a search field above the rows. Typing should narrow the list.
  Note whether it updates per keystroke or only when the field is confirmed;
  either works. Next and Previous should page without the screen closing, and
  the page line should update.
- [ ] **Choosing works after searching and paging.** Pick a row from page two
  and from a filtered list. The screen for that row should open.
- [ ] **No match.** Search for nonsense; "Nothing matches" should show and no
  rows.
- [ ] **A short list stays plain.** Under forty entries there should be no search
  field and no paging row.
- [ ] **Leaving.** Back and the X should both return to the screen the list was
  opened from.
- [ ] **Responsiveness.** Typing in a forty-row list should not lag noticeably.

### War standings

- [ ] **Counts update while open.** Open War Standings during an active war and
  have a kill land. The count should change within about a second without
  reopening. A count that only changes on reopening means the screen is not
  re-rendering.
- [ ] **A war ending while open.** End the last war while someone watches the
  screen. It should switch to "No wars are being fought." Close it afterwards;
  the content log should stay clean.
