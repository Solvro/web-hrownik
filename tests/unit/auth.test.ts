import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const origin = "http://localhost:3000";
const credentials = { email: "admin@example.com", password: "test-password" };

function emailAuthRequest(path: string, body: object) {
  return new Request(`${origin}/api/auth/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify(body),
  });
}

describe("email and password authentication", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("BETTER_AUTH_URL", origin);
    vi.stubEnv(
      "BETTER_AUTH_SECRET",
      "test-auth-secret-for-credential-gate-only",
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(["production", "test"])(
    "rejects sign-in in %s mode",
    async (mode) => {
      vi.stubEnv("NODE_ENV", mode);
      const { auth } = await import("@/lib/auth");

      const response = await auth.handler(
        emailAuthRequest("sign-in/email", credentials),
      );

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        code: "EMAIL_PASSWORD_DISABLED",
      });
      expect(response.headers.has("set-cookie")).toBe(false);
    },
  );

  it("rejects public registration in development mode", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const { auth } = await import("@/lib/auth");

    const response = await auth.handler(
      emailAuthRequest("sign-up/email", { ...credentials, name: "Admin" }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: "EMAIL_PASSWORD_SIGN_UP_DISABLED",
    });
    expect(response.headers.has("set-cookie")).toBe(false);
  });
});
