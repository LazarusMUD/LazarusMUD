/**
 * The name other players see. `Player.name` holds "Given Family" (creation.ts), but every
 * third-person line in the DLL — room broadcasts, "Also here:", messages sent to another
 * player — formats the GIVEN name (player+0x1e); the family name (+0x29) appears only in
 * full-name displays (status, WHO, TOPTEN). Oracle 2026-09-26: bystanders saw the rest line
 *  with the short name for Hwarriorc Oak, and the also-here list with the short name (F-136).
 */
export function givenName(p: { name: string }): string {
  return p.name.split(/\s+/)[0];
}
