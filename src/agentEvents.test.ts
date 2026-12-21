import { describe, expect, it } from "vitest";

import { agentSignal } from "./agentEvents";

describe("agentSignal", () => {
  it("tracks working and idle", () => {
    expect(
      agentSignal({ hook_event_name: "UserPromptSubmit", prompt: "hi" }),
    ).toEqual({
      kind: "working",
    });
    expect(agentSignal({ hook_event_name: "Stop" })).toEqual({ kind: "idle" });
  });

  it("asks for input on permission requests", () => {
    expect(
      agentSignal({ hook_event_name: "PermissionRequest", tool_name: "Bash" }),
    ).toEqual({
      kind: "needsInput",
      reason: "Allow Bash?",
    });
    expect(
      agentSignal({
        hook_event_name: "Notification",
        notification_type: "permission_prompt",
        message: "Claude needs your permission",
      }),
    ).toEqual({ kind: "needsInput", reason: "Claude needs your permission" });
  });

  it("ignores other notifications and unknown input", () => {
    expect(
      agentSignal({
        hook_event_name: "Notification",
        notification_type: "idle_prompt",
      }),
    ).toBeNull();
    expect(agentSignal({ hook_event_name: "SomethingNew" })).toBeNull();
    expect(agentSignal("nope")).toBeNull();
    expect(agentSignal(null)).toBeNull();
  });
});
