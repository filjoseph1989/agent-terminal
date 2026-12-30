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

/** Characters that only make sense to a shell: pipes, quotes, variables, globs… */
const SHELL_SYNTAX = /[|&;<>$`(){}[\]*"'\\=]/;
/** Everyday words that show up in requests but rarely as command arguments. */
const ENGLISH_WORDS: ReadonlySet<string> = new Set([
  "a",
  "an",
  "the",
  "this",
  "that",
  "these",
  "those",
  "my",
  "our",
  "your",
  "its",
  "it",
  "is",
  "are",
  "was",
  "be",
  "me",
  "us",
  "we",
  "i",
  "you",
  "of",
  "for",
  "to",
  "from",
  "with",
  "about",
  "into",
  "and",
  "but",
  "why",
  "how",
  "what",
  "where",
  "when",
  "which",
  "who",
  "please",
  "can",
  "could",
  "should",
  "would",
  "does",
]);

/**
 * True when a line that starts with a command name reads like a request instead,
 * e.g. "open a pull request of this changes" or "make the button blue": three or more
 * words, nothing shell-like (syntax, `-flags`, paths), and an everyday English word,
 * or a question mark at the end.
 */
export function looksLikeEnglish(text: string): boolean {
  const question = text.endsWith("?");
  const body = question ? text.slice(0, -1) : text;
  const words = body.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length < 3 || SHELL_SYNTAX.test(body)) return false;
  const rest = words.slice(1);
  if (
    rest.some((w) => w.startsWith("-") || w.includes("/") || w.startsWith("~"))
  )
    return false;
  return (
    question || rest.some((w) => ENGLISH_WORDS.has(w.replace(/[.,!:]+$/, "")))
  );
}

/** Shell operators that chain or redirect: a line with one does more than `cd`. */
const SHELL_CONTROL = /[;&|<>`\n]|\$\(/;

/**
 * True for a line that only changes folder (`cd`, `cd -`, `cd ..`, `cd "my dir"`), so
 * the app can list the new folder once it succeeds. `cd x && make` is not.
 */
export function isPlainCd(text: string): boolean {
  const line = text.trim();
  return /^cd(\s|$)/.test(line) && !SHELL_CONTROL.test(line);
}

/**
 * True for "yes" (or "yes please"…) typed as an answer. `yes` is also a command, but on
 * its own it only prints `y` until stopped; it's used piped (`yes | rm -i *`), which
 * still goes to the shell.
 */
function isReply(text: string): boolean {
  return firstWord(text) === "yes" && !SHELL_CONTROL.test(text);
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

  if (ENV_ASSIGNMENT.test(word) || PATH_LIKE.test(word))
    return { kind: "shell", text };
  // "open a pull request…" starts with a command but is a request for Claude.
  if (ctx.isShellCommand(word) && !looksLikeEnglish(text) && !isReply(text))
    return { kind: "shell", text };
  return { kind: "agent", text };
}
