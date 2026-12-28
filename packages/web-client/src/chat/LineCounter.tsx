import { counterLabel, type LineCount } from "./lineLimit.js";
import "./lineCounter.css";

/** The characters left before the chat limit (chat/lineLimit.ts): shown from 80%, red past the limit. */
export function LineCounter({ count }: { count: LineCount }) {
  if (!count.show) return null;
  const { text, title } = counterLabel(count);
  return (
    <span className={count.over ? "line-count over" : "line-count"} title={title} aria-label={title} role={count.over ? "status" : undefined}>
      {text}
    </span>
  );
}
