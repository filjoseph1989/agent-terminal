// Decides where a prompt-line entry goes. Rules are in PLAN.md §3.2.
import { parseLs } from "./listing";

export type Mode = "auto" | "shell" | "agent";
export type RouteKind = "shell" | "builtin" | "agent";

export interface Route {
  kind: RouteKind;
  /** The text to run, with any routing prefix (`!`, `?`, `@claude`) removed. */
  text: string;
}

export interface RouterContext {
  mode: Mode;
  /** True when the shell can run `word` (executable, builtin, alias or function). */
  isShellCommand: (word: string) => boolean;
}

export const BUILTINS: ReadonlySet<string> = new Set([
  "view",
  "edit",
  "diff",
  "mode",
  "clear",
  "clear-agent",
  "close",
]);

const AGENT_PREFIX = /^(\?|@claude\b)\s*/;
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const PATH_LIKE = /^(\.{1,2}\/|\/|~(\/|$))/;

function firstWord(text: string): string {
  return text.split(/\s+/, 1)[0] ?? "";
}

/** Returns where `input` should go, or `null` for an empty line. */
export function route(input: string, ctx: RouterContext): Route | null {
  const text = input.trim();
  if (!text) return null;

  if (text.startsWith("!"))
    return { kind: "shell", text: text.slice(1).trim() };

  const agent = AGENT_PREFIX.exec(text);
  if (agent) return { kind: "agent", text: text.slice(agent[0].length) };

  const word = firstWord(text);
  if (BUILTINS.has(word)) return { kind: "builtin", text };
  // The app's clean `ls`, unless the line needs the real one (pipes, globs, -t…).
  if (word === "ls" && parseLs(text.slice(word.length)))
    return { kind: "builtin", text };

  if (ctx.mode !== "auto") return { kind: ctx.mode, text };

  if (
    ENV_ASSIGNMENT.test(word) ||
    PATH_LIKE.test(word) ||
    ctx.isShellCommand(word)
  ) {
    return { kind: "shell", text };
  }
  return { kind: "agent", text };
}
