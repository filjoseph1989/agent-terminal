// Turns Claude Code hook events (forwarded by `src-tauri/src/hook.rs`) into what the UI
// needs. Field names follow code.claude.com/docs/en/hooks; unknown events are ignored.

export type AgentSignal =
  | { kind: "working" }
  | { kind: "idle" }
  /** Claude is waiting for the user, e.g. to approve a tool call. */
  | { kind: "needsInput"; reason: string };

function field(event: unknown, name: string): string | undefined {
  if (typeof event !== "object" || event === null) return undefined;
  const value = (event as Record<string, unknown>)[name];
  return typeof value === "string" ? value : undefined;
}

/** The hook's event name, e.g. `PermissionRequest`. */
export function hookName(event: unknown): string | undefined {
  return field(event, "hook_event_name");
}

export function agentSignal(event: unknown): AgentSignal | null {
  switch (field(event, "hook_event_name")) {
    case "UserPromptSubmit":
      return { kind: "working" };
    case "Stop":
      return { kind: "idle" };
    case "PermissionRequest": {
      const tool = field(event, "tool_name");
      return {
        kind: "needsInput",
        reason: tool ? `Allow ${tool}?` : "Permission needed",
      };
    }
    case "Notification":
      return field(event, "notification_type") === "permission_prompt"
        ? {
            kind: "needsInput",
            reason: field(event, "message") ?? "Permission needed",
          }
        : null;
    default:
      return null;
  }
}
