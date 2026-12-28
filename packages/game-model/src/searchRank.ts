/**
 * How well a record answers a search (SYS-platform-beta/editor-picker-word-order), best first: 0 its id is the text, 1 its
 * name is, 2 one of them starts with it, 3 one holds it, 4 only the rest of the record does. `q`: trimmed, lower case.
 * Search Everything and every picker over records rank by this one, so they never disagree.
 */
export function searchRank(id: string, name: string, q: string): 0 | 1 | 2 | 3 | 4 {
  const i = id.toLowerCase(), n = name.toLowerCase();
  return i === q ? 0 : n === q ? 1 : i.startsWith(q) || n.startsWith(q) ? 2 : i.includes(q) || n.includes(q) ? 3 : 4;
}
