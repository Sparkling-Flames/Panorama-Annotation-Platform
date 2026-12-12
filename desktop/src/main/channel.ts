import { parentPort, Worker } from "node:worker_threads";
import { join } from "node:path";

export type Command = {
  action: string;
  data?: unknown;
  paths?: string[];
  folder?: string;
  backupRoot?: string;
};
type Incoming = { id: number; command: Command };
type Outgoing = { id: number; error?: string; value?: unknown };

// The file owner's worker serializes all state transitions without blocking the desktop UI.
export function serve(dispatch: (command: Command) => unknown) {
  parentPort?.on("message", ({ id, command }: Incoming) => {
    try {
      parentPort!.postMessage({ id, value: dispatch(command) });
    } catch (error) {
      parentPort!.postMessage({
        id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
}

export function startIO() {
  const thread = new Worker(join(__dirname, "engine.cjs"));
  const pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  let seq = 0;
  let stopped: Error | undefined;
  function fail(e: Error) {
    stopped = e;
    for (const job of pending.values()) job.reject(e);
    pending.clear();
  }
  thread.on("error", fail);
  thread.on("exit", () =>
    fail(Error("本地文件服务已关闭，请重启程序 / File worker stopped. Restart the app.")),
  );
  thread.on("message", ({ id, value, error }: Outgoing) => {
    const job = pending.get(id);
    pending.delete(id);
    if (job) error ? job.reject(new Error(error)) : job.resolve(value);
  });
  function call<T = unknown>(command: Command): Promise<T> {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      if (stopped) {
        reject(stopped);
        return;
      }
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      thread.postMessage({ id, command });
    });
  }
  return {
    call,
    image(id: string) {
      return call<{ bytes: Uint8Array; mime: string } | undefined>({ action: "image", data: id });
    },
    close() {
      void call({ action: "close" })
        .catch(() => {})
        .finally(() => thread.terminate());
    },
  };
}
