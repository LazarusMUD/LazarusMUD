import type { IgnoreApi } from "../../chat/useIgnore.js";
import type { ReactNode, RefObject } from "react";
import { Icon } from "../../components/Icon.js";
import { GameMenu, HelpButton } from "../../components/GameMenu.js";
import { AutoCombatButton, BuffsButton, hasCastableBuff } from "../../components/AutoCombatChip.js";
import { NoticesButton } from "../../components/NoticesButton.js";
import { openFind } from "../../interface/FindBar.js";
import { BANK_SCREEN } from "../../interface/BankScreen.js";
import type { PhoneLeafId } from "../../interface/vellum/phoneBook.js";
import { allowanceText } from "@lazarus/automation/nav/offline";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import type { Travel } from "../../nav/useTravel.js";
import type { useAutoCombat } from "../../automation/useAutoCombat.js";
import type { useProfile } from "../../automation/profile.js";
import type { useGameHelp } from "../../components/GameHelp.js";
import type { useManual } from "../../components/Manual.js";
import type { useScreen } from "../../interface/screen.js";
import type { routeOpeners } from "../../interface/settingsPlaces.js";

/** What the character view's top bar reads (split out of CharacterView, audit CA-4). */
export interface TopBarInputs {
  connected: boolean;
  travel: Travel;
  autoCombat: ReturnType<typeof useAutoCombat>;
  buffProfile: ReturnType<typeof useProfile>[0];
  setBuffProfile: ReturnType<typeof useProfile>[1];
  gameState: GameState;
  leaveRealm: () => void;
  commandInputRef: RefObject<HTMLInputElement | null>;
  help: ReturnType<typeof useGameHelp>;
  openers: ReturnType<typeof routeOpeners>;
  rawMode: boolean;
  setRawMode: (raw: boolean) => void;
  phone: boolean;
  book: boolean;
  layoutUnlocked: boolean;
  setLayoutUnlocked: (unlocked: boolean) => void;
  chatShown: boolean;
  setChatShown: (shown: boolean) => void;
  ignore: IgnoreApi;
  manual: ReturnType<typeof useManual>;
  startTour: () => void;
  lazarus: boolean;
  saveGameText: () => void;
  screens: ReturnType<typeof useScreen>;
  setContacting: (open: boolean) => void;
  unreadReplies: number;
  setReporting: (open: boolean) => void;
  characterChips: ReactNode;
  charactersButton: ReactNode;
  queryDeaths: () => void;
  setAutomateOpen: (open: boolean) => void;
}

/**
 * The top bar's buttons and menu for each layout. `bookPlay`: in the book, Travel, Auto-Combat and Buffs sit beside the run
 * status line (vellum-parity-leaves pick 4A, owner s779); `phoneBookMenu`: the phone book's "…" menu; `phoneBookNotices`: its Notices bell.
 */
