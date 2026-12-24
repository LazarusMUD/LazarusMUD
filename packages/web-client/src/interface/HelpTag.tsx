import "./helpTarget.css";
/** v15-help-target (owner s732): the Help Target's tag beside their name (party row, Here, Target panel). Draft look. */
export function HelpTag({ away }: { away?: boolean }) {
  return <span className={`help-tag${away ? " away" : ""}`}>{away ? "Help Target · not here" : "Help Target"}</span>;
}

/** The monster Target's tag in the Target panel, shown beside a Help Target so the two read apart. */
export const TargetTag = () => <span className="help-tag foe">Target</span>;
