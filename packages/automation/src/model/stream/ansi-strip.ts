// Strips ANSI escape sequences AND simulates cursor-back/backspace overwrites.
// The game uses backspace or cursor-left to reposition and overwrite characters
// (e.g., highlighting exit direction letters). A naive strip leaves both the
// original and overlay characters. This function simulates a character buffer
// so overwrites replace correctly.

// Matches CSI sequences, OSC sequences, and simple two-char escapes
const ANSI_CSI_RE =
  /\x1b\[([0-9;?]*)[A-Za-z]/g;

const ANSI_OTHER_RE =
  /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][A-Za-z]|\x1b[A-Za-z]/g;

export function stripAnsi(input: string): string {
  // First pass: process CSI sequences, handling cursor movement
  // by simulating a character buffer with a write position.
  const buf: string[] = [];
  let pos = 0;
  let i = 0;

  while (i < input.length) {
    // Check for ESC
    if (input[i] === "\x1b" && i + 1 < input.length && input[i + 1] === "[") {
      // Parse CSI sequence: ESC[ params finalByte
      let j = i + 2;
      while (j < input.length && /[0-9;?]/.test(input[j])) {
        j++;
      }
      if (j < input.length) {
        const params = input.slice(i + 2, j);
        const cmd = input[j];
        j++; // skip final byte

        switch (cmd) {
          case "D": {
            // Cursor left
            const n = parseInt(params) || 1;
            pos = Math.max(0, pos - n);
            break;
          }
          case "C": {
            // Cursor right
            const n = parseInt(params) || 1;
            pos = Math.min(buf.length, pos + n);
            break;
          }
          // All other CSI sequences (SGR, erase, cursor position, etc.) — discard
        }
        i = j;
      } else {
        i = j;
      }
    } else if (input[i] === "\x1b") {
      // Non-CSI escape: ESC followed by something else — skip it
      // OSC: ESC] ... BEL/ST
      if (i + 1 < input.length && input[i + 1] === "]") {
        let j = i + 2;
        while (j < input.length && input[j] !== "\x07" && !(input[j] === "\x1b" && input[j + 1] === "\\")) {
          j++;
        }
        if (j < input.length) {
          j += input[j] === "\x07" ? 1 : 2;
        }
        i = j;
      } else {
        // Simple two-char escape (ESC + letter) or ESC( / ESC)
        i += 2;
      }
    } else if (input[i] === "\x08") {
      // Backspace — move cursor left
      pos = Math.max(0, pos - 1);
      i++;
    } else if (input[i] === "\r") {
      // Carriage return — move cursor to start of line
      pos = 0;
      i++;
    } else {
      // Regular character — write at current position
      if (pos < buf.length) {
        buf[pos] = input[i];
      } else {
        // Fill any gap with spaces, then write
        while (buf.length < pos) {
          buf.push(" ");
        }
        buf.push(input[i]);
      }
      pos++;
      i++;
    }
  }

  return buf.join("");
}
