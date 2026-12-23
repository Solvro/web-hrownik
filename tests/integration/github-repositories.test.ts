import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import { db } from "@/db";
import { projectRepository } from "@/db/schema/github";
import { project } from "@/db/schema/projects";
import {
  claimLegacyRepositoryId,
  handleRepositoryEvent,
  resolveRepo,
} from "@/lib/integrations/github-repositories";

async function reload(id: string) {
  const row = await db.query.projectRepository.findFirst({
    where: eq(projectRepository.id, id),
  });
  if (row === undefined) {
    throw new Error("missing row");
  }
  return row;
}

describe("github repository tracking", () => {
  let projectId = "";
  const suffix = randomUUID().slice(0, 8);
  // Random per run so rows left by earlier runs never match by id.
  const base = Math.floor(Math.random() * 1_000_000_000) + 1_000_000;

  beforeAll(async () => {
    const [created] = await db
      .insert(project)
      .values({ name: "Projekt repo", slug: `repo-track-${suffix}` })
      .returning();
    projectId = created.id;
  });

  async function createRepo(fullName: string, githubRepoId: string) {
    const [row] = await db
      .insert(projectRepository)
      .values({
        projectId,
        githubRepoFullName: `${fullName}-${suffix}`,
        githubRepoId:
          githubRepoId === "0" ? "0" : String(base + Number(githubRepoId)),
      })
      .returning();
    return row;
  }

  it("enforces unique known GitHub IDs even when names differ", async () => {
    const original = await createRepo("org/unique-old", "9901");
    await expect(createRepo("org/unique-new", "9901")).rejects.toMatchObject({
      cause: { code: "23505" },
    });
    expect(await reload(original.id)).toMatchObject({
      githubRepoId: original.githubRepoId,
    });
  });

  it("preserves separate legacy repositories with unknown IDs", async () => {
    const a = await createRepo("org/legacy-a", "0");
    const b = await createRepo("org/legacy-b", "0");
    expect(a.id).not.toBe(b.id);
  });

  it("does not let competing legacy recoveries overwrite a known ID", async () => {
    const row = await createRepo("org/legacy-race", "0");
    const ids = [String(base + 9910), String(base + 9911)];
    const results = await Promise.all(
      ids.map(async (id) => claimLegacyRepositoryId(row.id, id)),
    );
    expect(results.filter((result) => result !== null)).toHaveLength(1);
    const winner = results.find((result) => result !== null);
    const stored = await reload(row.id);
    expect(stored.githubRepoId).toBe(winner?.githubRepoId);
    expect(
      await claimLegacyRepositoryId(row.id, winner?.githubRepoId ?? ""),
    ).toMatchObject({ id: row.id });
  });

  describe("resolveRepo", () => {
    it("finds a repository by id", async () => {
      const row = await createRepo("org/by-id", "1001");
      const found = await resolveRepo({
        id: base + 1001,
        full_name: row.githubRepoFullName,
      });
      expect(found?.id).toBe(row.id);
    });

    it("finds by name and repairs a missing id", async () => {
      const row = await createRepo("org/zero-id", "0");
      const found = await resolveRepo({
        id: base + 5001,
        full_name: row.githubRepoFullName,
      });
      expect(found?.id).toBe(row.id);
      await expect(reload(row.id)).resolves.toMatchObject({
        githubRepoId: String(base + 5001),
      });
    });

    it("renames a row found by id with a stale name", async () => {
      const row = await createRepo("org/old-name", "1003");
      const newName = `org/new-name-${suffix}`;
      const found = await resolveRepo({
        id: base + 1003,
        full_name: newName,
      });
      expect(found?.id).toBe(row.id);
      await expect(reload(row.id)).resolves.toMatchObject({
        githubRepoFullName: newName,
      });
    });

    it("does not match a row with a real id by name", async () => {
      const row = await createRepo("org/reused-name", "1004");
      const found = await resolveRepo({
        id: base + 7777,
        full_name: row.githubRepoFullName,
      });
      expect(found).toBeNull();
      await expect(reload(row.id)).resolves.toMatchObject({
        githubRepoId: row.githubRepoId,
      });
    });

    it("returns undefined for an unknown repository", async () => {
      expect(
        await resolveRepo({ id: base + 9999, full_name: "org/unknown" }),
      ).toBeNull();
    });
  });

  describe("handleRepositoryEvent", () => {
    it("applies a rename", async () => {
      const row = await createRepo("org/to-rename", "2001");
      const full_name = `org/renamed-${suffix}`;
      await handleRepositoryEvent(
        {
          action: "renamed",
          repository: { id: base + 2001, full_name },
        } as never,
        "org",
      );
      const after = await reload(row.id);
      expect(after.githubRepoFullName).toBe(full_name);
      expect(after.githubStatus).toBe("active");
    });

    it("updates a reused name without changing either repository identity", async () => {
      const a = await createRepo("org/collide-a", "2002");
      const b = await createRepo("org/collide-b", "2003");
      await handleRepositoryEvent(
        {
          action: "renamed",
          repository: { id: base + 2002, full_name: b.githubRepoFullName },
        } as never,
        "org",
      );
      await expect(reload(a.id)).resolves.toMatchObject({
        githubRepoFullName: b.githubRepoFullName,
        githubRepoId: a.githubRepoId,
      });
    });

    it("archives, unarchives and deletes", async () => {
      const row = await createRepo("org/lifecycle", "2010");
      const send = async (action: string) =>
        handleRepositoryEvent(
          {
            action,
            repository: { id: base + 2010, full_name: row.githubRepoFullName },
          } as never,
          "org",
        );

      await send("archived");
      let after = await reload(row.id);
      expect(after.githubStatus).toBe("archived");
      expect(after.githubStatusChangedAt).not.toBeNull();

      await send("unarchived");
      await expect(reload(row.id)).resolves.toMatchObject({
        githubStatus: "active",
      });

      await send("deleted");
      await expect(reload(row.id)).resolves.toMatchObject({
        githubStatus: "deleted",
      });
      after = await reload(row.id);
      expect(after.githubStatusChangedAt).not.toBeNull();
    });

    it("marks a transfer outside the org and keeps an in-org one active", async () => {
      const out = await createRepo("org/moved-out", "2020");
      const outName = `elsewhere/moved-out-${suffix}`;
      await handleRepositoryEvent(
        {
          action: "transferred",
          repository: { id: base + 2020, full_name: outName },
        } as never,
        "org",
      );
      const movedOut = await reload(out.id);
      expect(movedOut.githubRepoFullName).toBe(outName);
      expect(movedOut.githubStatus).toBe("transferred");

      const within = await createRepo("org/moved-in", "2021");
      await handleRepositoryEvent(
        {
          action: "transferred",
          repository: {
            id: base + 2021,
            full_name: `org/moved-in-renamed-${suffix}`,
          },
        } as never,
        "org",
      );
      await expect(reload(within.id)).resolves.toMatchObject({
        githubStatus: "active",
      });
    });
  });
});
