import { describe, expect, it } from "vitest";
import { packageName } from "../src/index.ts";

describe("@rental/db", () => {
  it("експортує ім'я пакета", () => {
    expect(packageName).toBe("@rental/db");
  });
});
