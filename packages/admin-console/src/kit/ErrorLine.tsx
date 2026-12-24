// SYS-platform-beta/console-failures-loud (owner s606): a failure on a card is red and announced (role="alert"), never in the
// muted grey of a routine status line. `{err ?? status}` in one muted line hid a failed prepare; split the two instead.

/** A failure line on a card: red, small, announced. Renders nothing without text. */
export const ErrorLine = ({ text }: { text: string | null | undefined }) => (text ? <p className="bad small" role="alert">{text}</p> : null);
