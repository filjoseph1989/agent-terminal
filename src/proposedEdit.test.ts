import { describe, expect, it } from "vitest";

import { editRequest, propose, type EditRequest } from "./proposedEdit";

const edit = (
  input: Record<string, unknown>,
  tool: EditRequest["tool"] = "Edit",
) => ({
  tool,
  filePath: "/repo/a.txt",
  input,
});

describe("editRequest", () => {
  it("reads edit permission requests", () => {
    const event = {
      hook_event_name: "PermissionRequest",
      tool_name: "Edit",
      tool_input: {
        file_path: "/repo/a.txt",
        old_string: "a",
        new_string: "b",
      },
    };
    expect(editRequest(event)).toMatchObject({
      tool: "Edit",
      filePath: "/repo/a.txt",
    });
  });

  it("ignores other tools, events and relative paths", () => {
    const base = {
      hook_event_name: "PermissionRequest",
      tool_input: { file_path: "/x" },
    };
    expect(editRequest({ ...base, tool_name: "Bash" })).toBeNull();
    expect(
      editRequest({
        ...base,
        tool_name: "Edit",
        hook_event_name: "PreToolUse",
      }),
    ).toBeNull();
    expect(
      editRequest({
        ...base,
        tool_name: "Write",
        tool_input: { file_path: "rel.txt" },
      }),
    ).toBeNull();
    expect(editRequest(null)).toBeNull();
  });
});

describe("propose", () => {
  it("replaces a unique match", () => {
    expect(
      propose(edit({ old_string: "two", new_string: "2" }), "one two three"),
    ).toEqual({
      ok: true,
      text: "one 2 three",
    });
  });

  it("takes `$` in the new text literally", () => {
    expect(
      propose(edit({ old_string: "x", new_string: "$&$1" }), "a x b"),
    ).toEqual({
      ok: true,
      text: "a $&$1 b",
    });
  });

  it("refuses missing or ambiguous matches unless replace_all", () => {
    expect(propose(edit({ old_string: "zz", new_string: "" }), "abc").ok).toBe(
      false,
    );
    expect(propose(edit({ old_string: "a", new_string: "b" }), "a a").ok).toBe(
      false,
    );
    expect(
      propose(
        edit({ old_string: "a", new_string: "b", replace_all: true }),
        "a a",
      ),
    ).toEqual({ ok: true, text: "b b" });
  });

  it("creates a file from an empty old_string", () => {
    expect(propose(edit({ old_string: "", new_string: "new" }), "")).toEqual({
      ok: true,
      text: "new",
    });
  });

  it("writes whole files", () => {
    expect(
      propose(
        edit({ file_path: "/repo/a.txt", content: "all new" }, "Write"),
        "old",
      ),
    ).toEqual({ ok: true, text: "all new" });
  });

  it("applies MultiEdit edits in order and stops at the first failure", () => {
    const edits = [
      { old_string: "a", new_string: "b" },
      { old_string: "b c", new_string: "done" },
    ];
    expect(propose(edit({ edits }, "MultiEdit"), "a c")).toEqual({
      ok: true,
      text: "done",
    });
    expect(
      propose(
        edit({ edits: [{ old_string: "q", new_string: "" }] }, "MultiEdit"),
        "a",
      ).ok,
    ).toBe(false);
  });
});
