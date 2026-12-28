import { chooseHelp, setHelp } from "../interface/helpTarget.js";
import { gameNow } from "@lazarus/automation/model/gameClock";
import { VANILLA_SERVER_OPTIONS } from "@lazarus/automation/model/serverOptions";
import { hereList } from "@lazarus/automation/model/occupants";
import { VerbRingProvider } from "../interface/VerbRing.js";
import { hereTargets } from "../interface/printedNames.js";
import { useEffect, useMemo, useRef, useState, type JSX } from "react";
import { PACK_SCREEN } from "../interface/PackScreen.js";
import { Icon } from "../components/Icon.js";
import { BuffsButton } from "../components/AutoCombatChip.js";
import { CONNECTION_FAILED } from "../hooks/connectionText.js";
import { AvatarsSetterContext, AvatarsShownContext, ServerAvatarsContext } from "../avatar/shown.js";
import { SettingsDialog, SettingsPanel } from "../components/SettingsMenu.js";
import { GameScreen } from "../layout/GameScreen.js";
import { useViewport } from "../layout/useViewport.js";
import { GameHelpSheet, ManualSheet } from "../components/GameHelp.js";
import { Terminal } from "../Terminal.js";
import { SkinContext, applySkin, skinById } from "../skins/index.js";
import { RoomTracker } from "../stream/room-tracker.js";
import { buildRoomGraph } from "@lazarus/automation/model/stream/room-graph";
import { TravelContext } from "../nav/travelContext.js";
import { FIXTURE_STATES } from "./states.js";
import { characterGear } from "./characterGear.js";
import { DeathsSection } from "../components/DeathsSection.js";
import { CharactersPanel } from "../components/CharactersPanel.js";
import { LeaveAsk, LeaveProgress, RunLeaveAsk } from "../components/LeaveDialog.js";
import { FIXTURE_NAV, FIXTURE_DEATHS, FIXTURE_DEATHS_NOW, FIXTURE_PICKER_PANEL, FIXTURE_ACCOUNT, FIXTURE_DELETING, FIXTURE_REQUESTS, FIXTURE_CREATION, FIXTURE_KIND_NAMES, FIXTURE_FORM, FIXTURE_PICKER, FIXTURE_PICKER_FULL, FIXTURE_BANNER, fixturePixelBanner, FIXTURE_REALM_TEXT, FIXTURE_REALM_ROWS, FIXTURE_HELP_TEXT, FIXTURE_STAT_EDITOR, FIXTURE_TRAIN_EDITOR, FIXTURE_TRAIN_LOOK } from "./screens.js";
import { LobbyScreen } from "../pages/LobbyScreen.js";
import { fixtureBrand } from "../brand/banner.js";
import { ForgotPassword, LoginPage } from "../pages/LoginPage.js";
import { ContactSysop } from "../components/ContactSysop.js";
import { CharacterCreationWizard } from "../components/CharacterCreationWizard.js";
import { StatEditor } from "../components/StatEditor.js";
import { CharacterForm } from "../components/CharacterForm.js";
import { BugReportModal } from "../components/BugReportModal.js";
import { DeathSheet } from "../components/DeathSheet.js";
import { BOOK_COMMAND_HINT, PHONE_COMMAND_HINT } from "../layout/swipe.js";
import { FixtureChat, FixtureChatDock, FixtureChatLine, FixtureChatScope, useFixtureIgnore } from "../chat/fixtureChat.js";
import { FixtureTravel, installFixtureGameData, isFixtureTravelScreen } from "./FixtureTravel.js";
import { FixtureBarAlerts, FixtureBookBell, FixtureBarPlay, FixtureBarStatus, FixtureEventBadge, fixtureSlots, parseBar, seedNotices } from "./FixtureTopBar.js";
import { fixtureRealTopBar } from "./fixtureRealTopBar.js";
import type { Travel } from "../nav/useTravel.js";
import { echoRunnerNote } from "../stream/runnerEcho.js";
import { FixtureInterfaceProvider } from "../interface/InterfaceProvider.js";
import { LAZARUS_OFFERED } from "../interface/mode.js";
import { noteSent } from "../interface/ActionBars.js";
import type { KnownSpell } from "@lazarus/automation/model/stream/game-state";
import { type Bars } from "../interface/bars.js";
import { VellumBook } from "../interface/vellum/VellumBook.js";
import { DoorsStrip } from "../interface/DoorsStrip.js";
import { CharacterChips } from "../components/CharacterChips.js";
import { CommandInput } from "../components/CommandInput.js";
import { VellumPhone } from "../interface/vellum/VellumPhone.js";
import type { AvatarSpot } from "../interface/vellum/BookAvatar.js";
import { bookTextUpright, type PhoneLeafId } from "../interface/vellum/phoneBook.js";
import { VellumMargin } from "../interface/vellum/VellumMargin.js";
import { useVellumState } from "../interface/vellum/VellumProvider.js";
import { bookSkin } from "../skins/vellum/vellumSkin.js";
import { fixtureBookDialog } from "./FixtureBookDialogs.js";
import { MARGIN_WORLD } from "../interface/vellum/marginWorld.js";
import { setOriginals } from "@lazarus/automation/model/originals";
import { vellumTerminalSkin } from "../skins/vellum/vellumSkin.js";
import { pagesOf, type LeafId, type Pages } from "../interface/vellum/vellum.js";
import { ownerOf } from "../actions/layout.js";
import { fixtureWorld, fixtureTravel, FIXTURE_CHARS, packOfState, seedFixtureBars, parseLayout, FIXTURE_SCREEN, FIXTURE_PACK, FIXTURE_PACK_NUMBERS, FIXTURE_STAT_SHEET, FIXTURE_STAT_SCREEN, FIXTURE_SHOP_ROWS, FIXTURE_BANK_LINE, FIXTURE_BANK_SCREEN, FIXTURE_SPELL_BOOK, FIXTURE_SPELL_SCREEN, fixtureRealm } from "./fixtureData.js";
import { FixtureBar, fixtureRun, ringShapeParam, FixtureRingOpen, FixtureBookOn } from "./FixtureParts.js";

