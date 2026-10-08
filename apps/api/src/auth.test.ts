import { describe, expect, test } from "bun:test";
import { createAuth, normalizeEmail, normalizeName, OTP_POLICY, hashOtp } from "./auth";
import { validateLegacyEnrollment, accountRouteMethod } from "./account";

describe("passwordless identity boundaries", () => {
  test("normalizes email but never accepts synthetic delivery addresses", () => {
    expect(normalizeEmail("  Owner@Example.COM  ")).toBe("owner@example.com");
    for (const email of ["x@accounts.invalid", "x@y.invalid", "x@localhost", "x@example.com\nBcc:y@example.com", ""]) expect(normalizeEmail(email)).toBeNull();
  });
  test("requires explicit Unicode names of two to eighty code points", () => {
    expect(normalizeName("  İpek  Yılmaz ")).toBe("İpek Yılmaz");
    expect(normalizeName("李雷")).toBe("李雷");
    expect(normalizeName("x")).toBeNull();
    expect(normalizeName("x".repeat(81))).toBeNull();
    expect(normalizeName("name\u0000here")).toBeNull();
  });
  test("freezes hashed rotated six digit OTP policy", async () => {
    expect(OTP_POLICY).toEqual({ otpLength: 6, expiresIn: 300, allowedAttempts: 3, storeOTP: "hashed", resendStrategy: "rotate" });
    expect(await hashOtp("123456")).toBe("jZae727K08KaOmKSgOaGzww_XVqGr_PKEgIMkjrcbJI");
    expect(await hashOtp("123456")).not.toBe("123456");
  });
  test("legacy enrollment cannot claim an arbitrary username without fresh password and explicit real email/name", () => {
    expect(validateLegacyEnrollment({ username: "owner", password: "proof-only", email: "new@example.com", name: "İpek" })).toEqual({ username: "owner", password: "proof-only", email: "new@example.com", name: "İpek" });
    expect(validateLegacyEnrollment({ username: "owner", email: "new@example.com", name: "İpek" })).toBeNull();
    expect(validateLegacyEnrollment({ username: "owner", password: "proof-only", email: "owner@accounts.invalid", name: "İpek" })).toBeNull();
  });
  test("does not expose normal password endpoints through account routes", () => {
    expect(accountRouteMethod("/api/account/legacy/request")).toBe("POST");
    expect(accountRouteMethod("/api/auth/sign-in/username")).toBeNull();
    expect(accountRouteMethod("/api/register")).toBeNull();
  });
  test("requires a sufficiently strong BetterAuth secret before database access", () => {
    expect(() => createAuth({} as Parameters<typeof createAuth>[0], "https://example.com", "short")).toThrow("BETTER_AUTH_SECRET");
  });
});
