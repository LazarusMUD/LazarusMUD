import { useCallback, useEffect, useRef, type RefObject } from "react";
import { createdName, forgetDeath } from "../../death/recovery.js";
import type { StatEditorSubmission } from "../../components/StatEditor.js";
import type { CreationSubmitPayload } from "../../components/CharacterCreationWizard.js";
import { buildFormScript, executeFormScript, type AppearanceLists } from "../../stream/form-scriber.js";
import type { FormFieldValues } from "../../stream/form-detector.js";
import type { useStreamTap } from "../../stream/useStreamTap.js";

type Tap = ReturnType<typeof useStreamTap>;

/**
 * The character editors' sends: the terminal form (the game's full-screen editor), the train stat editor, the name check and
 * the creation wizard's submit. Split out of CharacterView (audit CA-4).
 */
export function useEditorForms(wsRef: RefObject<WebSocket | null>, tap: Pick<Tap, "formState" | "dismissForm" | "statEditorData" | "dismissStatEditor" | "creationData">,
  characterName: string, resetChat: () => void) {
  const { formState, dismissForm, statEditorData, dismissStatEditor, creationData } = tap;
  // The world's appearance lists, as the server last sent them (creation or stat editor): the terminal form reads these, never
  // a fixed copy (SYS-platform-beta/appearance-words-editable). None seen yet = the form offers only its current words.
  const appearanceListsRef = useRef<AppearanceLists>({ hairLength: [], hairColor: [], eyeColor: [] });
  const seenLists = statEditorData?.appearance ?? creationData?.appearance;
  if (seenLists) appearanceListsRef.current = { hairLength: seenLists.hairLength, hairColor: seenLists.hairColor, eyeColor: seenLists.eyeColor };

  const handleFormSubmit = useCallback((values: FormFieldValues) => {
    if (!formState || !wsRef.current) return;
    const steps = buildFormScript(formState.mode, formState.values, values, appearanceListsRef.current);
    executeFormScript(wsRef.current, steps);
    dismissForm();
  }, [formState, dismissForm, wsRef]);

  const handleFormCancel = useCallback(async () => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) { dismissForm(); return; }
    const CR = "\r";
    const SPACE = " ";
    const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
    // Navigate from field 1 (given name) down through all fields to Exit
    // Fields: name, family, str, int, wil, agi, hea, cha, hair-len, hair-col, eye-col = 11 CRs to reach Exit
    for (let i = 0; i < 11; i++) {
      ws.send(CR);
      await sleep(40);
    }
    // Cycle Exit from SAVE → EDIT → QUIT
    ws.send(SPACE); await sleep(40);
    ws.send(SPACE); await sleep(40);
    ws.send(CR);
    dismissForm();
  }, [dismissForm, wsRef]);

  const handleStatEditorSubmit = useCallback((submission: StatEditorSubmission) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(submission));
    }
    dismissStatEditor();
  }, [dismissStatEditor, wsRef]);

  // The train editor's Cancel: vanilla's QUIT, the character re-enters the realm unchanged (train-stats-exit-output).
  const handleStatEditorQuit = useCallback(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "statEditorQuit" }));
    dismissStatEditor();
  }, [dismissStatEditor, wsRef]);

  const handleNameCheck = useCallback((givenName: string, familyName: string) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "nameCheck", givenName, familyName }));
    }
  }, [wsRef]);

  // The name a creation submit asked for: once that character is in the game, an earlier same-named character's death
  // marker goes (a refused submit never enters, so nothing is cleared). SYS-platform-beta/companions-recover-phantom-body.
  const createdRef = useRef<string | null>(null);
  const handleCreationSubmit = useCallback((payload: CreationSubmitPayload) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      createdRef.current = createdName(payload.givenName, payload.familyName);
      ws.send(JSON.stringify(payload));
    }
  }, [wsRef]);
  useEffect(() => {
    const made = createdRef.current;
    if (!made || characterName.toLowerCase() !== made.toLowerCase()) return;
    forgetDeath(characterName);
    resetChat(); // a new character with this name never inherits an old one's chat
    createdRef.current = null;
  }, [characterName, resetChat]);

  return { appearanceLists: appearanceListsRef.current, handleFormSubmit, handleFormCancel, handleStatEditorSubmit, handleStatEditorQuit, handleNameCheck, handleCreationSubmit };
}
