import type { ManualSection } from "./types.js";

/**
 * Section 4 of the client manual, "Map and travel" (SYS-platform-beta/client-manual). This describes what the client shows
 * and does. The game's own Help says nothing about the map or Travel. sections4to5.test.ts pins the claims that can drift.
 * Every claim, and the code that does it:
 * - The Map panel draws the rooms around you on your floor, flat with north up (an "N" marks it: NorthMark.tsx), a triangle badge
 *   off a corner of a room with a way up (top left) or down (bottom right) (Minimap.tsx `wayExits`, `WayBadge`); a press or Enter on it opens the large map
 *   (title and label "Open the map"); with no room known it says "Walk to fill in the map"; the last five exits walked wear a chevron
 *   (Minimap.tsx `trailChevrons`: fainter the older, the newest is the heading), and - / + buttons (and keys on the focused
 *   panel) zoom it in five steps, kept by this browser (client-minimap-facing-zoom):
 *   components/Minimap.tsx `Minimap`, `MapScene`; modules/room.tsx `MapModule`.
 * - Marks on the map: $ bank, S shop, T trainer, + temple, * town square (hover names it), a skull for the room you died in
 *   ("You died here"): components/Minimap.tsx `LANDMARKS`, `MinimapNode`. While a trip or path runs, the lines it walks are
 *   marked: modules/room.tsx (`routePairs`), components/Minimap.tsx `routePairs`.
 * - A secret exit is drawn only once the game has shown it to this character (exits line), the character was told it found
 *   it, or went through it; a room reachable only through one stays off the map until then: nav/secrets.ts (header,
 *   `secretsShown`, `shownRooms`). Trips may still use such an exit (nav/secrets.ts header, ruling (a)).
 * - Area labels (client-map-area-labels, owner s472 a2 + b7): components/AreaPills.tsx, nav/areaLabels.ts, Minimap `.minimap-area`.
 * - The large map opens centred on you, zoomed in until the visited rooms of your area fill the window (never wider than
 *   `ZOOM_START`, never closer than `OPEN_ZOOM_MAX`: MapOverlay.tsx, nav/areaLabels.ts `openingZoom`, owner s629).
 * - On a round panel (hud: `--minimap-round`), a trail chevron the circle would cut is left out (Minimap.tsx `trailWithin`).
 * - The large map: title "Map", buttons Flat and Angled (the choice is kept with the account and follows it to other devices: mapFloors.ts), in Flat Floor Up, Floor Down and Back to Me (PageUp,
 *   PageDown), in Angled Turn left, Turn right, Tilt (slider), Zoom out, Zoom in, Centre on you, Close; keys
 *   Esc, + and =, -, 0, the arrows, [ and ]; drag pans, wheel or pinch zooms, a press on the dim backdrop closes it; tap a
 *   room to pick it, the line under the map shows its name and "N steps" (or "You are here"), and Go starts the trip; a tap
 *   on empty map clears the pick, and then closes the map; Go and a trip started from the map are not added to Recent Trips:
 *   components/MapOverlay.tsx (`onKeyDown`, `onPointerUp`, `go`, `start(plan, { remember: false })`); the Go button and the
 *   "steps" note are missing when the page has no runner and show `travel.blocked` when automation is off.
 * - North mark: "N" with an arrow that turns with the map: MapOverlay.tsx `northAngle`.
 * - Travel button (computer: top bar; phone: Menu, theScreen.ts), disabled with the reason as its title when automation is
 *   off or the connection is down: pages/CharacterView.tsx (`topBarActions`, `travel.blocked`); serverOptions.ts
 *   `automationBlock`, `AUTOMATION_OFF`.
 * - The Travel window: title Travel, a search box (placeholder "Place, area, bank, or monster", Enter
 *   picks the first match), tabs Destinations / Loops / My paths, an Automation… button, Esc closes: components/TravelOverlay.tsx. Search matches a
 *   place's name, area, kind words, class and `aka` (a shop's own name, travel-find-shop-by-goods; its keeper and the classes
 *   it teaches spells to, travel-search-words), a loop's `words` (its rooms): nav/overlay.ts `rank`, `KIND_WORDS`, nav/searchWords.ts.
 * - Destination list: Pinned, Your Body, Nearby and For You, Recent Trips, then areas; area groups start folded, a search opens them all, and
 *   the folds are remembered for the account; each place shows its steps or "no route" with a reason under it:
 *   TravelOverlay.tsx (`groupHead`, `isOpen`, `NoRouteNote`, `stepsCell`), nav/useTravel.ts (`open`, `toggleOpen`,
 *   `whyNoRoute`). "Look around to show routes": TravelOverlay.tsx.
 * - Nearby and For You: nearest Bank, Temple, Trainer, Town Square by route; the Trainer is for your class and your next level,
 *   else one open to all; then up to three loops that suit your level, those at or below it first: nav/overlay.ts `nearest`,
 *   `classTrainer`, `suggestedLoops` (most experience a minute first: `LoopWhy.exp`, nav/generate.ts `lapExp`, counted for this character by `loopWorth`; one worth 0 is left out; lower ones when none near your level suits). How far over your level they go is your class's (nav/classWindow.ts);
 *   a full caster's are two levels lower (`CASTER_LOWER`).
 * - Recent Trips keeps the last five picks: nav/travelStore.ts `RECENT_MAX`. Pins: the pin button on each row, per character,
 *   "Pin to the top" / "Unpin", up to 100: travelStore.ts `PINS_MAX`, useTravel.ts `togglePin`; TravelOverlay.tsx `pinButton`.
 * - Your Body: after a death the list has a section with "(your body)", one room short of the death room: death.ts section
 *   (components/TravelOverlay.tsx, nav/useTravel.ts `body`).
 * - Resting where the room hurts: nav/travel/flight.ts `hurts` (`RoomNode.harm`, `RoomNode.burns`; the wristband worn or carried),
 *   `retreatToSafe`, `restsAnyway`.
 * - Settings edited mid-run apply at once (`TravelRunner.reconfigure`, `LoopRunner.reconfigure`, `OfflineSession.retune`,
 *   the useTravel / useAutomation effects; SYS-platform-beta/run-settings-live).
 * - The confirmation (ux-loop-confirm-layout): a back button named for the tab, place and area, a "N steps / to get there"
 *   tile, the special moves under "On the Way" (when none), "How It Plays" (the settings list) with Change
 *   Settings…, a footer note on Stop Trip (Stop Loop on a loop), Cancel, Start Run (a loop: Start Loop); a route that cannot be made shows the reason
 *   in red: TravelOverlay.tsx `Confirm`; nav/overlay.ts `SPECIAL_WORDS`, `specialsText`. Start stops a path run first, as every
 *   trip start does (the map's Go, a slot, Resume): nav/useTravel.ts `start` calls `stopPath`.
 * - Route rules: only exits this character can go through (class, race, level, the item it must carry (key ring included: useTravel.ts `travellerOf`), coins for a toll,
 *   alignment, a typed phrase), judged from what the client knows of the character; an exit it cannot judge is not used;
 *   special moves cost a little more than a plain step, so a plain walk wins a tie: nav/route.ts (header, `Traveller`,
 *   `COST`), nav/gates.ts `exitGate`. Doors are read like a player reads them (`nav/doorState.ts`, SYS-platform-beta/travel-door-state-aware): the refusal line or the exit list says closed (`open`) or bolted (key, picklock for a character who can, then bash), and the move goes only once the door reads open; search for a
 *   hidden exit (not in a room too dark for the traveller's sight with no light: `Traveller.light` / `sight`, useTravel.ts `lightOf`,
 *   `DARK_SEARCH_WHY`; a carried light bright enough (`Traveller.lamp`, useTravel.ts `lampOf` from `CatalogItem.light`) is lit first,
 *   the step's retry `light <item>` then `search <dir>`); a light bought on the way: the plan's `dark` (`DarkPlan`, `lightBuyPlan`,
 *   `darkNeed`; TravelOverlay `DarkBanner` / `DarkButtons`, choice "light" = `Traveller.buyLight`, travel.ts `headToLight`;
 *   stream/rooms-layout.ts `lightSales`, gang shops left out; SYS-platform-beta/nav-light-buy-on-way); a loop card's dark note judged by sight and
 *   lamp (`LoopWhy.darkest`, components/LoopMaker.tsx `darkNote`, nav/gates.ts `seesIn`; SYS-platform-beta/nav-loop-dark-note-sight); type the room's phrases for a concealed exit they unlock (`push stud`, nav/gates.ts `concealedOpeners`);
 *   a room script's phrase that opens one (`remoteaction`, nav/specialCommands.ts `roomScriptLevers`) only once its tests pass,
 *   a chance one typed `chanceTries` times, a quest's stage typed once the stream has seen the game prove it (`nav/questLearn.ts`, SYS-platform-beta/nav-quest-step-earned), else refused (`QUEST_WHY`; SYS-platform-beta/nav-sweep-hidden-exit-not-openable);
 *   a jump that can miss only on a confirmed run (`Traveller.jumps`, TravelOverlay `JumpBanner`, route.ts `jumpOf`, choice "jump";
 *   SYS-platform-beta/nav-sweep-unknown-ability-check, owner s637; a loop's lap that jumps is asked once for every lap, route.ts `lapJumpOf` / `mergeJumps`, the 3-miss stop counts per lap,
 *   SYS-platform-beta/nav-jump-loop-laps-ask, owner s638; Agility comes from a `st` the client sends once and hides, stream/quietReply.ts, useTravel.ts `askAgility`, HeadlessClient `awaitStat`,
 *   SYS-platform-beta/nav-jump-agility-needs-st, owner s638; a loop the player recorded reads its typed jump the same way, route.ts
 *   `commandGateOf`, and a page reload's pick-up waits for that `st`, useTravel.ts `reloadAgilityRef`, nav-jump-loop-real-loops s640);
 *   a phrase that casts a lasting state on you with no HP harm (black gem at the Altar of Blood) only on a confirmed run
 *   (`Traveller.casts`, gates.ts opaque `cast`, routeJumps.ts `castOf`, TravelOverlay `CastBanner`, choice "cast";
 *   SYS-platform-beta/nav-gated-loop-altar-exit-cast, owner s768 "ask once"; the runner's blind and cannot-act holds wait it out);
 *   a concealed exit other rooms' phrases unlock is reached by walking to each and typing it in place first (`lever` steps,
 *   nav/gates.ts `remoteOpeners`, nav/route.ts `openerPlan`; re-hides after RELOCK_SECONDS 300, engine exitRelock.ts); when this character can't work one,
 *   the refusal names its need and room (route.ts `remoteRefusal`, `RemoteOpener.place`; SYS-platform-beta/nav-remote-opener-why-text, owner s638):
 *   nav/route.ts `RouteStep.retry`. A door whose bash modifier is at or below -150 (`UNBASHABLE_MOD`: no race's STR cap
 *   can bash it; 228 shipped, the 1:1169 rusted gate among them) is never routed through; a harder door costs more
 *   (SYS-platform-beta/nav-unbashable-doors-openers); with STR and Picklocks known, a verb whose odds are nil is left out and
 *   a door with both nil is gone round (route.ts `doorOdds`, SYS-platform-beta/nav-door-odds-from-stats). Bashes: after 5 the trip goes round the door when it can and no key exit
 *   was passed, else it bashes on, up to 30, resting first below the rest mark; past a key exit it stops rather than go
 *   round ("the way on from here won't open, and going round may need another <item>"). The walk to a loop counts the
 *   loop's rooms as the goal, and a lap the step's own room, so both bash on when nothing else gets in: nav/route.ts `RETRY_REPEATS`,
 *   `BASHES_BEFORE_DETOUR`, `bashHurt`, `keyPassed`, `wayRound` (SYS-platform-beta/bolted-door-bash-retry,
 *   bots-cap4-sewer-door-777, travel-loop-door-detour-no-way-round). Struck while working a door, a trip set to fight back fights first and takes the door up at its
 *   next try after the kill: travel.ts `obstacleStep` under `automation/stepOrder.ts` (SYS-platform-beta/travel-door-fight-first, owner s606; the order since
 *   runner-defend-first-foundation). A trap exit (nav/gates.ts `{k:"trap"}`, types 9 / 0x18 armed): for a character with Traps above 0
 *   (`Traveller.traps`, the `self` push, game-state `traps`) travel.ts `trapPrep` sends `search <dir>` up to `TRAP_SEARCHES` (a find
 *   ends it; a spell trap, exitType 0x18, is not searched), then `disarm trap <dir>` up to `TRAP_DISARMS` until the disarmed line, then walks (also when out of tries, noted in the status line); a carry-through settles the step; a disarm holds
 *   `TRAP_REARM_MS` (SYS-platform-beta/nav-trap-search-disarm). The profile's `attacked` has a third value "all" ("Fight Everything
 *   on the Way", SYS-platform-beta/nav-travel-fight-all): travel.ts `opens` opens fights on a destination trip as a loop does, and adds
 *   the monsters the rules mark attack to `foes` (a loop too: runner-attack-rule-ignored-hooded-man).
 * - Key items bought on the way: with no route but through a key exit, a door whose key or an opener whose item (a script's checkitem) a shop in reach sells (ever stocked, `everStocked`) at a price the purse
 *   covers at its dearest, the trip walks there, sends `buy <item>`, reads the pack silently, then goes on; the confirmation says "buys a
 *   <item> on the way (up to N gold)"; a buy that didn't take stops it: nav/route.ts `keyBuyPlan`, nav/travel.ts
 *   `headToShop` / `bought`, stream/rooms-layout.ts `keySales` (SYS-platform-beta/key-item-auto-buy).
 *   Gear a moving room checks for, on the only way (nav-sweep-map17-start-no-way-out): nav/route.ts `gearBuyPlan`, the plan's
 *   `buy.gear` (the run takes the one-way "gear" choice), `keySales` lists drift gear (`RoomDrift.stay.carry`) too.
 *   A loop's lap too (SYS-platform-beta/key-item-auto-buy-loops): a silent pack read after a key exit, then before a lap whose key item is
 *   gone with no way round, the buy leg and back to that step (nav/route.ts `lapKeyBuy`, `lapKeyMissing`, `withoutLapKeys`;
 *   nav/travel.ts `headToShopForLap`); the loop page: "buys a <item> before a lap that needs one (up to N gold each)".
 * - A door's key fetched on the way (SYS-platform-beta/travel-key-detour, owner s642/s643): with no route but through a door
 *   whose key no shop sells, the approach leg walks to a floor this character saw it on this sitting (A, nav/keyDetour.ts
 *   `SeenKeys`, fed by useTravel.ts from `itemsOnGround`), else to the nearest spawn room of a monster that drops it (B,
 *   `lairOffers` by LOOPDROPS: `seen` = nav/keyDropsStore.ts, a key that shows on the floor after this character's kill there,
 *   `GameState.lastKill`, plus, on a loop run, every key item's droppers (a gated loop's gate key, a lap key, a key a chain needs), nav/gateDrops.ts, nav-gated-loop-drop-steer owner s763, nav-loop-key-drop-steer owner s769; `data` = the engine's `drops` rows; `off` = none) and fights it there (`KEY_HUNT_MS` 30 min, an `l`
 *   after each kill: the game names no item drop; a spawn's own name "small mummy" is the mummy, keyDetour.ts `lairName`). The
 *   `get` keeps the carry cap (`routeKeyPickup`). Else a stop line naming the key it has not seen (`keyStopLine`); the Travel window says "The way there needs..." (`keyNeedText`) and, for a fetch,
 *   "picks up the <key> you saw in <room> on the way" / "types \"<phrase>\" in <room> for the <key> on the way" (a room script's
 *   `giveitem`, or an NPC's ASK answer that gives it, typed `ask <npc> <topic>`: keyDetour.ts `scriptOffers`,
 *   travel-room-script-item-source, nav-errand-npc-scripts) / "fights a <monster> in <room> for the <key> on the way" (TravelOverlay `fetchText`). A fight for a key recovers up to Rest Until / Recover Until
 *   one step short of it (travel.ts `keyFightNext`, CombatLayer `recoverBeforeFight`); a fight room with no way out but the
 *   locked door (keyDetour.ts `noWayOut`, planned) gets the No Way Out warning (TravelOverlay `noWayOutText`) and is never
 *   run from (travel.ts `cornered`; SYS-platform-beta/travel-guard-fight-no-retreat, owner s653).
 *   A loop's lap too (SYS-platform-beta/nav-gated-loop-lap-second-key): a lap step whose key no shop sells and with no way round,
 *   fetched from the same sources before the lap (keyDetour.ts `lapKeyFetch`, travel.ts `headToKeyForLap`); the loop page words
 *   it as the fetch line, ending in "before the lap" for "on the way" (TravelOverlay `lapFetchText`).
 * - Tolls: gold, paid by the exit's own move; a route counts a toll as a special move; with too little gold the trip stops
 *   "Stopped: you can't pay the N gold toll ahead and no bank trip covered it." (the text says it without the number): nav/travel.ts (`tollOf`, line with that
 *   text), nav/gates.ts `toll`. Trips to a place make no bank trip; loops can (see paths-and-loops).
 * - Danger: rooms where the character died, and rooms where it saw a monster whose rule is Avoid; kept per character, up to
 *   40, oldest dropped, saved with the other settings; routes go round them when there is another way, and the chip adds
 *   "(no way round <room>, <why>)" when there is not; a monster set to Avoid also makes the run route round its room for 10
 *   minutes: nav/danger.ts `DANGER_MAX`, `addDanger`; nav/travel.ts `planSafe`, `dangerAhead`, `AVOID_MS`;
 *   storage/serverSettings.ts `PARTS` ("danger"). Only what the player met is on it (nav/danger.ts header).
 * - The run on the status line: "<place> · N steps left · <note>", Stop Trip (Stop Loop on a loop); stopped: the reason, Resume Run, Close; a
 *   finished run ("Done: ...") has no Resume Run: layout/statusModel.ts `statusLine`, `resumable`; layout/StatusLine.tsx. After
 *   Step Back the stopped run stays on the line with Resume Run (nav-resume-after-step-back): useTravel.ts `heldRef`, `shownStatus`
 *   `buttonFor`. A finished trip: "Done: you're at <place>.": nav/travel.ts.
 * - Server-dependent: whether Travel is allowed reads `ctx.server.automation` (the line at the end).
 * - Autopilot (ADR-0027 amended s477; SYS-platform-beta/offline-intentional-only): whether the server has it reads
 *   `ctx.server.offline` (OFFPLAY, engine net/session.ts `syncServerOptions`). The run chip's Autopilot and its
 *   empty-bank line: components/TravelOverlay.tsx `AutopilotButton`, `NO_AUTOPILOT_TIME`. The sheet (Autopilot time from
 *   nav/offline.ts `allowanceText`, If a player attacks Run / Fight back, Tell me when it ends, Start autopilot):
 *   `AutopilotSheet`, `OfflinePushTick`. Leave the Realm with a run going: components/LeaveDialog.tsx `RunLeaveAsk`.
 *   The hand-over at once on `go` (a dropped link never hands over): engine net/server.ts `handleOffline`, `beginHandover`;
 *   the tab back to the list: hooks/useGameConnection.ts (`started`). Earned while playing, spent per character on
 *   autopilot: engine platform/offlineAllowance.ts. Stops: the run's own, plus "Your autopilot time ran out.", "The sysop
 *   stopped the run.", "The server restarted.", the nightly cleanup; the wind-down walks to a calm room and quits, except on a restart, which
 *   hangs up at once (engine net/server/shutdown.ts `stop`): ADR-0027 decision 4, web-client headless `windDown`. Last life refused: engine `LAST_LIFE_REFUSAL`. The return card
 *   "While you were away", Take over / Enter the Realm: components/OfflineCard.tsx, nav/offlineCard.ts.
 * - Rooms That Move You: who a room spell moves and who it leaves put (the lake's rare Galleon landing for a fit boater,
 *   about 2% a cast): nav/roomDrift.ts (`RoomStay.rare`, `stayWords`); the route goes round them: nav/route.ts
 *   (`judgeDrift`). The One Way warning, its can-kill and will-kill lines and its buttons: components/TravelOverlay.tsx (`OneWayBanner`,
 *   `OneWayButtons`, `oneWayText`, `oneWayStart`); route.ts (`OneWay`, `oneWayOf`). The fall wait, one look and the
 *   30 s second look: nav/travel.ts (`falling`, `DROP_WAIT_MS`). The choice kept by Resume, autopilot and a reload:
 *   nav/useTravel.ts (`start(p, {oneWay})`), nav/reloadResume.ts.
 * - A trip to a place never ends on its Fight Weapon (travel-missing-fight-weapon): nav/travel/fight.ts `armFor` gives a
 *   destination run `FightArm.step` (automation/weapons.ts), which never answers `stop`; a loop keeps `WeaponSwap.arm` and its stop.
 */