/**
 * The layout fixture (client-ui-spec §8.1): the real game screen rendered from a synthetic
 * state, with no socket. Query: `state=empty|worst|idle` (default worst), `layout=<json>`, `skin=<id>`,
 * `debug=1`, `cpanel=1` (the Characters panel), `leave=ask|signout|run|progress|signout-progress` (a leave dialog), `gamehelp=<topic>` or `manual=<section>` (the in-game Help or Manual sheet), `lzscreen=1|pack|stats|training (the Shop tab's Training page, with `leaf=shop`; `hall=class|level` a hall that does not train the character, `said=1` Trainer Said)|leaves` (with `interface=lazarus`: a 1.5 screen open; leaves = pack, sheet and shop list held for the Vellum Character/Shop leaves), `bars=1|beside|upright|open|kinds|empty|pages|sets|live|songs` (with `interface=lazarus`: sample Action Bars; live = the four live states of v15-bar-live-states; songs = two songs that share one status line, `older=1` without the server's names; beside = plus the bar beside the line; upright = plus an upright Bar 3; open = unlocked; kinds = plus one slot of each AB3 kind on Bar 2), `attack=1` (an attack line held: the Lazarus screen's attack cue), `banner=1` (a stand-in sysop banner), `banner=pixel` (a pixel-art one). `realm=empty|loading|error` (the character list's Realm lists in that state), `screen=login|login-recover|login-recover-code|lobby|picker|picker-full|picker-realm|picker-gangs|picker-who|picker-help|picker-error|picker-account|picker-reset|picker-deleting|picker-contact|picker-recovery|connecting|wizard|stats|form|bug|contact-sysop|death|travel|automation|loop-confirm` shows one of the other screens instead
 * (§5.5.6; `form`, `bug`, `contact-sysop`, `death` and `deaths-characters` overlay the game screen, as do `travel`,
 * `automation` and `loop-confirm`: the Travel overlay, Settings → Automation and a loop's run confirmation, on an invented map). `data-ready` is set on <html> once the skin's fonts
 * have loaded.
 */
export function FixturePage() {
  const params = new URLSearchParams(window.location.search);
  const offered = LAZARUS_OFFERED || params.get("lazarus") === "1";
  return (
    <FixtureInterfaceProvider prefsAccount={params.get("vacct")} offered={offered} initial={params.get("interface") === "lazarus" ? "lazarus" : "original"} actionMode={params.get("actionmode") === "1"} vellum={params.get("vellum") === "1" ? { ...(params.has("pages") || params.has("dark") ? { pages: fixturePages(params) } : {}), margin: params.get("margin") === "off" ? "off" : params.get("figures") === "1" ? "damage" : "marks", placeShows: params.get("place") === "map" ? "map" : "picture" } : undefined} screen={params.get("lzscreen") === "1" ? FIXTURE_SCREEN : params.get("lzscreen") === "pack" ? PACK_SCREEN : params.get("lzscreen") === "bank" ? FIXTURE_BANK_SCREEN : params.get("lzscreen") === "stats" ? FIXTURE_STAT_SCREEN : params.get("lzscreen") === "spells" ? FIXTURE_SPELL_SCREEN : null}>
      <FixtureBody />
    </FixtureInterfaceProvider>
  );
}

/** The book's Pages from the address: `pages=slate` or `pages=dark`; `dark=1` is Dark (what a saved Dark Mode opens as). */
const fixturePages = (params: URLSearchParams): Pages => pagesOf({ pages: params.get("pages"), dark: params.get("dark") === "1" });

const keepSent = (line: string) => { const w = window as unknown as { __fixtureSent?: string[] }; (w.__fixtureSent ??= []).push(line); };

