import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import MembersPage from "@/app/(app)/members/page";
import { db } from "@/db";
import { accessTarget } from "@/db/schema/access";
import { member } from "@/db/schema/members";
import { getCurrentMember } from "@/lib/current-member";
import * as github from "@/lib/integrations/github";
import * as githubRateLimit from "@/lib/integrations/github-rate-limit";

import { createTestMember, resetAccessTables } from "./access-helpers";
import {
  createMemberWithoutGrants,
  getAdminMemberId,
  resetMembersAndSections,
} from "./helpers";

const { failingExports } = vi.hoisted(() => {
  const CONFIG_READERS = new Set(["isGithubConfigured", "getGithubOrgName"]);
  return {
    failingExports: (original: unknown) =>
      Object.fromEntries(
        Object.entries(original as object).map(([name, value]) => [
          name,
          CONFIG_READERS.has(name) ? value : vi.fn(),
        ]),
      ),
  };
});

vi.mock("@/lib/current-member", () => ({ getCurrentMember: vi.fn() }));

// Every export except the pure config readers is a spy that must stay
// untouched: the members page must not reach GitHub.
vi.mock("@/lib/integrations/github", async (importOriginal) =>
  failingExports(await importOriginal()),
);
vi.mock("@/lib/integrations/github-rate-limit", async (importOriginal) =>
  failingExports(await importOriginal()),
);

function actAs(id: string) {
  vi.mocked(getCurrentMember).mockResolvedValue({ id } as Awaited<
    ReturnType<typeof getCurrentMember>
  >);
}

interface ElementLike {
  type: unknown;
  props: Record<string, unknown>;
}

function findByProp(node: unknown, prop: string): ElementLike | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findByProp(child, prop);
      if (found !== null) {
        return found;
      }
    }
    return null;
  }
  if (typeof node !== "object" || node === null || !("props" in node)) {
    return null;
  }
  const element = node as ElementLike;
  return prop in element.props
    ? element
    : findByProp(element.props.children, prop);
}

async function renderTableProps() {
  const tree = await MembersPage();
  const table = findByProp(tree, "githubWarnings");
  if (table === null) {
    throw new Error("MembersTable not found");
  }
  return table.props;
}

describe("members page GitHub data", () => {
  let ghostId: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    await resetAccessTables();
    await resetMembersAndSections();
    ghostId = await createTestMember("Duch", "active");
    await db
      .update(member)
      .set({ githubUsername: "Ghost" })
      .where(eq(member.id, ghostId));
    await db.insert(accessTarget).values({
      provider: "github",
      kind: "github_org",
      externalId: "solvro",
      label: "solvro",
      metadata: { missingLogins: ["ghost"] },
    });
  });

  it("serves the stored login check without calling GitHub", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("network call"));
    actAs(await getAdminMemberId());

    const props = await renderTableProps();

    expect(props.githubLoginCheck).toEqual({
      invalidIds: [ghostId],
      checkedAt: null,
    });
    expect(props.githubWarnings).toEqual({});
    expect(fetchSpy).not.toHaveBeenCalled();
    const calls = [github, githubRateLimit].flatMap((exported): unknown[] =>
      Object.values(exported).filter(
        (value) => vi.isMockFunction(value) && value.mock.calls.length > 0,
      ),
    );
    expect(calls).toHaveLength(0);
    fetchSpy.mockRestore();
  });

  it("gives viewers without integrations:read no warnings", async () => {
    actAs(await createMemberWithoutGrants());

    const props = await renderTableProps();

    expect(props.githubWarnings).toEqual({});
    expect(props.githubLoginCheck).toEqual({
      invalidIds: [ghostId],
      checkedAt: null,
    });
  });
});
