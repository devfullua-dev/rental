import { describe, expect, it } from "vitest";
import { packageName } from "../src/index.ts";

describe("@rental/domain", () => {
  it("експортує ім'я пакета", () => {
    expect(packageName).toBe("@rental/domain");
  });
});
