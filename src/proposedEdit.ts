// Works out what a file would look like after one of Claude's edit tools runs, so the
// editor can preview it while Claude waits for permission. Mirrors the tools' rules:
// `old_string` must match exactly once unless `replace_all` is set.

export type EditTool = "Edit" | "Write" | "MultiEdit";

export interface EditRequest {
  tool: EditTool;
  /** Absolute path, as Claude sends it. */
  filePath: string;
  input: Readonly<Record<string, unknown>>;
}

export type Proposal =
  { ok: true; text: string } | { ok: false; reason: string };

const EDIT_TOOLS: ReadonlySet<string> = new Set<EditTool>([
  "Edit",
  "Write",
  "MultiEdit",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The edit Claude is asking permission for, from a `PermissionRequest` hook event. */
export function editRequest(event: unknown): EditRequest | null {
  if (!isRecord(event) || event.hook_event_name !== "PermissionRequest")
    return null;
  const { tool_name: tool, tool_input: input } = event;
  if (typeof tool !== "string" || !EDIT_TOOLS.has(tool) || !isRecord(input))
    return null;
  const filePath = input.file_path;
  if (typeof filePath !== "string" || !filePath.startsWith("/")) return null;
  return { tool: tool as EditTool, filePath, input };
}

function countOf(text: string, search: string): number {
  return text.split(search).length - 1;
}

function replaceOnce(text: string, edit: unknown): Proposal {
  if (!isRecord(edit)) return { ok: false, reason: "malformed edit" };
  const { old_string: from, new_string: to, replace_all: all } = edit;
  if (typeof from !== "string" || typeof to !== "string") {
    return { ok: false, reason: "malformed edit" };
  }
  // An empty `old_string` creates a new file.
  if (from === "") {
    return text === ""
      ? { ok: true, text: to }
      : { ok: false, reason: "file already exists" };
  }
  const count = countOf(text, from);
  if (count === 0)
    return { ok: false, reason: "the text to replace isn't in the file" };
  if (count > 1 && all !== true) {
    return { ok: false, reason: "the text to replace appears more than once" };
  }
  // split/join, not String.replace, so `$` in the new text is taken literally.
  if (all === true) return { ok: true, text: text.split(from).join(to) };
  const at = text.indexOf(from);
  return {
    ok: true,
    text: text.slice(0, at) + to + text.slice(at + from.length),
  };
}

/** Applies `request` to `current` (the file's text now; empty for a new file). */
export function propose(request: EditRequest, current: string): Proposal {
  const { tool, input } = request;
  switch (tool) {
    case "Write":
      return typeof input.content === "string"
        ? { ok: true, text: input.content }
        : { ok: false, reason: "malformed Write" };
    case "Edit":
      return replaceOnce(current, input);
    case "MultiEdit": {
      if (!Array.isArray(input.edits))
        return { ok: false, reason: "malformed MultiEdit" };
      let result: Proposal = { ok: true, text: current };
      for (const edit of input.edits) {
        if (!result.ok) break;
        result = replaceOnce(result.text, edit);
      }
      return result;
    }
  }
}
