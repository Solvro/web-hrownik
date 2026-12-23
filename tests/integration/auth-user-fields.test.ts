import { eq } from "drizzle-orm";
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "@/db";
import { user } from "@/db/auth-schema";
import { member } from "@/db/schema/members";
import { auth } from "@/lib/auth";
import { getCurrentMember } from "@/lib/current-member";

import { resetMembersAndSections } from "./helpers";

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("next/headers", () => ({
  headers: async () => {
    await Promise.resolve();
    return request.headers;
  },
}));

const EMAIL = "signed-in@example.com";
const INDEX = 987_654;

/** Creates a user the way the USOS plugin does and signs them in. */
async function signIn(fields: Record<string, unknown> = {}) {
  const context = await auth.$context;
  const created = await context.internalAdapter.createUser({
    email: EMAIL,
    emailVerified: true,
    name: "Jan Kowalski",
    ...fields,
  });
  const session = await context.internalAdapter.createSession(created.id);
  const signature = createHmac("sha256", context.secret)
    .update(session.token)
    .digest("base64");
  request.headers = new Headers({
    cookie: `${context.authCookies.sessionToken.name}=${encodeURIComponent(`${session.token}.${signature}`)}`,
  });
  return created.id;
}

async function findUser(id: string) {
  return db.query.user.findFirst({ where: eq(user.id, id) });
}

describe("user fields that come from USOS", () => {
  beforeEach(async () => {
    await resetMembersAndSections();
    await db.delete(user).where(eq(user.email, EMAIL));
    await db.insert(member).values({
      fullName: "Anna Nowak",
      studentIndex: String(INDEX),
    });
  });

  afterEach(async () => {
    request.headers = new Headers();
    await db.delete(user).where(eq(user.email, EMAIL));
  });

  it("stores the fields on a USOS sign-in and matches the member", async () => {
    const userId = await signIn({ studentNumber: INDEX, usosId: "123" });
    expect(await findUser(userId)).toMatchObject({
      studentNumber: INDEX,
      usosId: "123",
    });
    expect(await getCurrentMember()).toMatchObject({
      fullName: "Anna Nowak",
      userId,
    });
  });

  it("updates the fields when an existing user signs in through USOS", async () => {
    const userId = await signIn();
    const { internalAdapter } = await auth.$context;
    await internalAdapter.updateUser(userId, {
      studentNumber: INDEX,
      usosId: "123",
    });
    expect(await findUser(userId)).toMatchObject({
      studentNumber: INDEX,
      usosId: "123",
    });
  });
});
