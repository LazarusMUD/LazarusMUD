/**
 * What typing a line marked in a runner (a try counted, an aid done), and how to take it back. The game can refuse a line before it is
 * read (`CannotActWatch`: confusion, paralysis), and a refused line tried nothing: every count and "done" mark that reads a line's
 * answer registers its undo here as the line is chosen (SYS-platform-beta/refused-member-cast-counts-as-try).
 * One per runner, shared by its layers. A mark is for the typing it was made for and no other: `CannotActWatch` takes it with the
 * line's number as the line goes, so it ends with that line's answer, and a later refusal of the same text can't undo a try that happened.
 */
export class TypedLines {
  private readonly marks = new Map<string, () => void>();

  /** `line` is being typed: `back` takes back what that marked, should the game refuse it. Returns `line`. */
  typing(line: string, ...back: (() => void)[]): string {
    this.marks.set(line, () => back.forEach((undo) => undo()));
    return line;
  }

  /** `lines` go together as one try: the first of them refused takes it back, once. */
  together(lines: readonly string[], back: () => void): void {
    let open = true;
    const once = () => {
      if (open) back();
      open = false;
    };
    for (const line of lines) this.marks.set(line, once);
  }

  /** The undo of `line`, chosen in this step. */
  of(line: string): (() => void) | undefined {
    return this.marks.get(line);
  }

  /** A new step: what the last one chose has gone (its undo is with its line), or never went. */
  clear(): void {
    this.marks.clear();
  }
}
