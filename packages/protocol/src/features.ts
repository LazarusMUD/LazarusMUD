/**
 * Features that are built but parked. Owner s869: avatars are parked and may never ship, so every trace of them is
 * hidden: the engine sends no looks whatever the stored AVATARS setting or an installed pack says, the console drops
 * the Avatars switch, the Avatar Gear page and their search entries, and the client drops every avatar setting, step
 * and manual page. The code stays, dormant: set this true to bring them back. Census and the removed text:
 * mmud/docs/ideas/avatars-parked-s869.md.
 */
export const AVATARS_AVAILABLE: boolean = false;
