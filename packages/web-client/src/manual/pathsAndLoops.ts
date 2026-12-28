import type { ManualSection } from "./types.js";

/**
 * Section 5 of the client manual, "Paths and loops" (SYS-platform-beta/client-manual). This describes what the client does;
 * the game's own Help covers the game. sections4to5.test.ts pins the claims that can drift. Every claim, and the code:
 * - Words (path, loop, run, lap, "this world"): components/ClientWords.tsx `CLIENT_WORDS`. A path ends in a loop when it
 *   ends in the room it started in: automation/paths.ts `PathRecorder.finish`.
 * - Recording: Record a Path, in My Places and in My Loops; the status line shows "● Recording N steps" with Save Path and Cancel Recording;
 *   a move counts when the room really changed (a refused move leaves no step), `open <door>` counts, fights, pickups and
 *   looks do not; a room change no command explains (a teleport) leaves a step with no command, marked ⚠ ("Step N changed
 *   rooms with no command. Record the path again."); nothing is saved when no step was walked; the name is "<room> loop" or
 *   "<room> path": components/PathsPanel.tsx, layout/statusModel.ts `statusLine`, layout/StatusLine.tsx `buttonFor`, automation/paths.ts
 *   `PathRecorder`, `brokenStep`, automation/useAutomation.ts `startRecording`, `finishRecording`. Paths are kept for each
 *   character and follow you to other devices: `pathsKey`, storage/serverSettings.ts `PARTS` ("paths").
 * - My Places and My Loops (SYS-platform-beta/client-my-paths-section): one row for each saved room, path and own loop, Save This Place, Run,
 *   Add Bank and Training Trips (loop paths only), Rename, Delete with its question: PathsPanel.tsx, nav/mySaves.ts, nav/savedPlaces.ts (`PLACES_MAX`). After Save Path: SavedPathCard.tsx.
 * - Run (path): starts at the step taken in your room; the not-on-this-path refusal otherwise, plus
 *   "or press Add Bank and Training Trips. Run then walks there for you." for a loop with no warning sign: automation/paths.ts `offPathRefusal`;
 *   stops a recording; Laps (0 = until stopped, default 0): useAutomation.ts `run`, automation/runner.ts `DEFAULT_SETTINGS`,
 *   `advance` ("Done: the path is finished." for one way, "Done: N laps."). A path fights any monster the game marks hostile, picks up coins, rests
 *   and heals, and never backstabs; it makes no bank, shop or trainer trips, picks up coins only and does not walk the Travel
 *   rules: automation/runner.ts (header comments, `decide`), PathsPanel.tsx hint.
 * - Danger level (SYS-platform-beta/nav-band-darkwood-check, owner s532 pick C): nav/loopDanger.ts `loopDanger`/`DANGER_STEPS`
 *   (the lap's hardest single `hit`, the bots' measure, vs `GameState.maxHp`; a lair counts its crowd and the lap reads as the room
 *   nine in ten are under, `lapBlow`/`crowdBlow`, SYS-platform-beta/nav-loop-danger-room-crowds, owner s720 pick C), components/DangerPips.tsx on
 *   the loop rows, the loop's page and Make a loop's option line.
 * - Make a loop (beside Record a Path in My Loops, shown when the game data has a spawn table): levels default
 *   to two either side of yours (from 1), Hunt Near (a monster or an area, optional; grows into nearby rooms that fit when
 *   there are fewer than `GROW_MIN`), Also monsters like it (`SIMILAR`), area (Any area), "Lap of at most" 60 steps (4 to 500), Make loop / Make another loop, up to three options, Show another
 *   loop, Name, Add to Loops, Cancel, a "why" for rooms, monsters, gates, bank/temple/trainer: components/LoopMaker.tsx;
 *   nav/generate.ts `defaultBand`, `DEFAULT_BUDGET`, `generateLoops` (limit 3); nav/useTravel.ts `generate`, `saveLoop`.
 *   Saved loops: Rename, Delete loop, up to 50: TravelOverlay.tsx `Confirm`, travelStore.ts `SAVED_LOOPS_MAX`.
 * - The Loops tab's marked row: Looping / Last Loop badge, per character (nav-loop-list-outline-current): travelStore.ts `loopMarkOf`, `lastLoop`.
 * - The Loops tab: groups by area (look c, nav-family-parts-coverage slice 2), Fits my level (an area when any loop is in your group or the one either side), Skip the Boss (nav/skipBoss.ts), Show
 *   loops with no route, rows with level, name, area ("Built-in", "Custom", "Recorded": owner s578), steps as two lines ("18 steps away" over "60-step lap", ux-loop-row-two-line-steps), your own figures
 *   ("You: ... exp/hr ...") and items per kill ("severed arm: 3 in 214 kills", ux-loop-row-danger-drops): TravelOverlay.tsx; nav/overlay.ts `groupLoopsByArea`, `fitsLevel`; nav/yield.ts
 *   `yieldLine`, `MIN_RATE_MS`, `MAX_RUNS`, `MIN_RUN_MS`. Catalogue loops (row says "Built-in"; loop families, nav/families.ts
 *   `familyLoops`): one per spawn group (the rooms that roll the same monsters) in every area but a town, one lap over the group's whole reach
 *   with no step cap (`COMPLETE_BUDGET`; no parts, owner s758, nav-family-parts-coverage), rooms behind a gate an errand
 *   opens on the same lap, started behind it (a key, lever or opener; owner s760; not a stat or jump roll), plus an "<Area>: Whole Area" loop (`COMPLETE_NAME`) when the area has two or more groups and its lap is
 *   not one of theirs; level = the group's middle 80% of spawns (`RANGE_TAIL`), a harder way in told as a route note with no level (P12, owner s677) and a harder back way as a second line naming the front door's item (nav-route-note-keyless-way, owner s713), raised to a level-gated
 *   way in (`FamilyWhy`: range, rarely, boss, route, backRoute, opens, lair, rooms); 1-2 room groups fold into the nearest family
 *   (`FOLD_STEPS`, 2) and a lair above the range lifts the floor (`LAIR_TOP_GAP`; owner s468, s579); a boss is `BOSS_EXP_MIN` experience or more; its region in brackets
 *   (nav/loopRegions.ts `nameLoopRegions`, `regionNames`: towns + bank/temple areas); an area name on two far-apart places is
 *   two places, the farther "<Area> near <the area it is reached from>" (families.ts `areaPlaces`, nav-area-name-collision);
 *   the dark note judged by sight and a carried lamp (LoopMaker.tsx `darkNote`, nav-loop-dark-note-sight); the confirm sheet shows its why:
 *   nav/families.ts `familyLoops`, `routeWords`, nav/catalog.ts `buildNavCatalog`, TravelOverlay.tsx `Confirm`. Make a loop still
 *   leaves boss rooms off its lap: nav/generate.ts `roomFit`, `BOSS_EXP`.
 * - A loop run (ux-loop-confirm-layout): tiles "N steps to reach the loop", "M steps each lap", laps ("Until Stopped"); Monsters
 *   Expected chips (`LoopEntry.monsters`); On the Way; How It Plays (settings, no Laps row); a map wider than a phone, last on
 *   a phone (components/LoopMap.tsx: lap, Walk There, You are here; only rooms the map shows, nav/secrets.ts); recorded loop hint;
 *   lap exits the character cannot pass are walked round, or "no way round" stops the run: TravelOverlay.tsx `Confirm`;
 *   nav/travel.ts (`lapStepRefused` use). The chip shows "lap N": TravelChip.
 * - An empty lap (no monster in view all lap) waits in a spawn room on the loop until one shows, for the room's expected time
 *   to its next monster, 5-60 s: nav/travel.ts `emptyLapWait`, `spawnWaitMs` (SYS-platform-beta/bots-arena-door-pingpong).
 * - Add Bank and Training Trips: only a loop path with a full recording; the entry is "No Level" and gets everything catalogue loops have
 *   (bank trip, toll top-up, trainer trip, item list, your figures); adding again replaces: nav/recordedLoop.ts,
 *   useTravel.ts `addPathLoop`, PathsPanel.tsx.
 * - Resume Run: carries on from the room you are in with the lap count kept, on the settings as they are now; not on a "Done"
 *   run; a path says the not-on-this-path refusal (`offPathRefusal`, as Run), a trip re-plans, a loop rejoins at its nearest
 *   room: layout/statusModel.ts `resumable`, layout/StatusLine.tsx (Resume's why on the line); useAutomation.ts `resume`; useTravel.ts `resume`.
 * - Settings (Settings → Automation, Travel's Automation… button, or Change settings on the confirmation): sections and groups are named as
 *   nav/settingsModel.ts `SECTIONS`, `GROUP_TITLE` has them ("The Loop": Laps, Picking Up, Banking; "Levelling Up":
 *   Training; "Fighting": Sneaking, Backstab); labels and defaults: components/SettingsCards.tsx `GroupEditor`,
 *   nav/travel.ts `DEFAULT_TRAVEL_SETTINGS` (pickupLimit 32, overLimit skip, leaveCoins none, bankAt 0, bankWithin 40, bankKeep 0,
 *   trainOnLevel false, trainAfter 1, stealth true, backstab true).
 * - Bank trips (loops only): at the carry mark walk to the nearest bank within the step limit, deposit, come back; the
 *   loop's tolls and the gold to keep stay in the purse; short of the toll ahead (or a lap's tolls), fetch the difference
 *   first; the note for a bank trip that cannot cover the toll: nav/travel.ts `headToBank`, `wantsTopUp`, `bankKeepCopper`,
 *   `lapTolls`; SettingsCards.tsx "bank" hints.
 * - Trainer trips (loops only): when the experience for the next level is in, walk to a trainer for your class and level,
 *   train, walk back; wait until the purse covers the fee (a bank trip first); then optionally spend character points in
 *   the order set; "Levels to Train Before a Trip" is capped by the server's level bank (`ctx.server.levelBank`):
 *   nav/travel.ts (trainer trip), nav/stats.ts, SettingsCards.tsx "train", serverOptions.ts `levelBank`.
 * - Picking Up (loops): coins and the listed items, in a room with no foe (nav/travel.ts `decideGround`: Ignore and calm monsters stay; a member needs no monster, autocombat.ts:673), up to the carry mark; what does not fit is left or
 *   stops the run; per-item most; "Stopped: what's here won't fit under your N% carry limit.": SettingsCards.tsx `ItemList`
 *   and "pickup"; nav/loot.ts; nav/travel.ts.
 *   s630 carry-cap audit (owner s629/s630): no automated `get` or `buy` passes the pickup cap: travel's key-item and kit buys
 *   (a kit item is skipped, a key item or overLimit "stop" stops the run, naming the item and the limit), a party member's
 *   buys in the leader's shop (left unbought, reported short), and a recorded path's coins (`runnerView`). Bank withdrawals
 *   (travel `bookRead`, party toll funds) may pass the cap but stop short of 100% encumbrance (`withdrawFit`, nav/loot.ts).
 * - Stealth (Travel runs and loops; Auto-combat too, manual/autoCombat.ts): sneaks before a move when the character can, not with a hostile monster here; backstab
 *   opens fights while sneaking, optional backstab weapon: automation/stealth.ts, nav/travel.ts (`stealth`, "sneaking"), SettingsCards.tsx
 *   "sneak", "backstab". A path never backstabs: runner.ts.
 * - Traps (loops, as trips: manual/mapAndTravel.ts): travel.ts `trapPrep` / `TRAP_REARM_MS`; a path (runner.ts) sends only its recorded commands.
 * - Martial Arts (a Mystic only): the backstab opens, then `CombatLayer.followBackstab` sends the chosen verb once (travel.ts);
 *   otherwise every opener uses it (`meleeVerb`), paths included (runner.ts reads the profile). SettingsCards.tsx "martial".
 * - What stops a run: another player attacks you (one who only walks in stops nothing: owner 2026-11-09), you died (down, held or unable to act is waited out: `holdMove`, `heldNow`, automation/cannotAct.ts), your own line moved you (`mayMove`), you typed a command that takes
 *   over, a move did not happen, HP or mana below its Leave the Fight mark (paths step back and stop; trips and loops run to a safe room and rest),
 *   the game did not answer, the sysop turned automation off, Stop Trip/Stop Loop/Stop Path: nav/travel.ts and automation/runner.ts `decide`,
 *   `stop` strings; automation/pause.ts; automation/passthrough.ts `PASS_COMMANDS`, `PAUSE_COMMANDS`, `TAKE_COMMANDS`,
 *   `lineEffect`; useAutomation.ts and useTravel.ts (`blocked` effect); automation/runner.ts `ANSWER_TIMEOUT_MS`,
 *   `MOVE_TIMEOUT_MS`; DEFAULT_SETTINGS `runBelow` 25.
 * - Server-dependent: whether automation is on (`ctx.server.automation`), and the level bank (`ctx.server.levelBank`).
 */