export function topBarParts(inputs: TopBarInputs): { actions: ReactNode; bookPlay: ReactNode; phoneBookMenu: (open: (id: PhoneLeafId) => void) => ReactNode; phoneBookNotices: ReactNode } {
  const { connected, travel, autoCombat, buffProfile, setBuffProfile, gameState, leaveRealm, commandInputRef, help, openers, rawMode, setRawMode, phone, book, layoutUnlocked, setLayoutUnlocked, chatShown, setChatShown, ignore, manual, startTour, lazarus, saveGameText, screens, setContacting, unreadReplies, setReporting, characterChips, charactersButton, queryDeaths, setAutomateOpen } = inputs;
  let bookPlay: ReactNode = null;
  let phoneBookMenu: (open: (id: PhoneLeafId) => void) => ReactNode = () => null;
  let phoneBookNotices: ReactNode = null;
  const actions = (() => {
    // SYS-platform-beta/client-topbar-menu (owner s415, option B): the bar keeps what a player uses during play;
    // the menu holds the rest. A phone puts the bar's buttons in the menu too and keeps only Help and the menu.
    const travelButton = (
      <button
        className="tbtn"
        onClick={() => setAutomateOpen(true)}
        disabled={!connected || !!travel.blocked}
        title={travel.blocked ?? undefined}
      >
        <Icon name="signpost" size={16} className="tb-ico" />
        Travel…
      </button>
    );
    const autoButton = (
      <>
        <AutoCombatButton auto={autoCombat} disabled={!connected || !!travel.blocked} title={travel.blocked ?? undefined} />
        {hasCastableBuff(buffProfile, gameState.spells ?? []) && (
          <BuffsButton mode={buffProfile.buffsMode} onChange={(buffsMode) => setBuffProfile({ buffsMode })} disabled={!connected} />
        )}
      </>
    );
    const leaveButton = (
      <button className="tbtn tb-leave" onClick={leaveRealm} disabled={!connected} aria-label="Leave the Realm" title="Leave the Realm">
        <Icon name="leave" size={16} className="tb-ico" />
        <span className="tb-word">Leave the Realm</span>
      </button>
    );
    const openHelp = () => {
      commandInputRef.current?.blur(); // the sheet covers the command line: typing must not reach it unseen
      help.open();
    };
    // vellum-phone-layout: the book on a phone keeps Help in its "…" menu (`leafOpen`); Settings opens the one Settings window,
    // as on the computer (main s806: Slate and Dark and Damage in the Margin in one place per device, under Look).
    const menuFor = (leafOpen?: (id: PhoneLeafId) => void) => (
      <GameMenu
        onOpenSettings={openers.settings}
        onHelp={leafOpen ? openHelp : undefined}
        more={!!leafOpen}
        settings={{
          rawMode,
          onRawModeChange: setRawMode,
          onOpenControls: openers.keys,
          onUnlockLayout: phone || book || layoutUnlocked ? undefined : () => setLayoutUnlocked(true),
          onOpenAutomation: openers.automation,
          onOpenActions: openers.actions,
          chatShown,
          onChatShownChange: setChatShown,
          ignore,
        }}
        // SYS-platform-beta/original-phone-menu-manual (owner s814): every menu has Manual, Original's phone too (it was cut there
        // when the phone kept only Help, s635).
        onManual={() => {
          commandInputRef.current?.blur();
          manual.open("");
        }}
        onTour={startTour}
        onFind={lazarus ? openFind : undefined}
        onSaveText={saveGameText}
        onBank={lazarus ? () => screens.show(BANK_SCREEN) : undefined}
        onContact={() => setContacting(true)}
        unreadReplies={unreadReplies}
        onReport={() => setReporting(true)}
        connected={connected}
        phone={phone}
        chars={phone && !!characterChips}
        lead={phone ? <>{characterChips}{charactersButton}{travelButton}{autoButton}</> : undefined}
        tail={phone ? leaveButton : undefined}
        deaths={{ deaths: gameState.deaths, onOpen: queryDeaths }}
        offlineBank={travel.offline.status?.allowed ? allowanceText(travel.offline.status) : null}
      />
    );
    const menu = menuFor();
    // The phone book's head: Notices before the menu, as on Original's phone top bar (topBarStatus; phone parity s803).
    // Notices is its own part (vellum-phone-landscape): upright it sits before the menu in the head, sideways in the keys strip.
    phoneBookNotices = <NoticesButton bell />;
    phoneBookMenu = (open) => menuFor(open);
    if (book) {
      bookPlay = (
        <>
          {travelButton}
          {autoButton}
        </>
      );
      return (
        <>
          <NoticesButton bell />
          {charactersButton}
          <HelpButton onClick={openHelp} />
          {menu}
          {leaveButton}
        </>
      );
    }
    return phone ? (
      <>
        <HelpButton onClick={openHelp} />
        {menu}
      </>
    ) : (
      <>
        <NoticesButton bell />
        {charactersButton}
        {travelButton}
        {autoButton}
        <HelpButton onClick={openHelp} />
        {menu}
        <span className="tb-sep" aria-hidden="true" />
        {leaveButton}
      </>
    );
  })();
  return { actions, bookPlay, phoneBookMenu, phoneBookNotices };
}
