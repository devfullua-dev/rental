import { describe, expect, it } from "vitest";
import { packageName } from "../src/index.ts";

describe("@rental/contracts", () => {
  it("експортує ім'я пакета", () => {
    expect(packageName).toBe("@rental/contracts");
  });
});
