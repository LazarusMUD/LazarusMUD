/**
 * SYS-platform-beta/client-class-gates-by-id (owner s824e): the client keys class gates, class trainers and the class fight
 * window on the world's class id, never on a class's name, so a class the world renames or adds is judged as itself. The names
 * stay for words only. The character's id comes from its class name (`st`, the status frame) read against the world's own
 * class list (`classes.json`, carried in the nav catalogue as `classes`): a world's name for its class, never a vanilla one.
 */

/** A class of the world: its id and the name the game prints for it. */
export interface WorldClass {
  id: number;
  name: string;
}

/** Who a class test is about: the class's name as the game printed it, and its world id when known. */
export interface ClassOf {
  className?: string;
  classId?: number;
}

const same = (a: string | undefined, b: string | undefined) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/** The world's id for a class name; undefined with no class list, no name, or a name the list does not hold (or holds twice). */
export function classIdOf(classes: readonly WorldClass[] | undefined, name: string | undefined): number | undefined {
  const hits = classes?.filter((c) => same(c.name, name)) ?? [];
  return hits.length === 1 ? hits[0]!.id : undefined;
}

/** Whether `who` is the class a gate or trainer names: by id when both are known, else by name. */
export const isClass = (who: ClassOf, id: number | undefined, name: string | undefined): boolean =>
  id !== undefined && who.classId !== undefined ? who.classId === id : same(who.className, name);