export const PATHS_AND_LOOPS: ManualSection = {
  id: "paths-and-loops",
  title: "Paths and Loops",
  summary: "Record routes and build hunting loops that the client walks and fights for you.",
  blocks: (ctx) => [
    { kind: "p", text: "A path is a saved list of moves, and a loop is a path that ends where it starts. A run is the client walking one, and a lap is one trip around a loop. The game's own Help doesn't cover paths or loops." },
    ctx.server === null
      ? { kind: "p", text: "A sysop can turn paths and loops off. Travel is then dimmed, and hovering over it shows why." }
      : ctx.server.automation
        ? { kind: "p", text: "Paths and loops are on for this server." }
        : { kind: "p", text: "Paths and loops are turned off on this server, so nothing in this chapter starts." },
    { kind: "see", id: "words", text: "Words" },

    { kind: "h", text: "Recording a Path" },
    { kind: "devices", phone: "Open Menu, then Travel.", desktop: "Press Travel…" },
    { kind: "p", text: "Press Record a Path, on either tab, and walk your route while the status line counts your steps. The path keeps your moves and any doors you open, and skips fights, pickups, and looking." },
    { kind: "p", text: "When you're done, press Save Path on the status line, or Cancel Recording. A recording with no steps isn't saved." },
    { kind: "p", text: "A saved path is named after its first room, with the word loop if you finished there, or path if you didn't. A card shows the name after you save, and you can change it there. A path that ends in the room where it began goes to My Loops, on the Loops tab. Any other goes to My Places, on the Destinations tab, and its card can also save the last room as a place. Show in Travel opens that list with the path marked New. If a teleport moved you without a command, the list marks that step with a warning sign, and you need to record the path again." },
    { kind: "p", text: "Each character has its own paths, and they follow you to your other devices. Rename and Delete are under each one." },
    { kind: "p", text: "Delete asks first and lists what goes. A path with bank and training trips is deleted with its loop, and loops are shared by every character on your account." },

    { kind: "h", text: "Running a Path" },
    { kind: "p", text: "To run a path, stand in one of its rooms and press Run. The last room of a one-way path doesn't count, since no step leaves it. If you aren't on a one-way path, Run opens the trip to its first room; press Run again once you're there. If you aren't on a loop path, walk to one of its rooms first, or add bank and training trips so Run walks you to it." },
    { kind: "p", text: "A loop path runs lap after lap, and a one-way path stops at its end." },
    { kind: "p", text: "A path fights hostile monsters, picks up coins, and rests when your HP is low. It makes no bank, shop, or training trips." },
    { kind: "p", text: "For those trips, press Add Bank and Training Trips under a loop path; a path with a warning sign can't have them. Run then opens its loop card." },

    { kind: "h", text: "The Loops Tab" },
    { kind: "p", text: "My Loops comes first, with every loop you made or recorded. Pinned ones are at the top, then the newest. The two tick boxes below don't hide them, and a search says how many of them don't match." },
    { kind: "p", text: "Built-in Loops are grouped by area; open an area to see its loops. Fits My Level filters the list to areas with a loop in your level group or a group either side. The groups go in fives: 1–5, 6–10, and so on. Loops with no route from your room stay hidden until you tick Show Loops With No Route." },
    { kind: "p", text: "Your loop is shaded, and the badge after its name reads Looping while it runs and Last Loop once it stops. Each character has its own current loop." },
    { kind: "p", text: "Each row shows the loop's level (No Level when it has none), name, distance (such as 18 steps away), and lap (such as 60-step lap). Loops you made read Custom, and loops you recorded read Recorded." },
    { kind: "p", text: "Built-in loops come from where monsters spawn. Each area gets one loop per group of rooms with the same monsters, such as \"Narrow Plateau: roc hatchling and roc\". A group of one or two rooms joins a nearby group's loop when its monsters suit that loop's level; otherwise only the Whole Area loop walks it. A group with no way in gets no loop, and a small group that makes few monsters usually gets none either." },
    { kind: "p", text: "Each loop walks every room of its group it can reach, however long. A loop goes through a locked door or gate when Travel can open it, and Travel gets the key or pulls the lever first." },
    { kind: "p", text: "An area with two or more groups also has a Whole Area loop, like \"Rocky Trail: Whole Area\", that joins all its groups on one lap through every room it can reach. There is none when that lap matches one group's loop, is under three rooms, or has no way in. Towns make no loops." },
    { kind: "p", text: "A loop with a boss has a Skip the Boss box on its card, ticked at first. Ticked, the loop goes around a boss's own room. Some bosses roam, and some boss rooms are the only way on: there the run leaves when the boss shows up, and the card says which. Where the way on from a boss's room opens only once the boss is gone, the rooms behind it stay off the lap until then, and the card counts the shorter lap. A loop with two or more bosses has Choose Bosses beside the box: press it and tick the bosses you want to fight. The loop keeps their rooms and skips the rest. Your choice is for that loop only." },
    { kind: "p", text: "A Whole Area loop passes through several groups, each with its own boss, and the box covers all of them. A monster rule you set for a boss comes first." },
    { kind: "p", text: "A few names belong to two places far apart, such as the two Graveyards. The one nearer the start keeps the name, and the other is named for the area you enter it from, like \"Graveyard near the Forest Trail\"." },
    { kind: "p", text: "A built-in loop's level starts as the range holding 80% of its spawns. A lair above that range, a level gate on the loop or on the way there, or rooms that move characters below a certain level can raise it. Monsters outside the range are listed as rare, and a boss worth 1,000 experience or more is named on its own line." },
    { kind: "p", text: "A loop through rooms too dark for you says so: carry a light, or you won't see the monsters. If you carry one bright enough, it says to light it. When your last light burns out on a dark loop, the loop buys two more, or the cheapest light it can get. It draws on the bank if you carry too few coins. If it can't get one, it stops in a shop or bank it can reach safely, or where it stands, and says why. A loop whose rooms make few monsters shows a Few Monsters tag in the list." },
    { kind: "p", text: "A loop behind a locked door or a key door names the door. You need its key, or a character who can pick or bash it; without either, the loop has no route." },
    { kind: "p", text: "A loop whose way in has a quest step or an alignment gate says so. Travel takes a quest step once it has seen you reach it." },
    { kind: "p", text: "After you run a loop, its row shows your own figures, such as Exp per hour. Runs under a minute are not counted. Under five minutes in all, the row shows totals instead of rates. The client keeps your last 20 runs of each loop." },

    { kind: "h", text: "Make a Loop" },
    { kind: "p", text: "To build your own lap of rooms that fit your settings, open the Loops tab and press Make a Loop… beside Record a Path, then set:" },
    { kind: "list", items: [
      "Levels: the lowest and highest. It starts two levels either side of yours.",
      "Hunt Near (optional): a monster or an area, such as `roc` or `Slum Street`.",
      "Also Monsters Like It: adds rooms with monsters like the ones you named.",
      "Area: Any Area, or one you choose.",
      "Lap of at Most: the most steps in one lap. It starts at 60.",
    ] },
    { kind: "p", text: "Press Make Loop to get up to three options, and Show Another Loop to see the next one." },
    { kind: "p", text: "Rooms with a boss are left out. A boss is a monster with no level that is worth over four times the usual experience in its room." },
    { kind: "p", text: "Name the loop and press Add to Loops. It joins My Loops, where you can rename or delete it; Delete Loop on its card does the same. You can keep up to 50 loops of your own." },
    { kind: "h", text: "Danger Level" },
    { kind: "p", text: "Use the danger dots to compare loops. A loop shows five dots with one to five filled, and more filled dots mean its monsters' hardest single blow takes more of your HP. In a lair, the monsters count together, and one tough room on a long loop doesn't raise the dots." },
    { kind: "p", text: "There are no dots until the client has seen your HP, or when none of the loop's monsters attack first." },

    { kind: "h", text: "Starting a Loop Run" },
    { kind: "p", text: "Press Start Loop, and the client walks to the loop and goes around it while the status line counts steps, then laps. How It Plays shows your settings, and Edit Settings… opens them; a change applies at once, even mid-run." },
    { kind: "p", text: "If your character can't pass an exit, Travel goes around it, and if there is no way around, the run stops. See Gates, under Map and Travel." },

    { kind: "h", text: "Laps" },
    { kind: "p", text: "To set how many laps to run, open the menu, then Settings, Automation, and The Loop, and set Laps. 0 means until stopped." },
    { kind: "p", text: "If a whole lap shows no monster, the run waits in a room where monsters appear until one shows, for up to a minute." },

    { kind: "h", text: "Resume Run" },
    { kind: "p", text: "A run that stopped early shows Resume Run on the status line, which carries on from your room with your lap count and your current settings." },
    { kind: "p", text: "A run that finished says Done and has no Resume Run." },

    { kind: "h", text: "Bank Trips" },
    { kind: "p", text: "Loop runs can visit a bank to deposit coins. Open Settings, Automation, and The Loop, then set Banking:" },
    { kind: "list", items: [
      "Bank Coins at Carrying ≥ %: at this load, the run walks to the nearest bank, deposits your coins, and comes back. The mark stays under the pick-up limit, which is as full as pickups go, and is at least 1. 0 means never. It starts at 0.",
      "…If a Bank Is Within (Steps): the run skips a farther bank. 0 means any distance. It starts at 40.",
      "…and Keep This Much Gold: the gold a trip leaves in your purse, or a lap's tolls if that is more. It starts at 0.",
    ] },
    { kind: "p", text: "Gold you keep in your purse pays the loop's tolls, and the run withdraws any shortfall at the bank. See Tolls for the Party, under Party and Companions." },
    { kind: "p", text: "At the bank, the run withdraws what it needs, or all there is, but never more than you can carry and still walk. If the bank can't cover it, the run carries on." },
    { kind: "p", text: "In a room that never clears of monsters, a pickup or a trip to a bank, shop, or trainer waits about half a minute behind the fights. Then the run starts no new fight until it has seen to it." },

    { kind: "h", text: "Trainer Trips" },
    { kind: "p", text: "To train on a loop, open Settings, Automation, and Levelling Up, then switch on Train When You Can Level. Once you have the experience for the next level, the run walks to a trainer, trains, and goes back, visiting the bank first if you can't pay." },
    ctx.server === null
      ? { kind: "p", text: "Levels to Train Before a Trip sets how many levels to gain before you train, and the server caps it at the number beside the box." }
      : { kind: "p", text: `Levels to Train Before a Trip lets you wait before you train: 1 trains right away, and this server allows up to ${ctx.server.levelBank ?? 3}.` },
    { kind: "p", text: "In Spend CP On, list the stats to spend character points on, or leave it empty to keep them unspent." },

    { kind: "h", text: "Picking Up Items" },
    { kind: "p", text: "A path picks up coins, and a loop run also picks up the items on your list. A loop picks up in a room with no monster it fights, so a monster set to Ignore, or one the game says won't attack you, doesn't stop it. Open Settings, Automation, and The Loop, then set Picking Up:" },
    { kind: "list", items: [
      "Pick Up While Carrying ≤ %: no pickups above this load, and a loop or trip won't buy a ticket or kit item that takes you past it. Bank withdrawals can pass it, but never leave you too heavy to move. It starts at 32.",
      "Pickups That Won't Fit: \"Take What Fits, Carry On\" takes as much as fits under that limit and leaves the rest, and \"Stop the Loop\" stops the loop and takes nothing. It starts on Take What Fits.",
      "Coins to Leave starts closed, and its header names the coins left, or none. It opens to Leave Copper Farthings, Leave Silver Nobles, and a box for each other coin. Loops and auto-combat leave the coins you tick on the floor so they add no weight, but the Actions pick-up still takes them. All are off at first.",
      "Items to Pick Up: type a name and press Add Item. You can set a max to carry for each item.",
      "Sell Over, Restock To, and Restock At, on each item: a loop sells any you hold past Sell Over. It buys back up to Restock To with the coins you carry, never past the max or your carry limit. Restock At is how few you have left when it goes to buy; left empty, it goes as soon as you are under Restock To. It walks to the nearest shop that trades the item, then goes back to the loop. When it can't go, the status line says why. A shop buys only what it sells. A burnt-out light is replaced without a Restock To; set one to choose how many. One light may take you past the carry limit, but never past what you can carry.",
    ] },
    { kind: "p", text: "A party member following a leader picks up these items too, when the member's own auto-combat is on." },

    { kind: "h", text: "Stealth" },
    { kind: "p", text: "Trips and loops sneak before each move unless a hostile monster is in the room, if your character can sneak. Sneaking is on at first." },
    { kind: "p", text: "Backstab opens a fight while sneaking. A loop or trip wields your Backstab Weapon before it sneaks, and if you don't carry it, the run goes on without backstabbing until you do. A path never backstabs." },
    { kind: "p", text: "Auto-combat uses the same settings: Sneaking and Backstab, under Settings, Automation, and Fighting. A Mystic can also choose punches, kicks, or jumpkicks there, in Martial Arts, and after a backstab the run switches to them." },

    { kind: "h", text: "Traps on a Loop" },
    { kind: "p", text: "A loop deals with a trapped exit as a trip does (see Map and Travel), which needs Traps above 0 on your stat screen. With Traps at 0, a party leader asks the members in the room to work the trap and walks through when they finish; with no one to ask, it walks straight through." },
    { kind: "p", text: "On the next lap, a trap it disarmed is left alone until about five minutes pass. A path never does any of this, since its only moves are the ones you recorded." },

    { kind: "h", text: "What Stops a Run" },
    { kind: "p", text: "A run stops, and the status line says why, when:" },
    { kind: "list", items: [
      "you press Stop Trip, Stop Loop, or Stop Path.",
      "another player attacks you. A player who only walks in doesn't stop a run.",
      "your character dies.",
      "the client doesn't know your room. Type `look` to show it.",
      "a move doesn't happen, or takes you off the route. A path stops the first time, and a trip or loop first tries a few times to find its way back.",
      "the game does not answer.",
      "your HP or mana drops below its Leave the Fight mark. A path steps back until no monster follows or there is no way back, then stops. A trip or loop runs to a safe room and rests.",
      "the sysop turns automation off.",
    ] },
    { kind: "p", text: "Being unable to move doesn't stop a run. If you're knocked down, held, or paralyzed, the run waits, the status line says so, and the run goes on by itself once you can move. While you're held, it still fights, heals, and cures, but a Step Back doesn't wait. If a monster is near or you're badly hurt while you're paralyzed or confused, the run doesn't only wait. It tries to fight, heal, or leave until the game lets it." },
    { kind: "p", text: "Your own commands affect a run too:" },
    { kind: "list", items: [
      "Looking, checking your stats, pack, or spells, and chatting do not stop a run.",
      "Casting and handling items hold the run until the game finishes your line. A path waits up to 20 seconds.",
      "Moving, fighting, resting, training, trading, banking, and leaving stop the run.",
    ] },
    { kind: "p", text: "If your own command moved you during a hold, the run stops." },
    { kind: "see", id: "map-and-travel", text: "Map and Travel" },
    { kind: "see", id: "auto-combat", text: "Auto-Combat" },
  ],
};
