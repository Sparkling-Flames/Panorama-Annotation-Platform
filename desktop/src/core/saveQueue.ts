export type SaveStatus = { kind: "saving" | "saved" } | { kind: "error"; error: string };

// A UI acknowledgement belongs to one specific write, never an older response.
export class SaveQueue<T> {
  private tail = Promise.resolve();
  private latest?: { value: T };
  private failure?: Error;
  private write: (value: T) => Promise<void>;
  private notify: (status: SaveStatus) => void;
  constructor(write: (value: T) => Promise<void>, notify: (status: SaveStatus) => void) {
    this.write = write;
    this.notify = notify;
  }
  push(value: T) {
    const operation = { value };
    this.latest = operation;
    this.notify({ kind: "saving" });
    this.tail = this.tail.then(async () => {
      try {
        await this.write(value);
        if (operation === this.latest) {
          this.failure = undefined;
          this.notify({ kind: "saved" });
        }
      } catch (error) {
        if (operation !== this.latest) return;
        this.failure = error instanceof Error ? error : Error(String(error));
        this.notify({ kind: "error", error: this.failure.message });
      }
    });
  }
  retry() {
    if (this.failure && this.latest) this.push(this.latest.value);
  }
  async flush() {
    let end;
    do {
      end = this.tail;
      await end;
    } while (end !== this.tail);
    if (this.failure) throw this.failure;
  }
}
