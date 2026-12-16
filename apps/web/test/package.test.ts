import { describe, expect, it } from "vitest";
import { packageName } from "../src/index.ts";

describe("@rental/web", () => {
  it("експортує ім'я пакета", () => {
    expect(packageName).toBe("@rental/web");
  });
});
