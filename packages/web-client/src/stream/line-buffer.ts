export type LineCallback = (line: string) => void;

export class LineBuffer {
  private buffer = "";
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly flushDelay: number;
  private readonly onLine: LineCallback;

  constructor(onLine: LineCallback, flushDelay = 300) {
    this.onLine = onLine;
    this.flushDelay = flushDelay;
  }

  feed(data: string): void {
    this.cancelFlush();
    this.buffer += data;

    let idx: number;
    while ((idx = this.buffer.indexOf("\r\n")) !== -1) {
      const line = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 2);
      this.onLine(line);
    }

    // Also split on bare \n (some outputs may not use \r\n)
    while ((idx = this.buffer.indexOf("\n")) !== -1) {
      const line = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 1);
      this.onLine(line);
    }

    // If there's remaining data (like a prompt without trailing newline),
    // schedule a flush after a short delay
    if (this.buffer.length > 0) {
      this.flushTimer = setTimeout(() => {
        if (this.buffer.length > 0) {
          this.onLine(this.buffer);
          this.buffer = "";
        }
      }, this.flushDelay);
    }
  }

  flush(): void {
    this.cancelFlush();
    if (this.buffer.length > 0) {
      this.onLine(this.buffer);
      this.buffer = "";
    }
  }

  dispose(): void {
    this.cancelFlush();
    this.buffer = "";
  }

  private cancelFlush(): void {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
  }
}
