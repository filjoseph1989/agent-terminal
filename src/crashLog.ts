// Sends uncaught page errors to the local crash log (crash_log.rs), and tells the user
// when the log got new entries since they last looked.
import { crashLogInfo, logPageError } from "./ipc";

/** Key for the log size the user was last told about. */
const SEEN_KEY = "crashLog:seenSize";

/** An error as text for the log: name, message and stack when there is one. */
export function describeError(value: unknown): string {
  if (value instanceof Error) {
    const head = `${value.name}: ${value.message}`;
    // V8 and WebKit stacks may or may not repeat the message on their first line.
    return value.stack && !value.stack.startsWith(head)
      ? `${head}\n${value.stack}`
      : (value.stack ?? head);
  }
  return typeof value === "string"
    ? value
    : (JSON.stringify(value) ?? String(value));
}

/** Records `value` in the crash log; never throws. */
export function recordError(value: unknown): void {
  logPageError(describeError(value)).catch((err: unknown) => {
    console.error("could not write the crash log", err);
  });
}

/** Logs errors nothing else caught: thrown in handlers, or rejected promises nobody awaited. */
export function captureUncaughtErrors(): void {
  window.addEventListener("error", (event) => {
    recordError(event.error ?? event.message);
  });
  window.addEventListener("unhandledrejection", (event) => {
    recordError(event.reason);
  });
}

/**
 * True when the crash log has grown since the last check (an earlier session crashed or
 * hit an error). The first check only records the size.
 */
export async function crashLogHasNews(storage: Storage): Promise<boolean> {
  const { size } = await crashLogInfo();
  const seen = storage.getItem(SEEN_KEY);
  storage.setItem(SEEN_KEY, String(size));
  return seen !== null && size > Number(seen);
}
