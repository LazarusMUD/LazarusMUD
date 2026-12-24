import type { ManualSection } from "./types.js";
import { PARTY_LAZARUS } from "./lazarus.js";

/**
 * Section 7 of the client manual (SYS-platform-beta/client-manual). This describes what the client does for a party and for
 * several characters. The game's own Help covers parties themselves. Every claim, and the code that does it:
 * - Characters button, "Characters (n)" count, an "Up to N ..." cap line (N is the server's cap, so it is read from the
 *   panel and never written here): pages/TerminalPage.tsx `charactersButton`, components/CharactersPanel.tsx. The button shows
 *   when the cap is above 1 or two characters are in.
 * - The panel's rows: Enter, Switch to, Leave the Realm; status line (HP, mana or kai, "in combat", room, "Disconnected"), the
 *   order it is running, "Playing", "In the Realm": CharactersPanel.tsx, companions/companions.ts `orderLabel`. Every character
 *   keeps running while another is on screen: pages/TerminalPage.tsx header comment (hidden views stay mounted).
 * - Chips (two or more characters), a click switches, hover text with the state word and HP %, Alt+1 to Alt+9 and Alt+backtick, a key you
 *   bound wins: components/CharacterChips.tsx, companions/quickSwitch.ts (`switchTarget`, `nextKey`, `chipState`: starting, dead,
 *   reconnecting, needs you, stopped, fighting). The Next character action-bar button: manual/controls.ts, actions/catalog.ts.
 * - Alerts from a character you are not watching: death, low HP (below a third: companions.ts `LOW_HP`), mortally wounded, stopped (a loop or Travel gave up), a follow that ended, can't reach you, a quit that stopped; at most 5 stand; Switch to <name> and
 *   Close; switching answers them: companions.ts `alertsBetween`, components/CompanionAlerts.tsx, TerminalPage.tsx `ALERTS_MAX`.
 * - Come to Me / Stop Coming to Me, Join <name>'s Group, "In <name>'s group", Rank Front / Mid / Back: CharactersPanel.tsx; Come to
 *   me walks to the room of the character on screen and re-plans as it moves: pages/CharacterView.tsx (Come to Me effect); Join
 *   group sends the invite, then the join, then the rank, and gives up after `JOIN_TIMEOUT_MS`: TerminalPage.tsx `startJoin`;
 *   companions.ts `rankCommand`, `joinState`; every join (panel, typed, death Rejoin, offline) re-sends the rank: TerminalPage
 *   join watch + companions.ts `joinedBetween`, HeadlessClient `decide` (party-join-sends-battle-row). A character entered from the panel while another plays starts with Auto-combat on:
 *   CharacterView.tsx `altArmedRef`.
 * - Wait / resume: automation/partyProtocol.ts (`WaitSignal` tells the leader on the party channel, partySignal.ts, ADR-0032;
 *   `partyHold` holds the leader's next move; "Fighting is never held"; a wait lapses after the minutes setting). Labels and defaults (50, 0, on, on, 5 minutes, up
 *   to 60): components/SettingsCards.tsx "partyWait" (one Waiting group for leader and follower, U47 S2), automation/profile.ts `DEFAULT_PROFILE`. The leader reads
 *   the percentages the game's PARTY list shows (profile.ts comment, partyProtocol.ts header).
 * - Training: automation/partyTrain.ts (`TrainRequest` and `TrainHost`: the member asks with a train signal carrying its level, the
 *   leader walks to a trainer for that member's class and level on a loop, sends a train signal, the member types train until it
 *   cannot level, then sends trained, all on the party channel; `REASK_MS` 5 minutes, `WAIT_MS` 90 seconds); nav/travel.ts (`target.kind === "loop"`); the "train after" count is
 *   `trainAfterLevels` (profile.ts), bounded by the server's level bank (serverOptions.ts `levelBank`, read from `ctx.server`);
 *   labels "Trainer Trips", "Levels to Train Before a Trip" (shown under Training and under Trainer Trips): SettingsCards.tsx.
 * - Bank requests (SYS-platform-beta/party-member-bank-request, owner s643): automation/partyBank.ts (`BankRequest`: a following
 *   member whose pickup left something wanted on the floor for its carry limit, `LootPlan.overLimit`, with coins past its own keep,
 *   asks with a bank signal and a terminal line; `BANK_ASK_QUIET_MS` 15 minutes with no answer, `REFUSED_MS` an hour after a
 *   refusal without a wait, the cap refusal's own wait; `BankHost`: the leader counts honoured requests in a rolling hour,
 *   `BANK_HOUR_MS`); nav/travel.ts `bankAskStep` (a loop with banks takes the trip `headToBank` makes; the members deposit there,
 *   `needs.deposit`, even when the leader has nothing to bank); runner.ts (a path refuses: no bank), autocombat.ts (no run: not
 *   on a loop; autopilot: HeadlessClient.ts `askBank`, nav/travel.ts `bankFull`; the hour and the wait are saved per character in
 *   localStorage, `lazarusmud.partyBank.host|member.<name>`, party-bank-request-gaps); label "Bank Requests per Hour", 0 to 6, default 1: SettingsCards.tsx "partyShare" (the Coins group), profile.ts `partyBankAsks`.
 * - Coin split: automation/coinSplit.ts (at each lap end the leader shares that lap's coins and asks members to share theirs; a
 *   member answers its leader; only coins picked up, each currency; solo pickups never shared later); label "Share Coin Pickups"
 *   and the Party group title "Coins": SettingsCards.tsx, settingsModel.ts `GROUP_TITLE`.
 * - Toll coins: automation/partyFunds.ts (`FundHost` / `FundRequest`: needs, ready and short on the party channel, before the
 *   walk (a loop or a destination), at each lap end, at each bank trip, and as a bank/trainer/shop trip sets out across a toll
 *   (owner s528; a short member is given its gap there); the member reads its balance with bankbook, then withdraws up to it (the game's withdraw takes nothing when the book is
 *   short; party-toll-funds-partial-bank, `BANKBOOK_WAIT_MS`); the leader gives the gap with give, then asks again once
 *   the gives finished (the game caps a coin give at what the receiver carries and a receiver can refuse gifts; still short ->
 *   "Stopped: your toll coins didn't reach the party."; party-toll-funds-give-clamp);
 *   `FUND_WAIT_MS` 60 seconds, then not waited for again until it answers: `FundHost.quiet`, party-funds-silent-member-wait; the stop text for a party short of toll coins); nav/travel.ts `fundStep`,
 *   `partyTolls`, `tripFunds`; no setting (always on in a party on a toll route). In the game each follower pays its own
 *   toll and one that can't stops following (commands/move.ts follow mode 3).
 * - Keys and tickets for the party (SYS-platform-beta/party-key-items): the same `needs` names the key items and tickets the way
 *   and a lap take (`items`, the ones the leader goes through: nav/route.ts `stepKeyItems`; a one-use item such as the room
 *   ticket once a pass, from `items.json` uses, party-key-items-counts) and `shop` when the leader stands in a shop selling one.
 *   The copper is the tolls alone: each member prices the items it lacks from its own map, so one that holds its key is never
 *   billed for it (the leader caps a member's short at the tolls plus the items at their dearest). A member in that shop types
 *   `buy <item>` for each it lacks, then a silent pack read, then answers; elsewhere `short` with `items`. It buys only key items its own map
 *   says this room's shop sells (`FundView.sellsHere`, CharacterView `sellsAt`), only with what its purse holds past the tolls,
 *   and within `REBUY_MS` no more of one than a single bill names, nor past one lasting key or `MAX_ONE_USE_BUYS` (2) of a
 *   one-use item (security reviews s528, s532: the leader is another player). A
 *   trip back to town names the key items on its way too (party-key-items-trips, travel.ts `tripRound`): a member that lacks
 *   one and can't buy it in the room makes the trip walk round that door; with no way round, walk to the nearest shop selling
 *   it not yet asked in and ask there (`shopFirst`, party-key-items-trip-shop-detour), or stop with a stop line naming the member and the item, with no way round The leader walks to the nearest shop selling them not yet asked in
 *   (travel.ts `fundStep` "shop", `shopsTried`), asks again there, and after buying its own key asks the party in the shop
 *   (`itemsDue`). A member short of coins for its key there is given the gap and asked once more. Stop texts: "Stopped: <name>
 *   has no <item> and couldn't buy one." and "Stopped: <name> has no <item>. No shop you can reach sells one." In the game
 *   each follower goes through a key exit with its own key, and a ticket is used up (commands/move.ts checkExitType).
 *   Key doors, a member left behind (nav-key-door-party): automation/keyDoorFollow.ts (walk an opened door, else `use`, `open`,
 *   move; one try), sent by the member's auto-combat, on autopilot by HeadlessClient `tick` (nav-key-door-headless-member); the leader: travel.ts `keyDoorWait`, `KEY_DOOR_WAIT_MS` 30 s, a stop line naming who didn't come through the key door
 * - Exits you type (party-typed-exits, ADR-0032 amendment "the `exit` kind"): automation/partyExit.ts. Leader (travel.ts `gathered`,
 *   `regroupHold`): `ask` before a `command` exit, `EXIT_GATHER_MS` 60 s, then `EXIT_WAIT_MS` 120 s on the far side, inviting each
 *   arrival; a `text` exit holds as a key door does and asks whoever was left. Member: `ExitFollow`, from the tab (`useExitFollow`) and
 *   `HeadlessClient`; it types only with auto-combat on and automation allowed, else the terminal line names what to type.
 * - Doors for the party (party-door-assist, owner s694, ADR-0032 amendment; manual row party-door-assist-manual): the leader whose own
 *   pick or bash failed asks the members here (travel.ts `workDoor`, automation/partyDoor.ts `PartyDoorLead`); each member with
 *   auto-combat on picks first if it can, then bashes, the solo `DOOR_TRIES` (`MemberDoor`, from its auto-combat; no bash at HP <= 3),
 *   only in the leader's room and out of a fight. A picked lock stops all bashing and that member opens it. The leader holds past its own
 *   tries (`partyDoorHold`, note "waiting while the party works the door") until no member is still trying (`done`, or 15 s
 *   `PARTY_HELP_WAIT_MS` with no word) or the party reaches `PARTY_DOOR_TOTAL` 60, then gives the door up as solo (`doorGivenUp`).
 * - Traps for the party (party-trap-assist, owner s736, ADR-0032 amendment "the `trap` kind"): the leader with no Traps, at a trap
 *   exit with members in the room, sends `trap ask` and holds (travel.ts `partyTrapHold`, automation/partyTrap.ts `PartyTrapLead`);
 *   a member with Traps searches 3 / disarms 5 (`MemberTrap`, from its auto-combat), else answers `failed`. `disarmed` = walk; all
 *   `failed` or 60 s of hold (`PARTY_TRAP_WAIT_MS`) = `stop`, walk. A sprung trap hits each mover, followers too.
 * - Hidden exits for the party (party-search-assist, owner s796, ADR-0032 amendment "the `search` kind"): the leader's runner, as it
 *   starts searching a hidden exit its map knows with members in the room, sends `search ask` and keeps searching itself (travel.ts
 *   `askPartySearch`, automation/partySearch.ts `PartySearchLead`); each member searches the same direction with the leader's spacing
 *   (`MemberSearch`, nav/searchBackoff.ts). A find opens it for the room (search.ts revealHiddenExit): the member's `found` sends the
 *   leader's move at once; any `found`, the exit shown, or the leader's `stop` (it went on) ends every member's search.
 * - Healing and curing members: automation/partySupport.ts (only members in the room, in a fight too for a cure while `fightCure` is on, instant spells, party heal
 *   when two or more are hurt else the biggest single heal, gives up on a member after `MAX_CASTS`); labels "Heal a member here below
 *   HP %" (default 50) and "Cure a Poisoned Member Here" (U47 picks 3 F + 2 D, owner s739: now "Heal Party Members" (`partyHeal`) and "Cure Party Members" (`partyCure`) in SettingsCards.tsx "heals"; the % fields are gone), each shown only when the spellbook has a
 *   spell for it; a member knocked off the party list is healed by name (heal-knocked-out-member: `downHere`, `mayHealDown`); the group shows in any party (settingsModel.ts `hiddenWhy`). Buffs on members: Auto-combat section.
 * - Aiding a downed member (party-auto-aid-downed): automation/partySupport.ts `PartyAid` (H% at 0 or below, in the room, once
 *   per time down, the listed and dropped paths sharing one drop count (party-aid-invite-echo-double-aid), not once H% rises; called after the fight heal in autocombat.ts, runner.ts, nav/travel.ts); label "Aid a
 *   member here who is down, in a fight too" (`partyAid`, default on); the down member's auto-combat waits ("down: waiting for
 *   aid") when following (autocombat.ts `decide`). The hold: partyProtocol.ts `partyHold` ("waiting for <name>: down"),
 *   `DownWatch`, `hasHealer` (own heal + mark, or a member's `buffs` report `heals`, buffReport.ts / CharacterView.tsx).
 * - A member who drops leaves the game's party (party-auto-aid-downed-leaves-party, party-auto-aid-live-setup s539):
 *   automation/droppedMembers.ts `DroppedMembers` (the drop line in the room; a dark room goes by the line alone), `Rejoin` (the
 *   member joins the leader's invite once above 0 HP, within ten minutes of getting up; down, it waits with no time limit:
 *   party-auto-aid-live-member-autocombat-off s541; it tells the leader it dropped from that it is still down, `Rejoin.downPing`,
 *   and in the dark the leader keeps the mark while those come, `DroppedMembers` lapse: party-auto-aid-dark-mark-lapse s542; back up, it says so once, `Rejoin.upPing`, and the leader
 *   invites again: party-auto-aid-reinvite-after-long-down s543), one memory per session (`StreamCore.partyDrops`,
 *   party-drops-session-memory), so a run started after the drop still aids, holds and invites.
 * - Too heavy at the leader's move (party-rejoin-after-drop, owner s629): droppedMembers.ts `HeavyRejoin` (the `heavy` route,
 *   ADR-0032 amendment; copper shed 100 at a time, copper only; the notice goes to the terminal via runnerEcho `echoRunnerNote`).
 *   The leader: `HeavyMembers` (hold "waiting for <name>: too heavy", lapse 10 min; walk back: runner.ts `walkBack` up to 3 path
 *   steps, travel.ts `headBack` leg `rejoin`; `invite`, then "waiting for <name> to join" up to 60 s).
 * - Held at the leader's move (automation-cure-blind-held, owner s648): the same route, state `held` (the cannot-move line), then `ready` on the hold's wear-off line (stream/matchers.ts `HOLD_END_LINES`) or after `HELD_READY_MS` (3 min)
 *   nothing shed, no notice. The leader holds "waiting for <name>: held". Blind: automation/blind.ts `BlindWatch`; a member's
 *   `WaitSignal` sends `wait` while blind and `resume` once it sees (line 1 or a room shown with its name).
 * - A leader knocked down, a member left down behind, a member who can't move (run-cannot-move-hold): droppedMembers.ts `LeaderDown`,
 *   `Rejoin` (`leaders`), `HeavyMembers.findDown`; `WaitSignal` from auto-combat, or usePartyReports.ts with auto-combat off.
 * - The leader knocked down (party-leader-down-member-behind, owner s842; leader-down-other-room-not-told, owner s854, ADR-0032
 *   amendments): the leader's run says `leader down` / `leader up` (`LeaderDown.tell`, only on a loop, path or trip); the server
 *   sends it only to who followed at the drop in the leader's room (engine commands/party.ts `dropParty`, net/partySignal.ts
 *   `droppedFollowers`). That member: `Rejoin.hearLeader` (`hold`, the invite taken for `REJOIN_MS`, 10 min). A member elsewhere
 *   hears nothing, stays put and is fetched as after any lost follow: `LeaderDown.takeBehind` -> `HeavyMembers.leftBehind` /
 *   `findBehind`, then `invite` (headless/scenario/leaderDown.scenario.test.ts, the decision table).
 * - The inactivity warning (long-wait-hung-up-inactive): `PartyDrops.downWait`, automation/inactiveAlert.ts, components/StillThereCard.tsx.
 * - Left behind for any other reason, and a held member near by (follower-left-behind-other-causes, ADR-0032 amendments owner s847, s849):
 *   `HeavyMembers` state `lost`, `question`, `answer`; nav/travel/partyWaits.ts `headBack` (near and safe, else the question);
 *   components/LostAskCard.tsx.
 * - Party cures for held and blind (automation-cures-beyond-poison-review, ADR-0032 amendment owner s686): automation/partyCure.ts.
 *   `curesParty` (`buffs.frees`/`clearsSight`: the setting on and an instant spell that reaches a member), `AilReporter` (`ail`),
 *   `CurePicker` (self, then leader, then the first able member here by the party list; `cure` asks, re-ask `ASK_AGAIN_MS` 30 s;
 *   the leader's own setting gates the pick), `freesDropped` + `HeavyMembers.back(cureHeld)` (walk back only when someone can
 *   free), PartySupport casts (spells only, no items on members; in a fight with `fightCure`, after heals and poison cures).
 * - The Party section's groups are hidden when they do not apply (not in a party, leading or following, no spell): settingsModel.ts
 *   `hiddenWhy`, `hiddenLine` ("Hidden for <name>: ... Values kept.").
 */
