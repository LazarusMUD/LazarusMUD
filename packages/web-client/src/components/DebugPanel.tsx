import { useEffect, useRef } from "react";

interface DebugPanelProps {
  lines: string[];
  onClear: () => void;
}

export function DebugPanel({ lines, onClear }: DebugPanelProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [lines]);

  return (
    <div className="debug-panel">
      <div className="debug-panel-header">
        <span className="debug-panel-title">Stream Tap</span>
        <span className="debug-panel-count">{lines.length} lines</span>
        <button
          className="debug-panel-clear"
          onMouseDown={(e) => {
            e.preventDefault();
            onClear();
          }}
        >
          Clear
        </button>
      </div>
      <div className="debug-panel-content" ref={scrollRef}>
        {lines.map((line, i) => (
          <div key={i} className="debug-line">
            <span className="debug-line-num">{i + 1}</span>
            <span className="debug-line-text">{line || " "}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