export const MAP_AND_TRAVEL: ManualSection = {
  id: "map-and-travel",
  title: "Map and Travel",
  summary: "The map, finding a place, and having the client walk you there.",
  blocks: (ctx) => [
    { kind: "p", text: "The game's own Help doesn't cover the map or Travel." },

    { kind: "h", text: ctx.lazarus ? "The Map Leaf" : "The Map Panel" },
    { kind: "p", text: (ctx.lazarus ? "The Map leaf" : "The Map panel") + " draws your floor with north at the top, marked by a small N. A small triangle off a room's corner shows a way up (top left) or a way down (bottom right). Small arrowheads mark the last five steps you walked, fainter as they age, and the newest and largest shows your heading. On a round map, an arrowhead the edge would cut is left off." },
    { kind: "p", text: "Press - and + to zoom, and read your area's name in the label at the top. If the map stays empty, type `look`." },
    { kind: "list", items: [
      "$ is a bank, S a shop, T a trainer, + a temple, and * the town square. Hover over a room to see its name.",
      "A skull marks the room where you died.",
      "A running trip or path marks the way it walks.",
    ] },
    { kind: "p", text: "A secret exit shows once the game has shown it to you. Rooms behind it stay hidden until then." },
    ctx.lazarus
      ? { kind: "devices", phone: "Press the Map tab, then tap the map to open the large map.", desktop: "Press the Map tab, then click the map to open the large map." }
      : { kind: "devices", phone: "The Map panel is on the Map tab. Tap it to open the large map.", desktop: "Click the Map panel to open the large map." },

    { kind: "h", text: "The Large Map" },
    { kind: "p", text: "The large map opens with you in the middle, zoomed in so the rooms you know in your area fill the window." },
    { kind: "devices",
      phone: "Drag to move the map and pinch to zoom. Tap a room to choose it, then press Go to walk there. Tap empty map to clear the room you chose, and again to close the map.",
      desktop: "Drag to move the map and turn the wheel to zoom. Click a room to choose it, then press Go to walk there. Click empty map to clear the room you chose, and again to close the map." },
    { kind: "p", text: "If the way has a jump, a one-way drop, a dark room, or another risk you must agree to, Go opens Travel to ask you first." },
    { kind: "p", text: "With a keyboard, + and - zoom, 0 centers on you, the arrow keys move the map, [ and ] turn it, and Esc closes it." },
    { kind: "p", text: "The large map starts flat, with north at the top and one floor at a time. Floor Up and Floor Down show the other floors, named from yours (Your Floor, 1 Up, 2 Down), and Back to Me returns to yours. Angled stacks the floors and lets you turn and tilt the map. The map remembers your choice on every device." },
    { kind: "p", text: "Your area's name is at the top, and zooming out shows the names of the other areas you have been in. A name never covers a room, so one with no clear space nearby stays hidden until you zoom." },
    { kind: "devices",
      phone: "Tap a label to light up that area. Tap it again to zoom to it.",
      desktop: "Click a label to light up that area. Click it again to zoom to it." },
    { kind: "p", text: "If Travel is turned off, the line under the map says why." },

    { kind: "h", text: "Travel" },
    { kind: "p", text: "Travel walks your character to a place. It types each move for you and waits for the game to answer." },
    { kind: "devices", phone: "Open Menu, then press Travel….", desktop: ctx.lazarus ? "Press Travel…, beside the status line under the command line." : "Press Travel… in the top bar." },
    ctx.server === null
      ? { kind: "p", text: "A sysop can turn Travel off, and the Travel… button is then dimmed. Hover over it to see why." }
      : ctx.server.automation
        ? { kind: "p", text: "Travel is on for this server." }
        : { kind: "p", text: "Travel is turned off on this server." },
    { kind: "p", text: "The Travel window has two tabs: Destinations and Loops. My Places, at the top of Destinations, has the rooms you saved and the one-way paths you recorded. My Loops, at the top of Loops, has the loops you made or recorded. Automation… opens the settings that trips, loops, and paths share." },
    { kind: "see", id: "paths-and-loops", text: "Paths and Loops: the Loops tab" },

    { kind: "h", text: "Saving a Place" },
    { kind: "p", text: "To keep the room you're in, open Travel, press Save This Place, and name it. To keep another room, choose it on the large map and press Save This Place there." },
    { kind: "p", text: "Places are shared by every character on your account, up to 100. Press one to travel there. Rename and Delete are under it." },

    { kind: "h", text: "Finding a Place" },
    { kind: "p", text: "Search by a place's name, its area, or its kind, such as bank or trainer. You can also search for a shop's own name or its keeper, a trainer's class, the class a shop sells spells for, or a monster." },
    { kind: "p", text: "On the Loops tab, you can also search for a room the loop goes through, or a room next to its area." },
    { kind: "p", text: "Every word you type must match, but you can leave out spaces. Press Enter to choose the first match." },
    { kind: "p", text: "A big area with no place of its own on the list, such as a shop, bank, trainer, temple, guild, town square, arena, or lair, has a Way in at its nearest edge." },
    { kind: "p", text: "A room where you hand over items for something else is listed under the room's own name." },
    { kind: "p", text: "Each place shows how many steps away it is. If you can't get there, it says no route and why. If no steps show, type `look`." },
    { kind: "p", text: "The lists, from the top:" },
    { kind: "list", items: [
      "Pinned: places you pinned.",
      "Your Body: your body, after a death.",
      "Nearby and For You: the nearest Bank, Temple, Trainer, and Town Square, then up to three loops for your level and class. A Mage, Priest, or Druid gets easier loops. A loop with nothing your character fights, such as a town's guards, is left out. If no loop near your level suits you, you get easier ones. The Trainer is one that trains your next level, from your class first and then one open to all. If none does, it is your class's nearest trainer.",
      "Recent Trips: the last five trips and loops you started.",
      "Every area, folded. Press an area to open it.",
    ] },
    { kind: "p", text: "Press the pin beside a place to keep it at the top. Each character can pin up to 100." },
    { kind: "see", id: "death", text: "When a Character Dies" },

    { kind: "h", text: "Starting a Trip" },
    { kind: "p", text: "Choose a place, and Travel shows how many steps it takes and, under On the Way, anything special the trip will do:" },
    { kind: "list", items: [
      "buys a key item, such as a room ticket, or the gear a room that moves you needs, spending up to the gold shown",
      "on a loop: buys a key item before each lap that needs one",
      "picks up a door's key you saw, types a phrase for one, or fights for one, before reaching that door",
      "opens or bashes a door",
      "searches for a hidden exit",
      "pays a toll",
      "uses a key or ticket",
      "types a phrase (climb, go…)",
      "crosses a trapped exit",
      "crosses a spell exit",
      "uses a secret exit",
      "drops down a one-way fall",
      "uses a room's command (go portal, push panel…)",
      "works a lever or button in another room (pull lever…)",
    ] },
    { kind: "p", text: "How It Plays shows how the trip will fight, rest, and run. Press Edit Settings… to change them, even while the trip runs: reopen Travel to reach it." },
    { kind: "p", text: "Under Fighting, Attacked on the Way sets what a trip does about monsters:" },
    { kind: "list", items: [
      "Fight Back, Then Carry On: answers an attack and goes on. A monster that swings at you and misses has attacked too, so a trip that was resting fights it.",
      "Don't Fight, Walk Away: never fights back, and leaves the room when a monster attacks. If a monster swings at you while you rest, the trip moves to a room it has seen with nothing hostile in it and rests there.",
      "Fight Everything on the Way: starts a fight with every hostile monster it meets, and with any monster you marked Attack under Monsters, then carries on to the place. It leaves out a monster ruled Avoid, Leave on Sight, or Ignore, and one nothing you fight with can hurt. It keeps the same sneak and backstab, crowd limit, rest and run, and heal rules as a loop.",
    ] },
    { kind: "p", text: "A trip never stops over your Fight Weapon. If you don't carry it, or it won't wield, the trip fights with what's in your hand and says so, then wields it again once you carry it. A loop stops instead, so you don't hunt without it." },
    { kind: "p", text: "Press Start Run to go, and if there is no route, Travel says why in red. Starting a trip stops any path that is running, but a start Travel refuses leaves the path running." },

    { kind: "h", text: "How the Route Is Chosen" },
    { kind: "p", text: "Travel takes the shortest way your character can walk and reads a shut door the way you would. It opens a door that is only closed, and picks the lock or bashes one that is locked. It also searches for hidden exits." },
    { kind: "p", text: "Travel goes on searching for a hidden exit the map knows about until it finds it, and after ten tries it waits a little longer between searches. If a monster attacks, it fights first and then goes back to searching. Press Stop Trip to make it give up." },
    { kind: "p", text: "Searching fails in a room too dark to see in. Some races see in the dark, and some gear helps. A character who can't see there needs a light to search: a Light buff for a spell you know, or a torch or lantern in the kit or your pack. Travel lights one from your pack before the search. Without one, it goes around, or says so if there is no other way." },

    { kind: "h", text: "Buying a Light on the Way" },
    { kind: "p", text: "A Needs a Light note names a shop that sells a light, and its price. The note shows when the shortest way, or the only way, searches a room too dark for you." },
    { kind: "p", text: "Buy a Light First buys the cheapest light bright enough for that room, then lights it before the search, and it is missing if you can't afford one. Go Another Way walks around the dark room, and Cancel goes back." },
    { kind: "p", text: "A loop counts the dark searches on its lap too. The client keeps your choice through Resume Run, Autopilot, and a page reload." },
    { kind: "p", text: "A loop's card also says when rooms on its lap are too dark to see in. It stays quiet if your sight sees in the darkest of them, as a Dwarf's does. If a light you carry does, it tells you to light it, and otherwise it says to carry one." },
    { kind: "p", text: "Some secret walls open when you type a phrase, such as `push stud`. The trip types it for you." },
    { kind: "p", text: "Some open from another room, with a lever or a button. The trip goes there first, pulls or pushes, and comes back. A wall opened this way closes again after about five minutes." },
    { kind: "p", text: "A winch needs a Strength roll, so the trip pulls it several times. The lower your Strength, the more pulls it makes, up to 10." },
    { kind: "p", text: "If you can't work a lever in another room, the refusal names what it needs and where. For example: \"needs more Strength (to open it from Guardroom)\"." },
    { kind: "p", text: "Some phrases work only after a quest, such as a spoken password. Travel types one only after the game has shown it that you reached that step, and until then it refuses and says why. A step you finished before Travel was watching stays refused until the game shows its text again." },
    { kind: "p", text: "If you carry a door's key, Travel uses it before it picks the lock or bashes. A door no one can bash still opens with its key. If the key is in a room on the way, Travel picks it up first, unless that would put you over your Pick Up While Carrying limit." },
    { kind: "p", text: "Travel never tries a door that no one can bash, such as a gate rusted shut. It goes around a door your Strength can't bash and your Picklocks can't pick the lock. If only one of the two can work, it tries only that one." },
    { kind: "p", text: "A lever opens some of those doors and gates, and shuts one that is open, so the trip tries the door first and pulls the lever if the door is shut." },
    { kind: "p", text: "When the lever is in another room, the trip walks there and back. A door opened this way locks again after about five minutes." },
    { kind: "p", text: "After five bashes, the trip looks for another way, and bashes on if there is none. It rests first when your HP is under your Rest Below mark. In a party, the members help with a locked door (see Party)." },
    { kind: "p", text: "If something attacks you while the trip works a door, it fights back first, then goes back to the door. Set to Don't Fight, Walk Away, it backs off the way it came, rests to your Rest Until mark, and returns to the door. After a third back-off from the same door, the trip stops in the clear room and says why." },
    { kind: "p", text: "If a door sticks past stairs that use up a key item, the trip stops. Going around could need another key item." },
    { kind: "h", text: "Traps on the Way" },
    { kind: "p", text: "A trapped exit can hurt you or carry you through it, so if your stat screen shows Traps above 0, the trip deals with the trap first. It searches the exit up to 3 times, tries to disarm it up to 5 times, and goes through once the trap is disarmed. An armed trap is still disarmed after a search finds nothing, because Travel knows the map. A spell trap is never found by a search, so the trip goes straight to disarming it." },
    { kind: "p", text: "If it runs out of disarm tries, the trip goes through the trap anyway and says so in its status line. If a failed try carries you through the exit, the trip carries on from there. Rest and run still apply to the HP a trap costs. A disarmed trap stays safe for about five minutes, so a loop does not disarm it again on the next lap. A character with no Traps walks through a trap, unless a party member can disarm it for the party (see Party)." },

    { kind: "h", text: "Buying a Key on the Way" },
    { kind: "p", text: "Some ways need an item you can buy, such as a room ticket or a door's key, and if you have none, the trip buys one at the nearest shop that sells it. It buys only if you carry enough gold for the highest price and the item fits under your Pick Up While Carrying limit. If it doesn't fit, the trip stops and says so. Bank withdrawals for tolls can pass that limit but never leave you too heavy to move." },
    { kind: "p", text: "A loop buys a new one before each lap that uses one up, unless there is another way around." },
    { kind: "p", text: "A loop's trip to the bank or a trainer buys one the same way, then goes on. If it can't buy one, it skips that trip and says why." },
    { kind: "p", text: "In a party, each member needs their own. See Keys and Tickets for the Party, under Party." },

    { kind: "h", text: "Fetching a Door's Key" },
    { kind: "p", text: "When the only way on is a locked door and no shop sells its key, Travel fetches the key first." },
    { kind: "p", text: "If you saw the key on a floor this session, the trip walks there and picks it up, as long as it fits under your Pick Up While Carrying limit." },
    { kind: "p", text: "Some rooms give you an item when you type a phrase there. If one gives the key, the trip tries that before any fight: it goes there, types the phrase, and checks your inventory." },
    { kind: "p", text: "If not, the trip goes to a room where a monster that drops the key lives and fights there until one drops it, for up to 30 minutes. After each kill it looks at the floor, since the game doesn't say what a monster drops." },
    { kind: "p", text: "It chooses a monster that suits your level. If only stronger monsters drop the key, it fights the nearest to your level. A Strong Monster for a Key warning says so before you go. While it waits, the status line counts your kills there." },
    { kind: "p", text: "On most servers, Travel trusts only monsters you have seen drop that key, and it remembers those drops between sessions. Some servers let Travel use the game's drop lists instead, and others never let it fight for a key." },
    { kind: "p", text: "Where Travel trusts only drops you have seen, loops are the exception. For a loop, Travel may fight any monster the game lists as dropping a key the loop needs. That covers the door in front of it, a door on its laps, and every key on the way to those keys." },
    { kind: "p", text: "A monster that lives in the locked door's own room guards it. On every server, Travel fights that guard for the key, then opens the door. If no key drops, the trip stops. A way with two guarded doors gets both keys in turn." },
    { kind: "p", text: "Before any fight for a key, the trip rests up to your Rest Until mark, even if you are above Rest Below, and recovers mana up to your Recover Until mark. If Rest Below or Recover Below is off, that rest is skipped." },
    { kind: "p", text: "In some guard rooms the only exit is the locked door, and the Travel window shows a No Way Out warning for those rooms. Your Leave the Fight setting can't get you out of that fight, so the trip fights on, but Heal in a Fight Below still works there." },
    { kind: "p", text: "If Travel knows of no key, the trip stops and names the key the door needs." },
    { kind: "p", text: "Your party follows you to the key, as on any trip." },

    { kind: "h", text: "Tolls" },
    { kind: "p", text: "Some exits cost gold, and the trip pays the toll as it moves. If you can't pay a toll ahead, the trip stops: get some gold, then press Resume Run." },
    { kind: "p", text: "A trip to a place never goes to the bank for gold, but a loop can." },

    { kind: "h", text: "Gates" },
    { kind: "p", text: "A gate is an exit that needs a level, class, race, key, or typed phrase. Travel skips gates your character can't pass. When that leaves no route, Travel names the gate, and one you can do something about, such as a level or a light, comes first." },
    { kind: "p", text: "A key on your key ring counts as carried." },

    { kind: "h", text: "Rooms That Move You" },
    { kind: "p", text: "A few rooms have a spell that moves whoever stands in them." },
    { kind: "list", items: [
      "Deep water carries off anyone without a boat. Even in a boat, you have a 1 in 2 chance of landing elsewhere under level 50, and about 2 in 100 at level 50 or more.",
      "Some places let only Good and Saint characters stay, and move everyone else out.",
      "Some holes drop anyone without climbing gear. The fall hurts, and you can't climb back up without that gear.",
    ] },
    { kind: "p", text: "Travel goes around these rooms, or says why if it can't." },
    { kind: "p", text: "Sometimes the only way crosses one of these rooms. If a shop in reach sells the gear that keeps you put, Travel buys it on the way, as it does a key item. The plan names the gear and its price, and if you can't afford it, Travel says what it costs." },
    { kind: "p", text: "A trip never takes a drop on its own. When a drop is the only way, a One Way warning names the room, the fall's damage at your level, and the nearest shop past the drop that sells a way back up." },
    { kind: "p", text: "The trip rests before the drop. If the fall can kill you even at full HP, the warning says so." },
    { kind: "p", text: "The Buy button names the gear and buys it on the way, so you walk instead of falling. When the way back needs two items, the button is Buy Both First and buys both. It shows the price and is missing if you can't afford it. Go Anyway takes the drop, and Cancel goes back." },
    { kind: "p", text: "After you land, the trip looks and walks on, and it stops if you're still in the hole after 30 seconds." },
    { kind: "p", text: "The client keeps your choice, Go Anyway or the Buy button, through Resume Run, Autopilot, and a page reload. Any other move that could kill you at full HP stops the trip." },
    { kind: "p", text: "If you start inside one of these rooms, the trip walks out through them." },

    { kind: "h", text: "Jumps" },
    { kind: "p", text: "A few ways cross a gap with a jump, such as from roof to roof. Each jump rolls against your Agility. A miss drops you somewhere below, and the fall hurts." },
    { kind: "p", text: "A trip never jumps unless you say so. When a jump is the only way, a Jump warning gives your odds and where a miss lands." },
    { kind: "p", text: "Go Anyway takes the jump, and Cancel goes back. Travel needs your Agility for the odds, so if it doesn't know it yet, it types `stat` once for you and hides that one reply. In a fight, or while you are in an editor, it can't, so type `stat` yourself first." },
    { kind: "p", text: "On a loop, Travel asks once, and Go Anyway covers every lap, the way to the loop, and the way back. The trip rests before each jump so the fall can't kill you. After a miss, the trip looks and plans again from where you landed. After 3 misses in one trip, or in one lap of a loop, it stops." },
    { kind: "p", text: "Travel never takes a jump whose fall could kill you at full HP. The client keeps your Go Anyway choice through Resume Run, Autopilot, and a page reload." },
    { kind: "h", text: "Spells on the Way" },
    { kind: "p", text: "A few ways out put a spell on you, such as the Altar of Blood's `touch altar`, which leaves you blind and confused for a while. A trip never takes one unless you say so." },
    { kind: "p", text: "When one is the only way, a Spell on You warning names it. Go Anyway takes it, and Travel waits until you can see and act again before it goes on. A way that casts something that hurts is never taken." },

    { kind: "h", text: "Danger" },
    { kind: "p", text: "Each character keeps a danger list of up to 40 rooms: rooms where they died and rooms where a run saw a monster set to Avoid. The oldest drop off first." },
    { kind: "p", text: "Trips go around these rooms when they can. When they can't, the status line names the room in red until you have passed it." },
    { kind: "p", text: "Trips also go around rooms where a monster can kill your character in one round, or knock it out. When a trip does go through some, a Deadly Rooms warning (Deadly Room when there is one) names them before you start and says which of the two it is. The status line warns you before each one. The warning counts your character's hit points, armor, damage resistance, and magic resistance as they are now. When you lead a party, a room counts as deadly if it is deadly for anyone in it, and the warning never says for whom." },
    { kind: "p", text: "The Go Around Deadly Rooms box turns this on or off, and it starts ticked. The way around can be much longer, so if you untick the box, trips take the short way, with the warning. With it ticked, a trip keeps to the safe way when it plans again on the road, and it also plans again when someone joins or leaves the party." },
    { kind: "p", text: "On a loop, the box covers the way there, and the loop still walks its own rooms, deadly or not. The one box covers every trip and loop this character plans, on every device. You'll find it on a trip's plan when there is a way around, and in the settings under Deadly Rooms." },
    { kind: "p", text: "With the box ticked, Travel asks before it takes a trip that has no safe way, and Step Back asks too. A run skips a bank or training trip it can't make safely. Running away misses deadly rooms when another exit is open, but getting out comes first." },
    { kind: "p", text: "A monster set to Avoid also keeps trips out of its room for 10 minutes." },
    { kind: "p", text: "When a room hurts you, a trip or loop walks to a safe one before it rests. The desert counts too, unless you carry something that guards you from it. With no safe room in reach there, it rests where it is." },
    { kind: "p", text: "The danger list follows you to your other devices." },
    { kind: "see", id: "settings-and-devices", text: "Settings and Devices" },

    { kind: "h", text: "While a Trip Runs" },
    { kind: "p", text: "The status line shows the place, the steps left, and what the trip is doing. Press Stop Trip to stop it (Stop Loop, on a loop). The moves a trip sends show in the terminal as dim lines." },
    { kind: "p", text: "Press Step Back (a path has it too) to stop and go back to the room you were in before, one room each press. It goes at once, even in a fight, without stopping to fight, heal, or rest first. If a move is on its way, yours or the trip's, Step Back waits for it to land, then goes back from where you arrive. The run you stopped still shows, with Resume Run to carry it on from there." },
    { kind: "p", text: "When the line is too narrow for every button, Step Back (then Autopilot) moves under +N More, but Stop always stays." },
    { kind: "p", text: "If the trip stops early, the bar says why. Resume Run carries on from your room with your current settings." },
    { kind: "p", text: "If something holds you so you can't move, the trip waits for the hold to wear off, however long that takes, and then sends the move again. Until the game says the hold wore off, it tries the move every 30 seconds. If a blow stopped the move, it tries again after 5 seconds. Running from a fight waits the same way." },
    { kind: "p", text: "Typing your own commands can stop or pause a trip." },
    { kind: "p", text: "If you reload the page while you play, you go straight back into the Realm and the run picks up from your room. If the character list shows instead, enter the Realm within about 30 seconds (a sysop can change this). A second reload within a minute stops it, and another tab or device never picks it up." },
    { kind: "see", id: "paths-and-loops", text: "Paths and Loops: what stops a run" },

    { kind: "h", text: "Autopilot" },
    ...(ctx.server !== null && ctx.server.offline !== true
      ? [{ kind: "p" as const, text: "This server has no Autopilot. A trip or loop stops when you leave." }]
      : [
        { kind: "p" as const, text: ctx.server === null
          ? "Some servers have Autopilot. It keeps your trip or loop running on the server while you are away."
          : "Autopilot keeps your trip or loop running on the server while you are away." },
        { kind: "p" as const, text: "Start the run, then press Autopilot on the status line. Leave the Realm also offers it while a run is going." },
        { kind: "p" as const, text: "The Autopilot window shows your Autopilot time. You earn it by playing, and each character on Autopilot spends it." },
        { kind: "p" as const, text: "Choose Run or Fight Back for when a player attacks. Tell me when it ends sends a notice to this device." },
        { kind: "p" as const, text: "Press Start Autopilot, and the server plays with your settings while this tab goes back to your characters." },
        { kind: "p" as const, text: "Closing the tab or losing the connection never starts Autopilot. Unless you reload in time, the run stops and the character leaves the game." },
        { kind: "p" as const, text: "Autopilot also stops when your Autopilot time runs out or the sysop stops it, and the character then walks to a quiet room and leaves. If the server restarts, the run ends at once, with no walk to a quiet room." },
        { kind: "p" as const, text: "A character on their last life can't use Autopilot." },
        { kind: "p" as const, text: "When you come back, While You Were Away shows what happened, and Take Over lets you play the character yourself." },
      ]),
  ],
};
