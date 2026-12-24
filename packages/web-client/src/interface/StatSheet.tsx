import { sheetFresh, useQuery } from "./useQuery.js";
import { useEffect, useRef } from "react";
import { clientLine } from "@lazarus/automation/automation/worldCommand";
import type { StatSheetFrame } from "../stream/statSheet.js";
import type { OpenScreen, ScreenEnv } from "./screen.js";
import type { WorldKindNames } from "@lazarus/protocol/messages";
import { statName } from "@lazarus/automation/nav/kindNames";
import "./statSheet.css";

/**
 * SYS-platform-beta/v15-statsheet-screen (A2; owner s698 D1 C: the Stat Sheet sends `st` on open, so the sheet prints in the
 * terminal as typed). Drawn only from the `statSheet` frame (v15-statsheet-frame): every figure is one `st` printed, a red
 * "*" only where `st` printed one, the lines under the sheet as given. Labels are `st`'s own words (glossary: Exp, Hits).
 * Nothing is worked out from the figures. The sheet is asked for silently (`query`, client-data-silent), never typed.
 */

/** A row: `st`'s label, the figure as printed, and whether `st` put its red "*" beside it. */
export interface SheetRow {
  label: string;
  value: string;
  marked?: boolean;
}

export interface SheetGroup {
  title: string;
  rows: SheetRow[];
}

/** The pool word as `st` prints it (Mana / Kai), or null when the sheet has no magic line. */
const poolOf = (s: StatSheetFrame): string | null => (s.magic === "kai" ? "Kai" : s.magic === "mana" ? "Mana" : null);

/** The sheet in four groups, drawn two by two (owner s709): Character beside Vitals, Stats beside Skills. */
/** `k`: the world's stat words (serverOptions.kindNames, SYS-platform-beta/world-kind-names-client); none = vanilla's. */
export function sheetGroups(s: StatSheetFrame, k?: WorldKindNames): SheetGroup[] {
  const pool = poolOf(s);
  const vitals: SheetRow[] = [
    { label: "Hits", value: `${s.hp}/${s.maxHp}` },
    ...(pool ? [{ label: pool, value: `${s.sp}/${s.maxSp}`, marked: s.manaMarked }] : []),
    ...(s.magic === "mana" ? [{ label: "Spellcasting", value: String(s.spellcasting) }] : []),
    { label: "Armour Class", value: `${s.ac}/${s.dr}` },
  ];
  return [
    {
      title: "Character",
      rows: [
        { label: "Race", value: s.race },
        { label: "Class", value: s.cls },
        { label: "Level", value: String(s.level) },
        { label: "Exp", value: s.exp },
        { label: "Lives/CP", value: `${s.lives}/${s.cp}` },
      ],
    },
    { title: "Vitals", rows: vitals },
    {
      title: "Stats",
      rows: [
        { label: statName(k, "str"), value: String(s.stats.str), marked: s.marked.str },
        { label: statName(k, "int"), value: String(s.stats.int), marked: s.marked.int },
        { label: statName(k, "wil"), value: String(s.stats.wil), marked: s.marked.wil },
        { label: statName(k, "agi"), value: String(s.stats.agi), marked: s.marked.agi },
        { label: statName(k, "hea"), value: String(s.stats.hea), marked: s.marked.hea },
        { label: statName(k, "chr"), value: String(s.stats.chr), marked: s.marked.chr },
      ],
    },
    {
      title: "Skills",
      rows: [
        { label: "Perception", value: String(s.perception) },
        { label: "Stealth", value: String(s.stealth) },
        { label: "Thievery", value: String(s.thievery) },
        { label: "Traps", value: String(s.traps) },
        { label: "Picklocks", value: String(s.picklocks) },
        { label: "Tracking", value: String(s.tracking) },
        { label: "Martial Arts", value: String(s.martialArts) },
        { label: "MagicRes", value: String(s.magicRes) },
      ],
    },
  ];
}

function Row({ row }: { row: SheetRow }) {
  return (
    <div className="lz-ss-row">
      <dt>{row.label}</dt>
      <dd>
        {row.value}
        {/* st's red "*": a glyph, never colour alone (§7.1 rule 1). */}
        {row.marked && (
          <span className="lz-ss-mark" aria-label="marked">
            *
          </span>
        )}
      </dd>
    </div>
  );
}

const anyMarked = (s: StatSheetFrame) => s.manaMarked || Object.values(s.marked).some(Boolean);

function Group({ g }: { g: SheetGroup }) {
  return (
    <section className="lz-ss-group" aria-label={g.title}>
      <h4 className="t">{g.title}</h4>
      <dl>
        {g.rows.map((row) => (
          <Row key={row.label} row={row} />
        ))}
      </dl>
    </section>
  );
}

/** The drawn screen (tests and the fixture draw this). Under it, one line says what "*" means when one shows (owner s709 pick d). */
export function StatSheetView({ sheet, send, kindNames }: { sheet: StatSheetFrame | null; send: (line: string) => void; kindNames?: WorldKindNames }) {
  if (!sheet) return <div className="empty">Opening your Stat Sheet…</div>;
  return (
    <div className="lz-ss">
      <div className="lz-ss-head">
        <h3 className="t">{sheet.name}</h3>
      </div>
      <div className="lz-ss-groups">
        {sheetGroups(sheet, kindNames).map((g) => (
          <Group key={g.title} g={g} />
        ))}
      </div>
      {anyMarked(sheet) && <p className="lz-ss-key"><span className="lz-ss-keymark" aria-hidden="true">*</span>Not your base value</p>}
      {sheet.lines.length > 0 && (
        <ul className="list lz-ss-lines" aria-label="Under the sheet">
          {sheet.lines.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The live Stat Sheet: asks for the sheet silently as it opens and when the level or the pack changes (client-data-silent). */
export function StatSheetScreen({ state, send, ws }: ScreenEnv) {
  useQuery(ws, "statSheet", sheetFresh(state));
  return <StatSheetView sheet={state.statSheet} send={send} {...(state.serverOptions.kindNames ? { kindNames: state.serverOptions.kindNames } : {})} />;
}

/** The Stat Sheet as an open screen (glossary: Stat Sheet). */
export const STAT_SHEET_SCREEN: OpenScreen = { id: "stats", title: "Stat Sheet", body: (env) => <StatSheetScreen {...env} /> };
