import { describe, expect, it } from "vitest";
import { packageName } from "../src/index.ts";

describe("@rental/api", () => {
  it("експортує ім'я пакета", () => {
    expect(packageName).toBe("@rental/api");
  });
});
