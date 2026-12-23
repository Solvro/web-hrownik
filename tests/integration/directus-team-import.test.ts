import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "@/db";
import { member } from "@/db/schema/members";
import { importDirectusTeam } from "@/lib/member-import/directus-team";

import { resetMembersAndSections } from "./helpers";

function row(name: string) {
  return { name, photo: null };
}

async function add(fullName: string) {
  const [created] = await db.insert(member).values({ fullName }).returning();
  return created.id;
}

async function consent(id: string) {
  const found = await db.query.member.findFirst({
    where: eq(member.id, id),
  });
  return found?.showOnWebsite;
}

describe("the Directus team import", () => {
  beforeEach(async () => {
    vi.spyOn(console, "warn").mockImplementation(() => null);
    await resetMembersAndSections();
    await db.update(member).set({ showOnWebsite: false });
  });

  it("grants consent only when asked, and doesn't restore a withdrawn one", async () => {
    const anna = await add("Anna Importowana");
    const borys = await add("Borys Importowany");
    const rows = [row("Anna Importowana"), row("Borys Importowany")];

    await importDirectusTeam(rows, {});
    expect(await consent(anna)).toBe(false);

    await importDirectusTeam(rows, { grantConsent: true });
    expect(await consent(anna)).toBe(true);

    await db
      .update(member)
      .set({ showOnWebsite: false })
      .where(eq(member.id, anna));
    await expect(
      importDirectusTeam(rows, { grantConsent: true }),
    ).rejects.toThrow("--force");
    await importDirectusTeam(rows, {});
    expect(await consent(anna)).toBe(false);
    expect(await consent(borys)).toBe(true);

    await importDirectusTeam(rows, { grantConsent: true, force: true });
    expect(await consent(anna)).toBe(true);
  });

  it("skips a name shared by several members", async () => {
    const first = await add("Jan Powtórzony");
    const second = await add("jan powtorzony");

    await expect(
      importDirectusTeam([row("Jan Powtórzony")], { grantConsent: true }),
    ).resolves.toMatchObject({ ambiguous: 1, matched: 0, updated: 0 });
    expect(await consent(first)).toBe(false);
    expect(await consent(second)).toBe(false);
  });
});