function FixtureBody() {
  // The book's preferences live (`dark=1` or `pages=slate`, `figures=1`, `margin=off` start them); `window.__fixtureVellum({ margin: "damage" })` flips one
  // the way its Settings row does, for the refit checks (vellum-shell margin marks on darkened pages).
  const vellum = useVellumState();
  (window as unknown as { __fixtureVellum?: typeof vellum.set }).__fixtureVellum = vellum.set;
  const params = new URLSearchParams(window.location.search);
  // `attack=1` (v15-attack-cue look): an attack line held, as the server's tag sets it (the U4 capture's monster-first line).
  const [state] = useState(() => {
    const base = (FIXTURE_STATES[params.get("state") ?? "worst"] ?? FIXTURE_STATES.worst)();
    // `vmap=1` (vellum-map-leaf): standing in the invented map's second Dusty Passage, its walked rooms known. Applied first, so
    // the room-bound seeds below (shop list, appraisals, Shopkeeper Said) carry the room the player stands in, as streamCore stamps
    // a printed list with the current room (SYS-platform-beta/fixture-book-shop-opening).
    const world = fixtureWorld(params.get("vmap"));
    const s = world ? { ...base, currentRoomId: world.here, visitedRooms: new Set(world.visited) } : base;
    const packed = params.get("lzscreen") === "pack" ? { ...s, pack: FIXTURE_PACK, packNumbers: FIXTURE_PACK_NUMBERS } : params.get("lzscreen") === "stats" ? { ...s, statSheet: FIXTURE_STAT_SHEET } : params.get("lzscreen") === "spells" ? { ...s, spellBook: params.get("spellbook") === "empty" ? { ...FIXTURE_SPELL_BOOK, rows: [] } : FIXTURE_SPELL_BOOK } : params.get("lzscreen") === "leaves" ? { ...s, pack: FIXTURE_PACK, packNumbers: FIXTURE_PACK_NUMBERS, statSheet: FIXTURE_STAT_SHEET, shopList: { bank: false, rows: FIXTURE_SHOP_ROWS, roomId: s.currentRoomId }, shopSaid: params.get("said") === "1" ? { roomId: s.currentRoomId, line: `You buy ${FIXTURE_SHOP_ROWS[0].name} for 3 silver shillings.` } : null } : params.get("lzscreen") === "training" ? { ...s, currentRoomId: FIXTURE_NAV.trainers![0].room, className: params.get("hall") === "class" ? s.className : FIXTURE_NAV.trainers![0].forClass ?? s.className, level: params.get("hall") === "level" ? 50 : s.level, pack: FIXTURE_PACK, statSheet: FIXTURE_STAT_SHEET, shopSaid: params.get("said") === "1" ? { roomId: FIXTURE_NAV.trainers![0].room, line: "You pay 2 gold marks.\nYou are now level 8." } : null }: params.get("lzscreen") === "shop" ? { ...s, pack: FIXTURE_PACK, shopList: { bank: false, rows: FIXTURE_SHOP_ROWS, roomId: s.currentRoomId }, appraisals: [{ roomId: s.currentRoomId, item: FIXTURE_PACK.items.find((i) => !i.slot)?.name ?? "", value: 3, currency: "silver shillings" }] } : s;
    const attacked = params.get("attack") === "1" ? { ...packed, attackLine: "The giant rat lunges at you!", attackRound: 1 } : packed;
    // The time-to-level card with levels banked and a five-level bank (vellum-gap-exp-time-to-level).
    const xpq = params.get("xp");
    const out = xpq === "banked" ? { ...attacked, xpTotal: 2600, xpBanked: 2, xpPercent: 173, xpNeeded: 0, serverOptions: { ...VANILLA_SERVER_OPTIONS, ...attacked.serverOptions, levelBank: 5 } } : xpq === "norate" ? { ...attacked, sessionEvents: [] } : attacked;
    // `door=<the exits line's words for one door>` (D1 doors row): that exit in place of plain west; the words come from the spec.
    // `vitals=hp,maxHp,ma,maxMa` (original-phone-hits-truncated): a high-level character's figures, to size the strip's cells.
    const vitals = params.get("vitals")?.split(",").map(Number);
    if (vitals?.length === 4 && vitals.every(Number.isFinite)) Object.assign(out, { hp: vitals[0], maxHp: vitals[1], ma: vitals[2], maxMa: vitals[3] });
    // `target=none|hunt|fight|unknown` (vellum-target-row-steady): what the Target row shows: nobody, a monster to attack, a fight, a
    // fight whose monster's health isn't known yet. `help=<name>` adds the Help Target.
    const target = params.get("target");
    if (target) {
      const fighting = target === "fight" || target === "unknown";
      Object.assign(out, {
        inCombat: fighting, combatTarget: fighting ? "training golem" : "",
        enemyCondition: target === "fight" ? "badly wounded" : null, enemyHealthPercent: target === "fight" ? 30 : null,
        occupants: { players: ["Brannoc", "Ysolde"], monsters: target === "none" ? [] : ["training golem"], hostile: target === "none" ? [] : [0] },
        monstersInRoom: target === "none" ? [] : ["training golem"],
      });
    }
    const door = params.get("door");
    if (door) Object.assign(out, { exits: [...out.exits.filter((e) => e !== "west"), door] });
    // `ring=player|monster|give|gang` (with `interface=lazarus`; v15-verb-ring look): the ring open on Here's first name; give = its
    // Give step on the invented pack; gang = the player has a gang (Invite to Gang shows).
    const ringAsk = params.get("ring");
    if (ringAsk === "give") Object.assign(out, { pack: FIXTURE_PACK, inventorySeen: 0 }); // the approved look: the invented pack
    if (ringAsk === "gang" || ringAsk === "give") Object.assign(out, { gang: "Lantern Keepers" });
    // `bars=1|beside|open` (with `interface=lazarus`): sample Action Bars (v15-bars-core), seeded into the fixture account's store.
    // `help=<name>` (v15-help-target): that party member is the Help Target; `helpaway=1`: they are not in Here (past the window).
    const helpName = params.get("help");
    if (helpName) {
      const mend = { short: "mend", name: "Mending Touch", mana: 8, heals: true, attack: null, heal: { min: 8, max: 20 }, selfCast: true, onUser: true };
      const away = params.get("helpaway") === "1";
      if (away) Object.assign(out, { occupants: { ...out.occupants!, players: out.occupants!.players.filter((p) => p.toLowerCase() !== helpName.toLowerCase()), looks: undefined } });
      Object.assign(out, { spells: [...(out.spells ?? []).filter((x) => x.short !== "mend"), mend] });
      if (params.get("helpset") !== "0") setHelp(ownerOf(out.characterName), chooseHelp(helpName, hereList(out).players, gameNow()));
    }
    Object.assign(out, characterGear(out, params.get("gear")));
    const bars = params.get("bars");
    if (bars === "live") {
      // v15-bar-live-states: invented spells and status lines (no game text). Ward is on you; Mend on Brannoc (the Help Target,
      // by his own share); Hymn on the party (you and Ysolde of three who share); Lance costs more mana than you have; the fifth
      // key (Ward again) was refused for the round, with an invented refusal line.
      const sp = (short: string, name: string, mana: number, extra: Partial<KnownSpell>): KnownSpell => ({ short, name, mana, heals: false, attack: null, heal: null, ...extra });
      const now = Date.now();
      Object.assign(out, {
        party: FIXTURE_STATES.grouped().party,
        spells: [
          sp("ward", "Warding Light", 4, { selfCast: true, upLine: "You are warded." }),
          sp("mend", "Mending Touch", 8, { heals: true, selfCast: true, onUser: true, upLine: "You feel mended." }),
          sp("hymn", "Hymn of Mettle", 10, { onParty: true, upLine: "You feel stout!" }),
          sp("lanc", "Light Lance", 99, { attack: "monster", onMonster: true }),
        ],
        upLines: ["You are warded.", "You feel stout!"],
        partyBuffs: { brannoc: { up: ["You feel mended."], at: now }, ysolde: { up: ["You feel stout!"], at: now }, wilhelmina: { up: [], at: now } },
        castRefusal: { line: "One spell a round: that one must wait.", after: "c ward" },
      });
      setHelp(ownerOf(out.characterName), chooseHelp("Brannoc", [...hereList(out).players, "Brannoc"], gameNow()));
      noteSent(ownerOf(out.characterName), "bar:1#4", "c ward");
    }
    if (bars === "songs") {
      // live-keys-shared-line-names: invented songs that share one line. The Word is on you and Brannoc, the Hymn on nobody, as the
      // server names them. `older=1`: servers that send the lines alone.
      const named = params.get("older") !== "1";
      const LINE = "You feel stout!";
      const song = (short: string, name: string): KnownSpell => ({ short, name, mana: 1, heals: false, attack: null, heal: null, onParty: true, upLine: LINE });
      Object.assign(out, {
        party: FIXTURE_STATES.grouped().party,
        spells: [song("hymn", "Hymn of Mettle"), song("brac", "Bracing Word")],
        upLines: [LINE],
        upSpells: named ? [{ line: LINE, short: "brac", name: "Bracing Word" }] : null,
        partyBuffs: { brannoc: { up: [LINE], at: Date.now(), ...(named ? { named: ["Bracing Word"] } : {}) }, ysolde: { up: [], at: Date.now() } },
      });
    }
    if (bars) seedFixtureBars("Fixture", out.characterName, bars, out.caps ?? []);
    // `pack=state` (parity-matrix-rig-followups A4): the pack as the game's `i` reply would fill it, from the state's own carried
    // items, coins and burden, so the Lazarus Character leaf shows what Original's panels read from the same state.
    if (params.get("pack") === "state" && !out.pack) Object.assign(out, { pack: packOfState(out) });
    if (params.get("kinds") === "1") out.serverOptions = { ...out.serverOptions, kindNames: FIXTURE_KIND_NAMES };
    return out;
  });
  const layout = parseLayout(params.get("layout"));
  const roomTracker = useRef<RoomTracker | null>(null);
  const world = fixtureWorld(params.get("vmap"));
  if (world && !roomTracker.current) {
    roomTracker.current = new RoomTracker(buildRoomGraph(world.layout));
    roomTracker.current.setCurrentRoom(world.here);
    // `vmark=shop|bank|trainer|temple|square`: the room you stand in carries that map mark (the keeper mark, place.ts `keeperMark`).
    const vmark = params.get("vmark");
    const here = roomTracker.current.roomGraph.rooms.get(world.here);
    if (vmark && here) here.mark = vmark as NonNullable<typeof here.mark>;
  }
  const skin = skinById(params.get("skin"));
  const viewport = useViewport();
  const fixtureIgnore = useFixtureIgnore();
  const { phone } = viewport;
  useEffect(() => {
    void applySkin(skin)
      .then(() => document.fonts.ready)
      .then(() => {
        document.documentElement.dataset.ready = "1";
      });
  }, [skin]);
  // `banner=1`: the stand-in 720 x 240 sysop banner (client-picker-desktop-layout fit check); the facts fetch keeps it.
  // `banner=pixel`: a 480 x 128 pixel-art stand-in, the size of a 60 x 8 .ANS upload (sysop-banner-ansi-scale).
  const withBanner = params.get("banner");
  useState(() => withBanner === "1" && fixtureBrand({ banner: { path: FIXTURE_BANNER, width: 720, height: 240, pixelArt: false }, poweredBy: true }));
  useState(() => withBanner === "pixel" && fixtureBrand({ banner: { path: fixturePixelBanner(), width: 480, height: 128, pixelArt: true }, poweredBy: true }));
  // `effect=<name>`: the default animated banner with an effect over it (sysop-banner-animated-effects).
  const withEffect = params.get("effect");
  useState(() => withEffect && !withBanner && fixtureBrand({ banner: null, poweredBy: true, effect: withEffect }));
  // `run=terminal` (automation-item-use stock-note candidate 3): a stand-in socket so the terminal draws a few fight lines and
  // the runner's dim stock line, the way echoRunnerNote writes one. The Terminal's effect subscribes before this one runs.
  // vellum-phone-layout: a leaf's Buy writes onto the phone's command line (CommandInput `written`).
  const [written, setWritten] = useState<{ line: string; n: number } | null>(null);
  const [fakeWs] = useState(() => (params.get("run") === "terminal" || params.get("term") === "room" ? (new EventTarget() as unknown as WebSocket) : null));
  // Fixture only: the room's exits take taps (owner s810); a tap, or a line a Lazarus page sends, is kept in `window.__fixtureSent` for a browser check.
  const fixtureExits = useMemo(() => ({
    list: state.exits,
    send: keepSent,
  }), [state.exits]);
  // vellum-terminal-font-flip: as CharacterView, one terminal skin per look (a new one each render reset the fitted font).
  const pageUpright = bookTextUpright(viewport.phone, viewport.width, viewport.height);
  const phoneTermSkin = useMemo(() => vellumTerminalSkin(skin, vellum.pages, pageUpright), [skin, vellum.pages, pageUpright]);
  const bookTermSkin = useMemo(() => vellumTerminalSkin(skin, vellum.pages), [skin, vellum.pages]);
  useEffect(() => {
    if (!fakeWs) return;
    const say = (text: string) => fakeWs.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type: "narrative", text }) }));
    // Fixture only: lets a browser check stream lines into the terminal (vellum-shell follow check, U s768).
    (window as unknown as { __fixtureSay?: (t: string) => void }).__fixtureSay = say;
    if (params.get("term") === "room") {
      // `term=room` (parity-matrix-rig-followups A4): the room display the game prints on arrival, from the state, so what a
      // player reads only in the terminal (the room, who and what is here, the ways out) is on the screen as in play. The
      // fixture's own words for the lines (as `exitsline=1`), never the game's.
      const here = [...(state.occupants?.players ?? []), ...(state.occupants?.monsters ?? [])];
      say(`\x1b[1;36m${state.roomName}\x1b[0m`
        + (here.length ? `\n\x1b[35mWith you: ${[...new Set(here)].join(", ")}\x1b[0m` : "")
        + (state.itemsOnGround?.length ? `\n\x1b[36mOn the ground: ${state.itemsOnGround.join(", ")}\x1b[0m` : "")
        + (state.exits?.length ? `\n\x1b[32mWays out: ${state.exits.join(", ")}\x1b[0m` : ""));
      return;
    }
    const bankTerm = params.get("bankterm");
    if (bankTerm) {
      // v15-bank-screen: what the terminal shows after Deposit with 500 in the box (the game's own lines; invented bank).
      say("You deposit 5 gold marks.");
      say("Lantern Vault (#8) holds for you:");
      say(FIXTURE_BANK_LINE(13345));
      return;
    }
    if (params.get("exitsline") === "1") {
      // Owner s810 (tappable exits + wide tables): a room in the invented world's words whose ways are the state's exits,
      // then a table wider than a phone held upright (invented sheet).
      setOriginals("fixture-vellum-margin", MARGIN_WORLD);
      say("\x1b[1;36;40mFixture Hall, Long Eastern Gallery\x1b[0m\n\x1b[1;37;40m    Lanterns hang in a long row down the gallery, and the floor is worn smooth by many boots.\x1b[0m\n\x1b[1;32;40mWays out: " + state.exits.join(", ") + "\x1b[0m");
      say("\x1b[32;40mName:   \x1b[36;40mBrannoc Ashford        \x1b[32;40mLives/CP:    \x1b[36;40m9/0\x1b[0m\n\x1b[32;40mKin:    \x1b[36;40mHearthfolk     \x1b[32;40mLore:   \x1b[36;40m1234567     \x1b[32;40mSight:   \x1b[36;40m55\x1b[0m\n\x1b[32;40mCalling:\x1b[36;40m Lampwright     \x1b[32;40mLevel:  \x1b[36;40m14          \x1b[32;40mStealth: \x1b[36;40m30\x1b[0m");
      say("Ysolde says \"Mind the golem.\"");
      return;
    }
    if (params.get("margin") === "1") {
      // vellum-shell margin: the invented world's roles (interface/vellum/marginWorld.ts), then a room display (bold cyan title),
      // voices, the fight's start and end and its blows, all in that world's words (invented room).
      setOriginals("fixture-vellum-margin", MARGIN_WORLD);
      say("\x1b[1;36mFixture Hall, Long Eastern Gallery\x1b[0m\n    Lanterns hang in a long row down the gallery.\n\x1b[32mWays out: north, south\x1b[0m");
      say("Brannoc gossips: anyone selling a lantern?");
      say("Ysolde says \"Mind the golem.\"");
      say("*Fight On*");
      say("You slash the training golem, dealing 6!");
      say("The training golem thumps you for 4 damage!");
      say("You slash the training golem, dealing 5!");
      say("*Fight Over*");
      return;
    }
    say("Brannoc strolls in, humming a tune.");
    say("You slash at the training golem for 6 damage!");
    say("The training golem thumps you for 4 damage!");
    echoRunnerNote(fakeWs, "Low on healing draughts");
    say("You slash at the training golem for 5 damage!");
    // `held=1` (v15-held-scrollback): a long fight, the view scrolled back to the top, then a few lines arrive below it.
    if (params.get("held") !== "1") return;
    for (let i = 1; i <= 40; i++) say(i % 2 ? `You slash at the training golem for ${(i % 7) + 2} damage!` : `The training golem thumps you for ${(i % 5) + 1} damage!`);
    const timer = setTimeout(() => {
      const view = document.querySelector(".xterm-viewport");
      if (view) view.scrollTop = 0;
      setTimeout(() => {
        say("The training golem thumps you for 3 damage!");
        say("You slash at the training golem for 8 damage!");
        say("Brannoc says \"Need a hand?\"");
        say("You slash at the training golem for 6 damage!");
        say("The training golem stops, its practice over.");
        say("You gain 12 experience.");
        say("You notice 3 copper bits here.");
      }, 300);
    }, 800);
    return () => clearTimeout(timer);
  }, [fakeWs]);
  const screen = params.get("screen");
  // The travel screens read the invented map and catalogue: answered before the hooks mount and fetch them.
  useState(() => isFixtureTravelScreen(screen) && installFixtureGameData());
  let content: JSX.Element | null = null;
  if (screen === "login") content = <LoginPage />;
  if (screen === "lobby") content = <LobbyScreen username="Fixture" left={false} onEnter={() => {}} onSignOut={() => {}} />;
  if (screen === "picker") content = <LobbyScreen username="Fixture" left={true} characters={FIXTURE_PICKER} fetchView={fixtureRealm} onEnter={() => {}} onDelete={async () => null} onSignOut={() => {}} />;
  if (screen === "picker-realm")
    content = <LobbyScreen username="Fixture" left={true} characters={FIXTURE_PICKER} preview={{ view: "topten", text: FIXTURE_REALM_TEXT, rows: FIXTURE_REALM_ROWS.topten }} onEnter={() => {}} onSignOut={() => {}} />;
  if (screen === "picker-gangs" || screen === "picker-who") {
    const v = screen === "picker-gangs" ? "gangs" : "who";
    content = <LobbyScreen username="Fixture" left={true} characters={FIXTURE_PICKER} preview={{ view: v, text: "", rows: FIXTURE_REALM_ROWS[v] }} onEnter={() => {}} onSignOut={() => {}} />;
  }
  if (screen === "picker-help")
    content = <LobbyScreen username="Fixture" left={true} characters={FIXTURE_PICKER} preview={{ view: "help", text: FIXTURE_HELP_TEXT }} onEnter={() => {}} onSignOut={() => {}} />;
  if (screen === "picker-error")
    content = <LobbyScreen username="Fixture" left={true} reason="death" listError={CONNECTION_FAILED} onRetry={() => {}} onEnter={() => {}} onSignOut={() => {}} />;
  const noAccount = async () => ({ error: "Not available here." });
  if (screen === "picker-full") content = <LobbyScreen username="Fixture" left={true} characters={FIXTURE_PICKER_FULL} accountCall={noAccount} fetchView={fixtureRealm} onEnter={() => {}} onDelete={async () => null} onSignOut={() => {}} />;
  if (screen === "login-recover") content = <div className="auth-page"><ForgotPassword name="Fixture" onName={() => {}} onDone={() => {}} /></div>;
  if (screen === "login-recover-code") content = <div className="auth-page"><ForgotPassword name="Fixture" onName={() => {}} onDone={() => {}} previewCode="K7QM-4TXD-92HW" /></div>;
  if (screen === "picker-account")
    content = <LobbyScreen username="Fixture" left={true} characters={FIXTURE_PICKER} accountCall={noAccount} previewTab="account" previewAccount={FIXTURE_ACCOUNT} onEnter={() => {}} onSignOut={() => {}} />;
  if (screen === "picker-reset")
    content = <LobbyScreen username="Fixture" left={true} characters={{ ...FIXTURE_PICKER, mustChangePassword: true }} accountCall={noAccount} onEnter={() => {}} onSignOut={() => {}} />;
  if (screen === "picker-deleting")
    content = <LobbyScreen username="Fixture" left={true} characters={FIXTURE_DELETING} accountCall={noAccount} onCancelDeletion={async () => null} onEnter={() => {}} onSignOut={() => {}} />;
  if (screen === "picker-contact")
    content = <LobbyScreen username="Fixture" left={true} characters={FIXTURE_PICKER} accountCall={noAccount} previewTab="contact" previewRequests={FIXTURE_REQUESTS} onEnter={() => {}} onSignOut={() => {}} />;
  if (screen === "picker-recovery")
    content = <LobbyScreen username="Fixture" left={false} characters={FIXTURE_PICKER} accountCall={noAccount} recoveryCode="K7QM-4TXD-92HW" onRecoveryAck={() => {}} onEnter={() => {}} onSignOut={() => {}} />;
  if (screen === "connecting")
    content = (
      <div className="connection-status">
        <div className="spinner" />
        <p>Connecting to the game server…</p>
      </div>
    );
  const kinds = params.get("kinds") === "1" ? { kindNames: FIXTURE_KIND_NAMES } : {};
  if (screen === "wizard") content = <CharacterCreationWizard data={{ ...FIXTURE_CREATION, ...kinds }} error={null} onSubmit={() => {}} />;
  if (screen === "stats") content = <StatEditor data={FIXTURE_STAT_EDITOR} onSubmit={() => {}} {...kinds} />;
  if (screen === "train") content = <StatEditor data={FIXTURE_TRAIN_EDITOR} onSubmit={() => {}} onQuit={() => {}} look={FIXTURE_TRAIN_LOOK} {...kinds} />;
  // `screen=settings`: the Settings popover drawn open (client-settings-tidy).
  const fixtureSettings = {
    ignore: fixtureIgnore,
    rawMode: false,
    onRawModeChange: () => {},
    onOpenControls: () => {},
    onUnlockLayout: () => {},
    onOpenAutomation: () => {},
    onOpenActions: () => {},
    onClose: () => {},
  };
  if (screen === "settings")
    content = (
      <AvatarsSetterContext.Provider value={() => {}}>
        <div style={{ position: "relative", display: "flex", justifyContent: "flex-end", padding: "12px 16px", minHeight: "100vh", boxSizing: "border-box", fontFamily: "var(--font-ui)", color: "var(--text)", background: "var(--bg)" }}>
          <div style={{ position: "relative" }}>
            <button className="tbtn tb-icon" aria-label="Menu" aria-expanded="true"><Icon name="menu" /></button>
            {/* ux-settings-centred-dialog: a skin that opens Settings as a dialog (HUD) is drawn that way on a desktop; a phone keeps the panel */}
            {skin.settingsAs === "dialog" && !phone ? <SettingsDialog {...fixtureSettings} /> : <SettingsPanel {...fixtureSettings} />}
          </div>
        </div>
      </AvatarsSetterContext.Provider>
    );
  // `server-avatars=1`: the server has avatars (s380); off by default, as on a server with no avatar pack.
  const serverAvatars = params.get("server-avatars") === "1";
  // As CharacterView: the book in force puts `<html data-skin="vellum">` and hands every surface the book's Skin (owner s803).
  const bookIn = params.get("vellum") === "1" && params.get("interface") === "lazarus";
  const surfaceSkin = bookIn ? bookSkin(skin, fixturePages(params), bookTextUpright(phone, viewport.width, viewport.height)) : skin;
  if (content) return <SkinContext.Provider value={surfaceSkin}><FixtureBookOn on={bookIn} phone={phone} /><ServerAvatarsContext.Provider value={serverAvatars}>{content}</ServerAvatarsContext.Provider></SkinContext.Provider>;
  // `topbar=real` (parity-matrix-rig-followups A1): the client's own top bar (topBarParts) in place of the stand-ins below.
  const realBar = params.get("topbar") === "real" ? fixtureRealTopBar(state, { phone, lazarus: params.get("interface") === "lazarus", book: bookIn, chars: parseBar(params.get("bar")).has("chars") }) : null;
  // its Notices bell shows once a notice has come (`bar=notices`)
  if (realBar && parseBar(params.get("bar")).has("notices")) seedNotices();
  // The book's run line, as CharacterView hands it over: on the phone with the printed doors, on the desktop the line alone.
  const bookRun = fixtureSlots(parseBar(params.get("bar")), params.get("run") ? fixtureRun(params.get("run")!) : null, phone, phone ? state.exits : null);
  // `avatars=0`: the game screen with Settings → Avatars off (client-avatars-toggle); the parity shots keep them on.
  return (
    <SkinContext.Provider value={surfaceSkin}>
    <FixtureBookOn on={bookIn} phone={phone} />
    <ServerAvatarsContext.Provider value={serverAvatars}>
    <AvatarsShownContext.Provider value={params.get("avatars") !== "0"}>
    <VerbRingProvider state={state} send={() => {}} write={(line) => setWritten((w) => ({ line, n: (w?.n ?? 0) + 1 }))} phone={phone && params.get("ringphone") !== "desk"} on={params.get("interface") === "lazarus"} shape={ringShapeParam(params.get("ringshape"))}>
      <FixtureRingOpen ask={params.get("ring")} at={params.get("ringat")} />
      {params.get("vellum") === "1" && params.get("interface") === "lazarus" && phone ? (
        // SYS-platform-beta/vellum-phone-layout: the book on a phone held upright. `leaf=<id>` a leaf slid up (`leaf=chat` with
        // `chat=1`), `dark=1` Dark pages (`pages=slate` Slate), `chat=1` the Chat tab (`unread=1` its dot), `vmap=1` the Map leaf's world.
        <TravelContext.Provider value={fixtureTravel(params.get("vmap"))}>
        <FixtureChatScope><VellumPhone
          state={state}
          // `avatar=head|vitals|leaf`: the avatar-look candidate spots (vellum-gap-avatar-look); use with state=looked
          avatarSpot={(params.get("avatar") as AvatarSpot | null) ?? undefined}
          send={keepSent}
          account="Fixture"
          roomTracker={roomTracker}
          tap={{ lines: ["fixture line"], clear: () => {} }}
          viewport={viewport}
          terminal={<Terminal ws={fakeWs} exits={fixtureExits} skin={phoneTermSkin} names={hereTargets(state)}
            aside={vellum.margin === "off" ? undefined : (term) => <VellumMargin term={term} figures={vellum.margin === "damage"} />} />}
          command={<CommandInput onSubmit={() => {}} autoFocus={false} placeholder={BOOK_COMMAND_HINT} written={written} sendButton />}
          badge={params.get("boost") ? <FixtureEventBadge name={params.get("boost")!} /> : undefined}
          write={(line) => setWritten((w) => ({ line, n: (w?.n ?? 0) + 1 }))}
          // `bar=grace`: the page's alert strip in the overlay slot, where CharacterView puts it (vellum-alert-over-tabs)
          overlay={<><FixtureBarAlerts parts={parseBar(params.get("bar"))} />{isFixtureTravelScreen(screen) && <FixtureTravel screen={screen} state={state} />}{fixtureBookDialog(screen, params, phone)}</>}
          notices={<FixtureBookBell parts={parseBar(params.get("bar"))} />}
          actions={realBar ? realBar.phoneBookMenu : (open) => <FixtureBar bookLeaf={open} />}
          chat={params.get("chat") ? (end) => <FixtureChatDock end={end} noSend /> : undefined}
          chatLine={params.get("chat") ? (command) => <FixtureChatLine otherwise={command} /> : undefined}
          chatUnread={params.get("unread") === "1" ? 3 : 0}
          initialLeaf={(params.get("leaf") as PhoneLeafId | null) ?? undefined}
          // `run=` or a running `bar=` part: the real run line, as CharacterView gives it (nothing while it is quiet).
          status={bookRun.statusQuiet ? undefined : bookRun.status}
        /></FixtureChatScope>
        </TravelContext.Provider>
      ) : params.get("vellum") === "1" && params.get("interface") === "lazarus" && !phone ? (
        // SYS-platform-beta/vellum-shell: the book (`vellum=1`, with `dark=1` for Dark pages, `pages=slate` for Slate; `vmap=1` the Map leaf's world and trail).
        <TravelContext.Provider value={fixtureTravel(params.get("vmap"))}>
        <VellumBook
          avatarSpot={(params.get("avatar") as AvatarSpot | null) ?? undefined}
          state={state}
          send={keepSent}
          account="Fixture"
          roomTracker={roomTracker}
          tap={{ lines: ["fixture line"], clear: () => {} }}
          terminal={<Terminal ws={fakeWs} exits={fixtureExits} skin={bookTermSkin} names={hereTargets(state)}
            aside={vellum.margin === "off" ? undefined : (term) => <VellumMargin term={term} figures={vellum.margin === "damage"} />} />}
          // nav-route-lethal-way-round-vellum-check: `screen=travel|trip-confirm|...` opens the Travel card in the book's
          // overlay slot, where CharacterView puts it.
          overlay={<><FixtureBarAlerts parts={parseBar(params.get("bar"))} />{isFixtureTravelScreen(screen) && <FixtureTravel screen={screen} state={state} />}{fixtureBookDialog(screen, params, phone)}</>}
          command={<CommandInput onSubmit={() => {}} autoFocus={false} placeholder={PHONE_COMMAND_HINT} written={written} />}
          write={(line) => setWritten((w) => ({ line, n: (w?.n ?? 0) + 1 }))}
          actions={realBar?.actions ?? <FixtureBar book />}
          chat={params.get("chat") ? (end) => <FixtureChatDock end={end} /> : undefined}
          // pick 4A (s779): stand-ins for Travel, Auto-Combat and Buffs by the status line (`buffs=1` the real Buffs button, vellum-popover-menus); `boost=<label>` the event badge
          play={realBar ? realBar.bookPlay : parseBar(params.get("bar")).has("buttons") ? <FixtureBarPlay parts={parseBar(params.get("bar"))} /> : <><button className="tbtn"><Icon name="signpost" size={16} className="tb-ico" />Travel…</button><button className="tbtn">Auto-Combat: On</button>{params.get("buffs") === "1" ? <BuffsButton mode="on" onChange={() => {}} disabled={false} /> : <button className="tbtn">Buffs: Keep Up</button>}</>}
          badge={params.get("boost") ? <FixtureEventBadge name={params.get("boost")!} /> : undefined}
          initialLeaf={(params.get("leaf") as LeafId | null) ?? undefined}
          // D1 (owner s805): `door=…` a door (the doors row), `chars=1` three characters on (the character tabs),
          // `fighting=1` the run line saying only what is happening.
          status={params.get("fighting") === "1" ? <span className="lz-sl">Fighting training golem</span> : params.get("run") ? bookRun.status : undefined}
          doors={<DoorsStrip exits={state.exits} send={() => {}} />}
          charTabs={params.get("chars") === "1" ? <CharacterChips keys={[1, 2, 3]} active={1} alerted={new Set([3])} onSwitch={() => {}} tabs statuses={FIXTURE_CHARS} /> : undefined}
        />
        </TravelContext.Provider>
      ) : (
      <GameScreen
        layout={layout}
        debug={params.get("debug") === "1"}
        state={state}
        send={() => {}}
        roomTracker={roomTracker}
        tap={{ lines: ["fixture line"], clear: () => {} }}
        username="Fixture"
        topBarActions={realBar?.actions ?? <FixtureBar />}
        topBarStatus={<FixtureBarStatus parts={parseBar(params.get("bar"))} />}
        slots={fixtureSlots(parseBar(params.get("bar")), params.get("run") ? fixtureRun(params.get("run")!) : null, phone, params.get("interface") === "lazarus" ? state.exits : null)}
        terminal={<Terminal ws={fakeWs} exits={fixtureExits} skin={skin} names={params.get("interface") === "lazarus" ? hereTargets(state) : undefined} />}
        command={<input aria-label="Command" placeholder={PHONE_COMMAND_HINT} />}
        overlay={<>
          {/* the alert strip sits in the screen's overlay, as TerminalPage puts it in the active CharacterView's */}
          <FixtureBarAlerts parts={parseBar(params.get("bar"))} />
          {/* `chat=1`: the Chat pane over sample lines (SYS-platform-beta/client-chat-pane); `chat=open` opens the phone drawer. */}
          {params.get("chat") ? (
            <FixtureChat open={params.get("chat") === "open"} />
          ) : screen === "form" ? (
            <CharacterForm mode="creation" initialValues={FIXTURE_FORM} onSubmit={() => {}} onCancel={() => {}} appearance={FIXTURE_CREATION.appearance} />
          ) : screen === "contact-sysop" ? (
            <ContactSysop variant="game" onSubmit={async () => ({ action: "request", ok: true, text: "Sent. Request #13." })} onClose={() => {}} />
          ) : screen === "deaths-characters" ? (
            <CharactersPanel list={FIXTURE_PICKER_PANEL} views={[]} statuses={{}} activeKey={null} onSwitch={() => {}} onLeave={() => {}} onEnter={() => {}} onClose={() => {}}
              comeTo={new Set()} joining={{}} ranks={{}} onComeTo={() => {}} onJoin={() => {}} onRank={() => {}}
              deaths={<DeathsSection deaths={FIXTURE_DEATHS} onOpen={() => {}} now={FIXTURE_DEATHS_NOW} startOpen />} />
          ) : screen === "death" ? (
            <DeathSheet onBack={() => {}} />
          ) : isFixtureTravelScreen(screen) ? (
            <FixtureTravel screen={screen} state={state} />
          ) : screen === "welcome" || screen === "tour" ? (
            fixtureBookDialog(screen, params, phone) // both interfaces: CharacterView shows them whatever the skin
          ) : screen === "bug" ? (
            <BugReportModal ws={null} account="fixture" lines={[]} onClose={() => {}} />
          ) : undefined}
        </>}
      />
      )}
      {/* `gamehelp=<topic>` (empty = contents) or `manual=<section>`: the in-game Help or Manual sheet over the screen (vellum-help-sheet) */}
      {params.get("gamehelp") !== null && <GameHelpSheet topic={params.get("gamehelp")!} fetchHelp={async () => ({ ok: true, text: FIXTURE_HELP_TEXT })} onTopic={() => {}} onTour={() => {}} onManual={() => {}} onClose={() => {}} />}
      {params.get("manual") !== null && <ManualSheet section={params.get("manual")!} server={state.serverOptions} onSection={() => {}} onClose={() => {}} />}
      {/* `cpanel=1`: the Characters panel (two mounted, one playing); `leave=ask|signout|run|progress|signout-progress`: a leave
          dialog (vellum-characters-panel). Invented names. */}
      {params.get("cpanel") === "1" && (
        <CharactersPanel list={{ slots: 3, onlineCap: 2, characters: [{ slot: 1, name: "Wilhelmina Thistledown", race: "Half-Ogre", className: "Missionary", level: 27, retained: false }, { slot: 2, name: "Brannoc", race: "Dwarf", className: "Warrior", level: 24, retained: false }, { slot: 3, name: "Ysolde", race: "Elf", className: "Mage", level: 9, retained: false }] }} views={[{ key: 1, slot: 1, alt: false }, { key: 2, slot: 2, alt: true }]} statuses={{ 1: FIXTURE_CHARS[1]!, 2: FIXTURE_CHARS[2]! }} activeKey={1}
          onSwitch={() => {}} onLeave={() => {}} onEnter={() => {}} onClose={() => {}} comeTo={new Set()} joining={{}} ranks={{}} onComeTo={() => {}} onJoin={() => {}} onRank={() => {}} />
      )}
      {params.get("leave") === "ask" && <LeaveAsk ask={{ kind: "leave", current: "Wilhelmina", names: ["Brannoc", "Ysolde"] }} onAll={() => {}} onThis={() => {}} onCancel={() => {}} />}
      {params.get("leave") === "signout" && <LeaveAsk ask={{ kind: "signout", names: ["Wilhelmina", "Brannoc"] }} onAll={() => {}} onThis={() => {}} onCancel={() => {}} />}
      {params.get("leave") === "run" && <RunLeaveAsk name="Wilhelmina" onAutopilot={() => {}} onLeave={() => {}} onCancel={() => {}} />}
      {params.get("leave")?.endsWith("progress") && (
        <LeaveProgress signOut={params.get("leave") === "signout-progress"} onRetry={() => {}} onSwitch={() => {}} onSignOutNow={() => {}} onClose={() => {}} rows={[
          { key: 1, slot: 1, name: "Wilhelmina", state: "meditating", text: "Meditating..." },
          { key: 2, slot: 2, name: "Brannoc", state: "interrupted", text: "Interrupted: under attack." },
        ]} />
      )}
    </VerbRingProvider>
    </AvatarsShownContext.Provider>
    </ServerAvatarsContext.Provider>
    </SkinContext.Provider>
  );
}
