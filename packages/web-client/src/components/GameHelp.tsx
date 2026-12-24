import { useHelpPlace, type HelpPlace } from "../help/helpPlace.js";
import { HelpPage } from "../pages/HelpPage.js";
import { ManualPage } from "../pages/ManualPage.js";
import type { ManualContext } from "../manual/index.js";
import { useInterface } from "../interface/mode.js";
import type { RealmViewReply } from "../hooks/useGameConnection.js";

/**
 * In-game Help (SYS-platform-beta/client-help-in-game, owner 2026-11-05): the picker's Help page as a sheet over the game, so
 * a player can read help without the terminal scrolling it away. Typed `HELP` stays the game's own terminal text (vanilla).
 * The text is the same `menu` help request the picker makes.
 */
export function useGameHelp(): HelpPlace {
  return useHelpPlace("game", "help");
}

export function GameHelpSheet({ topic, fetchHelp, fetchIndex, onTopic, onClose, onBack, onTour, onManual }: {
  topic: string;
  fetchHelp: (topic: string) => Promise<RealmViewReply>;
  /** The game's help topics for the Help search (client-help-unified). */
  fetchIndex?: () => Promise<RealmViewReply>;
  onTopic: (topic: string) => void;
  onClose: () => void;
  /** Returns to the previous Help or Manual page; absent on the first one. */
  onBack?: (() => void) | undefined;
  /** Re-opens the client tour (client-onboarding); the sheet closes first. */
  onTour?: () => void;
  /** Opens the client manual in place of Help, at a section ("" = its contents). */
  onManual?: (section?: string) => void;
}) {
  return (
    <div className="game-help-sheet" role="dialog" aria-label="Help">
      {/* the leaf: no look in Original (a plain block); the book draws it as a page over the game (skins/vellum/help.css) */}
      <div className="game-help-leaf">
        {onTour && (
          <div className="game-help-tour">
            <button type="button" className="tbtn" onClick={onTour}>Show Tour</button>
          </div>
        )}
        <HelpPage topic={topic} fetchHelp={fetchHelp} onTopic={onTopic} onClose={onClose} from="game" onBack={onBack} {...(onManual ? { onManual } : {})} {...(fetchIndex ? { fetchIndex } : {})} />
      </div>
    </div>
  );
}

/** The client manual as a sheet over the game (SYS-platform-beta/client-manual), like the Help sheet. */
export function ManualSheet({ section, server, onSection, onClose, onBack }: {
  section: string;
  server: ManualContext["server"];
  onSection: (id: string) => void;
  onClose: () => void;
  /** Returns to the previous Help or Manual page; absent on the first one. */
  onBack?: (() => void) | undefined;
}) {
  return (
    <div className="game-help-sheet" role="dialog" aria-label="Manual">
      <div className="game-help-leaf">
        <ManualPage section={section} ctx={{ server, lazarus: useInterface() === "lazarus" }} onSection={onSection} onClose={onClose} from="game" onBack={onBack} />
      </div>
    </div>
  );
}
