/**
 * SYS-platform-beta/lobby-hub: the Realm lists' names, one source for the character list (LobbyScreen, LobbyRealm) and the
 * manual (manual/gettingStarted.ts), so the manual always names the button the player sees.
 */
export type RealmList = "who" | "topten" | "gangs";

export const REALM_LABEL: Record<RealmList, string> = { who: "Who's in the Realm", topten: "Heroes of the Realm", gangs: "Top Gangs" };

/** The computer layout's Who tab, which also shows the top-ten list under it (LobbyRealm `label`). */
export const REALM_WIDE_WHO_LABEL = "Who's in the Realm and Heroes";
