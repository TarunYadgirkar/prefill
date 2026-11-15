import { describe, expect, it } from "vitest";
import { isSecret, looksLikeSecret } from "./secrets";

describe("telling a secret from an ordinary answer", () => {
  it("catches SSNs and card numbers by their shape", () => {
    expect(looksLikeSecret("123-45-6789")).toBe(true);
    expect(looksLikeSecret("123 45 6789")).toBe(true);
    expect(looksLikeSecret(" 123456789 ")).toBe(true);
    expect(looksLikeSecret("4111-1111-1111-1111")).toBe(true);
  });

  it("leaves phone numbers, ZIP+4, student IDs and years alone", () => {
    for (const value of ["925-786-5697", "94582-1234", "3039912345", "2028", "4111 1111 1111 1112", "Spring 2028"]) {
      expect(looksLikeSecret(value)).toBe(false);
    }
  });

  it("catches a sensitive question whatever the answer", () => {
    expect(isSecret("Last 4 of your SSN", "6789")).toBe(true);
    expect(isSecret("Create a password", "hunter2")).toBe(true);
    expect(isSecret("Why this company?", "I like robots")).toBe(false);
    expect(isSecret("Date of birth", "2008-07-04")).toBe(false);
    expect(isSecret("Date of birth and SSN", "2008-07-04")).toBe(true);
  });
});
