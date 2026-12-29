import { describe, expect, it } from "vitest";

import { describeError } from "./crashLog";

describe("describeError", () => {
  it("keeps the stack, adding the message when the stack lacks it", () => {
    const err = new TypeError("bad");
    err.stack = "f@app.js:1:2";
    expect(describeError(err)).toBe("TypeError: bad\nf@app.js:1:2");
  });

  it("doesn't repeat a message the stack already starts with", () => {
    const err = new Error("boom");
    err.stack = "Error: boom\n    at f (app.js:1:2)";
    expect(describeError(err)).toBe("Error: boom\n    at f (app.js:1:2)");
  });

  it("uses the message alone without a stack", () => {
    const err = new Error("plain");
    err.stack = undefined;
    expect(describeError(err)).toBe("Error: plain");
  });

  it("describes strings and other values", () => {
    expect(describeError("oops")).toBe("oops");
    expect(describeError({ code: 3 })).toBe('{"code":3}');
    expect(describeError(undefined)).toBe("undefined");
  });
});