export const PARTY: ManualSection = {
  id: "party",
  title: "Party and Companions",
  summary: "Playing several characters at once, and how the client helps a party work together.",
  blocks: (ctx) => [
    { kind: "p", text: "The game's own Help covers parties. This part covers what the client adds." },
    ...(ctx.lazarus ? PARTY_LAZARUS : []),
    { kind: "h", text: "Playing Several Characters" },
    { kind: "p", text: "You can have several of your characters in the Realm at once, in one window. One is on screen. The others stay hidden, and their auto-combat, loops, and trips go on." },
    { kind: "p", text: "The Characters button opens the list. With more than one in, it shows how many: Characters (2). The line that starts Up to says the most you may have in." },
    { kind: "p", text: "Each row has Enter, Switch to, or Leave the Realm. A row for a character that is in shows its HP, mana or kai, room and activity. A character you enter while another is playing starts with auto-combat on, as Auto-Combat explains." },
    { kind: "h", text: "Quick Switch" },
    ctx.lazarus
      ? { kind: "p", text: "With two or more characters in, a tab for each sits over the game text. Press a tab to switch to that character, or press Characters in the running head and choose Switch to. On a phone, the menu shows a chip for each character instead. Press a chip to switch to it." }
      : { kind: "p", text: "With two or more characters in, the head of the Character panel shows a tab for each. Press a tab to switch to that character. On a phone, the menu shows a chip for each instead." },
    { kind: "devices", phone: ctx.lazarus ? "Use the chips or the Characters list. A phone has no Alt key." : "Use the chips or the Characters panel. A phone has no Alt key.", desktop: ctx.lazarus ? "Alt+1 to Alt+9 go to the Nth character. Alt+` goes to the next one. A key you bound in Keyboard Shortcuts wins." : "Alt+1 to Alt+9 go to the Nth tab. Alt+` goes to the next one. A key you bound in Keyboard Shortcuts wins." },
    { kind: "see", id: "controls", text: "Controls" },
    { kind: "h", text: "Alerts from Characters You Are Not Watching" },
    { kind: "p", text: "A strip appears over the game when a hidden character needs you. It has Switch to and a Close button. The reasons are:" },
    { kind: "list", items: [
      "It has died.",
      "It is low on HP, under a third of its full HP.",
      "A loop or trip stopped on its own.",
      "It has stopped following the character it was with.",
      "Come to Me cannot reach you.",
      "A quit was interrupted or refused.",
      "It is waiting for a member who is down, and the game will soon log it out for not sending commands.",
    ] },
    { kind: "p", text: "Each alert comes once, and at most 5 show at a time." },
    { kind: "h", text: "Followers" },
    { kind: "p", text: "For each character that is not on screen, the Characters panel has orders:" },
    { kind: "list", items: [
      "Come to Me: the character walks to your room, and again whenever you move. Press Stop Coming to Me to end it. It also ends once the character is in your group.",
      "Join (your character's name)'s Group, while the character is in your room: the client sends the invite and the character joins. If it has not joined in 15 seconds, the panel says so.",
      "Rank: Front, Mid, or Back. The client sends it each time the character joins a group, however it joined. The game puts a character back to Mid when its group breaks.",
    ] },
    { kind: "p", text: "Once a character joins, it follows you." },
    { kind: "h", text: "Waiting for Each Other" },
    { kind: "p", text: "A party is only as fast as its slowest member. The members' clients message each other in the background. Those messages do not show in the terminal. A member without the web client can't ask the leader to wait, but the leader still holds for its HP, mana, and rest, as below." },
    { kind: "p", text: "A member that follows asks its leader to wait when it starts to rest, meditate, or heal, and says when it is done. The leader's loops and trips hold their next step. A fight is never held." },
    { kind: "p", text: "While the party waits, everyone rests. A member who can meditate does that for mana." },
    { kind: "p", text: "The leader also holds for the marks under Settings, Automation, Party, Waiting:" },
    { kind: "list", items: [
      "Wait for Members Below HP %: starts at 50. 0 means never.",
      "Wait for Members Below Mana %: starts at 0, which means never.",
      "Wait for Members Resting: on unless you turn it off. A rest begun while the party waits for someone else doesn't count. Nor does one the member's client says is done.",
      "Waits Last (Minutes): starts at 5, up to 60. It counts when you lead or follow.",
      "Ask to Wait While Recovering: on by default. It makes your character tell its leader to wait, and lets the leader's wait calls reach it.",
    ] },
    { kind: "p", text: "Waiting, Coins, and Trainer Trips show under Party only while you are in a party. Invites always shows." },
    { kind: "p", text: "A member who is down (HP zero or below) holds the leader, unless the HP mark is 0. If nobody in the party heals, the leader holds for that member only while they are down." },
    { kind: "h", text: "Training" },
    { kind: "p", text: "A member with the experience for its next level asks the leader for a trip to a trainer. It asks only with both Train When You Can Level, under Levelling Up, and Trainer Trips switched on. The leader takes the trip only on a loop that has trainers." },
    { kind: "p", text: "The leader walks to a trainer for that member's class and level. The member trains until it cannot level again, and tells the leader it has trained. The leader waits up to 90 seconds, then goes on." },
    { kind: "p", text: "If the member still has a level to train, it asks again at once, and the leader takes it to the next trainer. If no one answers, it asks again after 5 minutes." },
    { kind: "p", text: "Trainer Trips, under Settings, Automation, Party, turns this on or off. Levels to Train Before a Trip sets when a member asks. It shows under Trainer Trips and under Levelling Up. 1 means right away." },
    ctx.server === null
      ? { kind: "p", text: "The most you can set is the number of levels this server lets wait untrained. The setting shows it." }
      : { kind: "p", text: `On this server up to ${ctx.server.levelBank ?? 3} levels can wait untrained, so that is the most you can set.` },
    { kind: "h", text: "Bank Requests" },
    { kind: "p", text: "A member that follows stops picking up once it reaches its Pick Up While Carrying ≤ % limit. If coins or items stay on the floor and the member carries coins, its client asks the leader for a bank trip." },
    { kind: "p", text: "A leader on a loop with a bank takes the party there. Each member deposits its coins, as on the leader's own bank trips. Banking moves only coins, so a member carrying only items doesn't ask." },
    { kind: "p", text: "Bank Requests per Hour, under Settings, Automation, Party, Coins, sets how many requests the leader takes in an hour. It starts at 1, up to 6. 0 means members can't ask." },
    { kind: "p", text: "When the leader can't take a request, the member's terminal shows one line saying why. At the hourly limit, the line says when the client asks again. After any other refusal, the client waits an hour. If the leader never answers, the client asks again after 15 minutes. A member on autopilot asks the same way. The hour's count and a refusal's wait are kept when you reconnect or reload the page." },
    { kind: "h", text: "Splitting Coins" },
    { kind: "p", text: "Share Coin Pickups, under Settings, Automation, Party, Coins, is on by default. At the end of each lap, the leader shares the coins it picked up that lap and asks each member to share theirs. Coins a character already carried stay its own." },
    { kind: "h", text: "Tolls for the Party" },
    { kind: "p", text: "In the game, every member pays each toll for themselves. A member who can't pay is left behind and stops following. So the leader asks each member about the tolls before the walk, each lap, each bank trip, and each trip back to town." },
    { kind: "p", text: "A member short of coins says how much. The leader then walks to the bank, and the party goes with it." },
    { kind: "p", text: "At the bank, each short member takes what it needs from its own account, or all there is. If that can't cover it, the leader gives the member the coins. On a trip back to town, the leader gives them before setting out." },
    { kind: "p", text: "When the leader banks its coins on a trip, each member banks its coins there too. A member keeps what the tolls ahead cost, or its own …and Keep This Much Gold if that is more. That setting shows once Bank Coins at Carrying ≥ % is above 0. It takes any it lacks from its own account. The leader waits until every member has banked." },
    { kind: "p", text: "A member can turn gifts off. If the coins did not arrive, or the leader can't spare them, the run stops and the bar says who is short. The leader waits up to 60 seconds for each member to answer." },
    { kind: "h", text: "Keys and Tickets for the Party" },
    { kind: "p", text: "Some ways need a key item, such as a room ticket. In the game, every member must carry their own, and a ticket is used up each time. A member buys its own when the leader stands in a shop, but only if it fits under that member's Pick Up While Carrying limit. One that would go over reports that it lacks the item. A member never takes so many toll coins from the bank that they can't move." },
    { kind: "p", text: "So when the leader asks about tolls, it also names the key items the way needs. A member without one says which it lacks. The leader then walks to the nearest shop that sells it, and the party goes with it." },
    { kind: "p", text: "In the shop, each member buys what it lacks and keeps the coins for the tolls. In two minutes it buys at most one of a key, and two of a ticket. A member short of coins is given them. If a member still has no key, or no reachable shop sells it, the run stops." },
    { kind: "p", text: "A trip to a bank, trainer or shop asks the same before it sets out. If a member has no key for a door on the way, the trip walks around that door. With no way around, the party first goes to the nearest shop that sells the key, buys it there, then sets out again. If none does, the run stops." },
    { kind: "p", text: "Sometimes the game leaves a member behind at a key door, still following. Its client then takes the door on its own, with auto-combat on or on autopilot. If the leader left it open, the member walks through. If not, it uses its own key, opens the door and walks. The leader waits on the far side up to 30 seconds for every member. If one does not come through, the run stops and the bar says who." },
    { kind: "h", text: "Exits You Type, for the Party" },
    { kind: "p", text: "Some exits need a typed phrase, such as go hole. In the game, many of these move only the one who types it, and the party breaks up. So before one of those, the leader first waits until every member is in the room and ready. If one can't go, or isn't ready within a minute, the run stops before the exit and the bar says who. That member's own terminal says why." },
    { kind: "p", text: "The leader goes first. Each member with auto-combat on, or on autopilot, then types the exit itself. Where the party broke up, the leader invites each one on the far side, and each joins again. With auto-combat off, your terminal shows what to type. The leader waits up to two minutes. If someone is still missing, the run stops and the bar says who." },
    { kind: "h", text: "Doors for the Party" },
    { kind: "p", text: "If the leader's own pick or bash fails at a locked door, it asks the party for help. Each member in the room with auto-combat on tries the same door. A member who can pick locks does that first, then bashes. It skips picking or bashing if its character has no chance at it. It stops bashing when one more bash could knock it out." },
    { kind: "p", text: "Once a member picks the lock, nobody bashes. That member opens the door, and the party walks through. While members still try, the leader waits and says so in its status line. The leader gives up on the door, as it would on its own. It does so once every member runs out of tries or the party has tried 60 times." },
    { kind: "h", text: "Traps for the Party" },
    { kind: "p", text: "A trapped exit hurts every member who walks through it, followers too. If the leader's stat screen shows no Traps, the leader stops at the trap and asks the party for help. Each member with Traps and auto-combat on searches the exit up to 3 times. It then gets up to 5 disarm attempts, as Travel does on its own. Members without Traps tell the leader they can't help." },
    { kind: "p", text: "Once a member disarms the trap, the party walks through. If nobody can disarm it, or a minute passes with no word from the members, the leader goes through anyway. It says so in its status line. A member who gets hurt rests first, and the leader waits for it as usual." },
    { kind: "h", text: "Hidden Exits for the Party" },
    { kind: "p", text: "When Travel searches for a hidden exit it knows about, the leader asks the party to search too. Each member in the room with auto-combat on searches the same exit, one search at a time, and waits between tries as the leader does. A fight comes first." },
    { kind: "p", text: "Once anyone finds the exit, it is open to the whole party, and Travel walks through at once. Members stop searching when it is found or the leader moves on." },
    { kind: "h", text: "Healing, Curing, and Aiding Members" },
    { kind: "p", text: "Every member can look after the party. Under Health & Recovery, Healing holds it all:" },
    { kind: "list", items: [
      "Heal Party Members: on unless you turn it off. Shown under Heal With Spells (in fights and between them) when you know a heal for others. Members are healed by My Heals, each by their own HP. A heal on the list that reaches only you is skipped for them. Off, or with Heal With Spells off, no member is healed.",
      "Cure Party Members: on unless you turn it off. Shown when you know a cure for others. It cures a member's poison, and frees a held member or cures a blind one with Cure Held and Blind on. Off, or with Heal With Spells off, no member is cured. Your own poison is cured by a spell with Heal With Spells on, or by a Cure Item.",
      "Cure in Fights Too: on unless you turn it off. Every cure, yours and members', waits for the fight to end without it.",
      "Aid a Member Here Who Is Down, in a Fight Too, under Healing in Members Down: on unless you turn it off. A member counts as back up at the leader's Wait for Members Below HP %.",
    ] },
    { kind: "p", text: "A member who is down loses health each tick until they die. Aiding them (`aid Zed`) stops that, and they slowly heal. Aiding ends your own hiding and sneaking. Each member's client aids a downed member in the same room once, unless their health is already rising. With Heal Party Members on, a healer's client also heals them, after any standing member who needs healing. Only a heal cast on one member reaches them." },
    { kind: "p", text: "The game logs out a character who sends no commands for a while. If the party is waiting on a knocked-down member that nobody in it can heal, each waiting player gets a warning first, and so does the member. Press Continue Waiting or send any command to stay." },
    { kind: "p", text: "When a member drops, the game takes them out of the party. The leader holds for them and invites them back. They rejoin only on that invite, within 10 minutes of being back above zero HP. The leader stops waiting once they are back in the party above zero HP, or gone from the room or the game. In a room too dark to see who is there, it also stops about 3 minutes after it last hears from them, once those 10 minutes have passed." },
    { kind: "p", text: "A member who is too heavy to move falls out of the party when the leader moves. Their client tells the leader, then drops copper 100 at a time until they can move. It drops nothing else. Once they can move, they rejoin on that leader's invite. If the copper runs out first, the terminal says so and the rest is up to them." },
    { kind: "p", text: "The leader's loop or trip waits while that member is too heavy, and its status says so. Once the member can move, the leader goes back to the room they fell behind in and invites them. It waits up to a minute for them to join. With no word from the member for ten minutes, it stops waiting and goes on. If it can't find the way back, the run stops and says why." },
    { kind: "p", text: "A leader who is knocked down loses the party too. Once the leader is up, their loop or trip invites the members still in the room and waits for them to join. Then it goes back for members who were in another room and invites them too. If it doesn't find a member, it goes on without them. If a member goes down while the leader is moving on, the leader goes back for them." },
    { kind: "p", text: "A member in another room doesn't see the leader go down, and nothing tells them. To them it is like falling behind for any other reason: they stay put, and the leader comes back for them as described below." },
    { kind: "p", text: "A member in the leader's room sees the leader go down. They wait there for up to 10 minutes and rejoin on the leader's invite. Following someone else ends the wait." },
    { kind: "p", text: "A member who can't move asks the leader to wait, and says when they can move again." },
    { kind: "p", text: "A member who is held can't move, so they fall out of the party when the leader moves too. Their client tells the leader. If the way back is short and safe, the leader's loop or trip goes back and waits beside them. Otherwise it waits where it is. When the hold wears off, the leader invites them. If no message says it wore off, their client tells the leader they can move after 3 minutes." },
    { kind: "p", text: "A member can also fall behind for another reason, such as being moved to another room. Their client tells the leader. If the way back is short and safe, the leader's loop or trip goes back and invites them." },
    { kind: "p", text: "If the way back is long, goes through a deadly room, or isn't known, the run waits and asks you. Go Back fetches the member. Go On Without carries on, and the leader still invites them if they catch up. Go Back is missing when there is no known way. If you don't answer, the run goes on after a while, and the question stays while the member is still waiting." },
    { kind: "p", text: "A member who is blind asks the leader to wait, and says when they can see again. The wait ends when they say so, or when the minutes their wait request lasts are up." },
    { kind: "p", text: "With Cure Held and Blind on, under Healing, members also cure each other. A member with Heal With Spells on who knows a spell that frees others, or cures their blindness, tells the party. When a member is held or blind, the leader chooses one member to cure them. The order is the member itself if it can, then the leader, then the first member in the same room who can. That member's client casts the spell. Members cure each other only with spells, never with items." },
    { kind: "p", text: "If the leader's move left a held member behind, the leader goes back for them first, but only when someone there can free them. The leader's own Cure Held and Blind decides for the party: with it off, or with nobody able to cure, the party waits as above. In a fight these cures need Cure in Fights Too, and come after heals and poison cures." },
    { kind: "p", text: "Members are healed and cured only in the same room. In a fight you cast one spell a round. It goes to your own heal first, then your own cure, then a member's heal, then a member's cure. Between fights a cure comes before a heal. With Cure in Fights Too off, cures wait for the fight to end. If two or more are hurt, it casts a party heal when it has one." },
    { kind: "see", id: "auto-combat", text: "Auto-Combat" },
    { kind: "h", text: "Accepting Invites" },
    { kind: "p", text: "Accept Invites From, under Party then Invites, lists the players you trust. Type a name and press Add Player. When one of them invites you, the client joins for you (`join Zed` for an invite from Zed). The terminal shows a line naming the player who invited you." },
    { kind: "p", text: "The client joins only when you are free. It leaves the invite alone if you are in a fight, on a trip, running a loop or path, or already in a party. It also leaves it alone once you have gone 10 minutes without a key press or tap. The line then says why. The invite stays open, so you can still join yourself (`join Zed`)." },
    { kind: "p", text: "Turn on Join Immediately beside a name to join that player at once. It works in a fight or while you are idle. A trip, loop or path stops first, so you stay with your new leader. The client still leaves the invite alone if you are already in a party, or at 0 HP or below. Turn it on only for someone you trust to lead you while you are away from the screen." },
    { kind: "p", text: "Autopilot, which plays for you while you are away, never accepts an invite." },
    { kind: "p", text: "Rank When You Join is Front, Middle or Back. The client sends it each time you join a party, whoever leads it. It is the same choice as Rank in the Characters list." },
    { kind: "h", text: "If a Setting Is Missing" },
    { kind: "p", text: "The Party settings show only what applies to the character. A line near the end says what is hidden. Hidden values are kept." },
  ],
};
