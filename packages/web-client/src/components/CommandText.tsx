import { splitCommands } from "../help/commandText.js";

/** App help text (FAQ, class advice, Manual) with its backtick commands shown as commands (owner rule s650; `.help-cmd`). */
export function WithCommands({ text }: { text: string }) {
  return <>{splitCommands(text).map((p, i) => (p.cmd ? <code key={i} className="help-cmd">{p.text}</code> : p.text))}</>;
}
