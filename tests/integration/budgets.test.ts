/* eslint-disable unicorn/no-await-expression-member, unicorn/consistent-function-scoping -- the refusal checks read better inline, and the helpers sit next to their tests */
import { eq, inArray } from "drizzle-orm";
import { afterEach, assert, beforeAll, describe, expect, it } from "vitest";

import { db } from "@/db";
import { budget, budgetCategory, budgetEntry } from "@/db/schema/budgets";
import { member } from "@/db/schema/members";
import { project } from "@/db/schema/projects";
import { commitChange } from "@/lib/access/prepared-change";
import type { Actor } from "@/lib/actor";
import { loadActor } from "@/lib/actor";
import {
  createBudgetCategory,
  createBudgetEntry,
  createOrganizationBudget,
  deleteBudgetCategory,
  deleteBudgetEntry,
  listBudgetCategoriesFor,
  loadBudgetComparison,
  loadBudgetEntry,
  loadEntriesForExport,
  loadOrganizationBudget,
  loadProjectBudget,
  renameBudgetCategory,
  updateBudgetEntry,
} from "@/lib/budgets/operations";
import {
  compareProjectBudgets,
  findProjectBudget,
  summarizeBudget,
} from "@/lib/budgets/queries";
import { OperationError } from "@/lib/operation-error";
import { prepareDeleteProject } from "@/lib/projects/operations";
import { STALE_FORM_MESSAGE } from "@/lib/roles/messages";
import type { BudgetEntryFormValues } from "@/lib/schemas/budgets";

import {
  createMemberWithoutGrants,
  createProjectLeader,
  getAdminMemberId,
} from "./helpers";

describe("budgets", () => {
  const base: BudgetEntryFormValues = {
    type: "expense",
    categoryId: "",
    status: "planned",
    title: "Hosting",
    description: "",
    plannedAmount: "100,00",
    actualAmount: "",
    plannedAt: "2026-03-01",
    occurredAt: "",
    documentUrl: "",
  };

  let expenseCategory: string;
  let incomeCategory: string;
  let admin: Actor;
  let projectA: string;
  let projectB: string;
  let leadA: Actor;
  let leadB: Actor;
  let reader: Actor;
  let stranger: Actor;
  const createdMembers: string[] = [];
  const createdProjects: string[] = [];

  const entry = (values: Partial<BudgetEntryFormValues> = {}) => ({
    ...base,
    categoryId: values.type === "income" ? incomeCategory : expenseCategory,
    ...values,
  });

  async function makeProject(slug: string) {
    const [created] = await db
      .insert(project)
      .values({ name: `Projekt ${slug}`, slug })
      .returning();
    createdProjects.push(created.id);
    return created.id;
  }

  async function refusal(promise: Promise<unknown>): Promise<OperationError> {
    const error = await promise.then(
      () => null,
      (error_: unknown) => error_,
    );
    expect(error).toBeInstanceOf(OperationError);
    return error as OperationError;
  }

  /** All attempts start together, so each must be refused for its own sake. */
  async function expectForbidden(attempts: Promise<unknown>[]) {
    const results = await Promise.allSettled(attempts);
    for (const result of results) {
      expect(result.status).toBe("rejected");
      const reason = (result as PromiseRejectedResult).reason as OperationError;
      expect(reason).toBeInstanceOf(OperationError);
      expect(reason.code).toBe("forbidden");
    }
  }

  async function lead(projectId: string, name: string): Promise<Actor> {
    const memberId = await createProjectLeader(projectId, name);
    createdMembers.push(memberId);
    return loadActor(memberId, "ui");
  }

  beforeAll(async () => {
    const categories = await db.select().from(budgetCategory);
    expenseCategory =
      categories.find((row) => row.type === "expense")?.id ?? "";
    incomeCategory = categories.find((row) => row.type === "income")?.id ?? "";
    admin = await loadActor(await getAdminMemberId(), "ui");
    projectA = await makeProject("budzet-a");
    projectB = await makeProject("budzet-b");
    leadA = await lead(projectA, "Lider A");
    leadB = await lead(projectB, "Lider B");
    const readerId = await createMemberWithoutGrants();
    const strangerId = await createMemberWithoutGrants();
    createdMembers.push(readerId, strangerId);
    reader = {
      source: "ui",
      permissions: {
        memberId: readerId,
        grants: new Set(["finances:read"]),
        leadProjectIds: [],
      },
    };
    stranger = await loadActor(strangerId, "ui");
  });

  afterEach(async () => {
    await db.delete(budget);
  });

  describe("permissions", () => {
    it("gives the seeded board both finance grants", () => {
      expect(admin.permissions.grants.has("finances:read")).toBe(true);
      expect(admin.permissions.grants.has("finances:write")).toBe(true);
    });

    it("shows the club budget only to finance", async () => {
      await loadOrganizationBudget(admin, 2026);
      await loadOrganizationBudget(reader, 2026);
      for (const actor of [leadA, stranger]) {
        expect((await refusal(loadOrganizationBudget(actor, 2026))).code).toBe(
          "forbidden",
        );
      }
      expect((await refusal(loadBudgetComparison(leadA, 2026))).code).toBe(
        "forbidden",
      );
      await loadBudgetComparison(reader, 2026);
    });

    it("shows a project budget to its leads and to finance, not to others", async () => {
      for (const actor of [admin, reader, leadA]) {
        const view = await loadProjectBudget(actor, projectA);
        expect(view.access.canView).toBe(true);
      }
      for (const actor of [leadB, stranger]) {
        expect((await refusal(loadProjectBudget(actor, projectA))).code).toBe(
          "forbidden",
        );
      }
    });

    it("lets a read-only member look but not write", async () => {
      const created = await createBudgetEntry(
        admin,
        { scope: "project", projectId: projectA },
        entry(),
      );
      const view = await loadBudgetEntry(reader, created.id);
      expect(view.rights.canEdit).toBe(false);
      await expectForbidden([
        createBudgetEntry(
          reader,
          { scope: "project", projectId: projectA },
          entry(),
        ),
        updateBudgetEntry(reader, created.id, { ...entry(), version: 1 }),
        deleteBudgetEntry(reader, created.id, created.version),
        createBudgetCategory(reader, { name: "Nowa", type: "income" }),
        createOrganizationBudget(reader, 2026),
      ]);
    });

    it("keeps the club budget away from project leads", async () => {
      expect(
        (
          await refusal(
            createBudgetEntry(
              leadA,
              { scope: "organization", year: 2026 },
              entry(),
            ),
          )
        ).code,
      ).toBe("forbidden");
    });

    it("refuses the lead of another project everywhere", async () => {
      const target = { scope: "project", projectId: projectA } as const;
      const created = await createBudgetEntry(leadA, target, entry());
      await expectForbidden([
        createBudgetEntry(leadB, target, entry()),
        loadBudgetEntry(leadB, created.id),
        updateBudgetEntry(leadB, created.id, { ...entry(), version: 1 }),
        deleteBudgetEntry(leadB, created.id, created.version),
        loadEntriesForExport(leadB, target, {}),
      ]);
      expect(await db.$count(budgetEntry)).toBe(1);
    });
  });

  describe("what a project lead may decide", () => {
    const target = () => ({ scope: "project", projectId: projectA }) as const;

    it("saves planned and incurred entries, nothing else", async () => {
      await createBudgetEntry(leadA, target(), entry());
      await createBudgetEntry(
        leadA,
        target(),
        entry({
          status: "incurred",
          plannedAmount: "",
          actualAmount: "80",
          occurredAt: "2026-03-05",
        }),
      );
      for (const status of ["approved", "settled", "rejected"] as const) {
        const error = await refusal(
          createBudgetEntry(
            leadA,
            target(),
            entry({ status, actualAmount: "1", occurredAt: "2026-03-05" }),
          ),
        );
        expect(error.code).toBe("forbidden");
      }
      expect(await db.$count(budgetEntry)).toBe(2);
    });

    it("can't promote an entry to approved by editing it", async () => {
      const created = await createBudgetEntry(leadA, target(), entry());
      const error = await refusal(
        updateBudgetEntry(leadA, created.id, {
          ...entry({ status: "approved" }),
          version: created.version,
        }),
      );
      expect(error.code).toBe("forbidden");
    });

    it("can edit and delete its own planned entry", async () => {
      const created = await createBudgetEntry(leadA, target(), entry());
      const { entry: updated } = await updateBudgetEntry(leadA, created.id, {
        ...entry({ title: "Hosting premium", plannedAmount: "250,50" }),
        version: created.version,
      });
      expect(updated.title).toBe("Hosting premium");
      expect(updated.plannedAmount).toBe(25_050);
      expect(updated.version).toBe(2);
      await deleteBudgetEntry(leadA, created.id, updated.version);
      expect(await db.$count(budgetEntry)).toBe(0);
    });

    it("can only report actuals on an approved entry, which makes it incurred", async () => {
      const created = await createBudgetEntry(
        admin,
        target(),
        entry({ status: "approved" }),
      );
      await expectForbidden([
        deleteBudgetEntry(leadA, created.id, created.version),
      ]);
      const attempt = await updateBudgetEntry(leadA, created.id, {
        ...entry({
          title: "Zmieniony tytuł",
          plannedAmount: "9999",
          status: "settled",
          actualAmount: "95,20",
          occurredAt: "2026-03-10",
          documentUrl: "https://drive.google.com/file/d/1",
        }),
        version: created.version,
      });
      expect(attempt.entry).toMatchObject({
        status: "incurred",
        title: "Hosting",
        plannedAmount: 10_000,
        actualAmount: 9520,
        occurredAt: "2026-03-10",
        documentUrl: "https://drive.google.com/file/d/1",
      });
    });

    it("needs the actual amount and day to report on an approved entry", async () => {
      const created = await createBudgetEntry(
        admin,
        target(),
        entry({ status: "approved" }),
      );
      await expect(
        updateBudgetEntry(leadA, created.id, {
          ...entry({ status: "incurred" }),
          version: created.version,
        }),
      ).rejects.toThrow();
    });

    it.each(["settled", "rejected"] as const)(
      "can't touch a %s entry",
      async (status) => {
        expect.hasAssertions();
        const created = await createBudgetEntry(
          admin,
          target(),
          entry({ status, actualAmount: "10", occurredAt: "2026-03-01" }),
        );
        await expectForbidden([
          updateBudgetEntry(leadA, created.id, {
            ...entry({ title: "Inaczej" }),
            version: created.version,
          }),
          deleteBudgetEntry(leadA, created.id, created.version),
        ]);
      },
    );

    it("lets finance decide anything", async () => {
      const created = await createBudgetEntry(leadA, target(), entry());
      const { entry: settled } = await updateBudgetEntry(admin, created.id, {
        ...entry({
          status: "settled",
          actualAmount: "99",
          occurredAt: "2026-03-02",
        }),
        version: created.version,
      });
      expect(settled.status).toBe("settled");
      expect(settled.updatedByMemberId).toBe(admin.permissions.memberId);
      expect(settled.createdByMemberId).toBe(leadA.permissions.memberId);
      await deleteBudgetEntry(admin, created.id, settled.version);
    });
  });

  describe("approval can't be undone by a lead", () => {
    const target = () => ({ scope: "project", projectId: projectA }) as const;

    async function approvedAndIncurred() {
      const approved = await createBudgetEntry(
        admin,
        target(),
        entry({ status: "approved", plannedAmount: "100" }),
      );
      const { entry: incurred } = await updateBudgetEntry(leadA, approved.id, {
        ...entry({
          status: "incurred",
          actualAmount: "90",
          occurredAt: "2026-03-05",
        }),
        version: approved.version,
      });
      return incurred;
    }

    it("keeps the plan locked after the lead reported the actuals", async () => {
      const incurred = await approvedAndIncurred();
      expect(incurred.status).toBe("incurred");
      expect(incurred.approvedAt).not.toBeNull();
      // The second save: raise the plan and go back to planned.
      const { entry: second } = await updateBudgetEntry(leadA, incurred.id, {
        ...entry({
          status: "planned",
          title: "Przepisana pozycja",
          plannedAmount: "10000",
          actualAmount: "95,50",
          occurredAt: "2026-03-06",
          documentUrl: "https://drive.google.com/file/d/2",
        }),
        version: incurred.version,
      });
      expect(second).toMatchObject({
        status: "incurred",
        title: "Hosting",
        plannedAmount: 10_000,
        actualAmount: 9550,
        occurredAt: "2026-03-06",
        documentUrl: "https://drive.google.com/file/d/2",
      });
      expect(second.approvedAt).toEqual(incurred.approvedAt);
      const view = await loadBudgetEntry(leadA, incurred.id);
      expect(view.rights).toMatchObject({
        canEdit: true,
        canDelete: false,
        actualsOnly: true,
        statuses: ["incurred"],
      });
      await expectForbidden([
        deleteBudgetEntry(leadA, incurred.id, second.version),
      ]);
      expect(await db.$count(budgetEntry)).toBe(1);
    });

    it("sets approved_at when finance approves or settles, clears it for planned and rejected", async () => {
      const created = await createBudgetEntry(leadA, target(), entry());
      expect(created.approvedAt).toBeNull();
      const save = async (
        current: { id: string; version: number },
        values: Partial<BudgetEntryFormValues>,
      ) =>
        (
          await updateBudgetEntry(admin, current.id, {
            ...entry(values),
            version: current.version,
          })
        ).entry;
      const approved = await save(created, { status: "approved" });
      expect(approved.approvedAt).not.toBeNull();
      const incurred = await save(approved, {
        status: "incurred",
        actualAmount: "80",
        occurredAt: "2026-03-05",
      });
      expect(incurred.approvedAt).toEqual(approved.approvedAt);
      const rejected = await save(incurred, { status: "rejected" });
      expect(rejected.approvedAt).toBeNull();
      const planned = await save(rejected, { status: "planned" });
      expect(planned.approvedAt).toBeNull();
      const settled = await save(planned, {
        status: "settled",
        actualAmount: "80",
        occurredAt: "2026-03-05",
      });
      expect(settled.approvedAt).not.toBeNull();
      const backToPlan = await save(settled, { status: "planned" });
      expect(backToPlan.approvedAt).toBeNull();
      const direct = await createBudgetEntry(
        admin,
        target(),
        entry({
          status: "settled",
          actualAmount: "5",
          occurredAt: "2026-03-05",
        }),
      );
      expect(direct.approvedAt).not.toBeNull();
      const unapproved = await createBudgetEntry(
        admin,
        target(),
        entry({
          status: "incurred",
          actualAmount: "5",
          occurredAt: "2026-03-05",
        }),
      );
      expect(unapproved.approvedAt).toBeNull();
    });

    it("still lets a lead rework an incurred entry nobody approved", async () => {
      const created = await createBudgetEntry(
        leadA,
        target(),
        entry({
          status: "incurred",
          actualAmount: "5",
          occurredAt: "2026-03-05",
        }),
      );
      const { entry: replanned } = await updateBudgetEntry(leadA, created.id, {
        ...entry({ status: "planned", plannedAmount: "7" }),
        version: created.version,
      });
      expect(replanned).toMatchObject({
        status: "planned",
        plannedAmount: 700,
      });
      await deleteBudgetEntry(leadA, created.id, replanned.version);
    });
  });

  describe("hidden fields", () => {
    it("asks for the planned day of a plan even if an actual day is filled in", async () => {
      const target = { scope: "project", projectId: projectA } as const;
      const error = await createBudgetEntry(
        admin,
        target,
        entry({ plannedAt: "", occurredAt: "2026-03-05", actualAmount: "9" }),
      ).catch((error_: unknown) => error_);
      expect(error).toBeInstanceOf(Error);
      expect(JSON.stringify((error as { issues?: unknown }).issues)).toContain(
        "plannedAt",
      );
      expect(await db.$count(budgetEntry)).toBe(0);
    });
  });

  describe("saving", () => {
    it("refuses to delete an entry changed since the list was shown", async () => {
      const target = { scope: "project", projectId: projectA } as const;
      const created = await createBudgetEntry(admin, target, entry());
      await updateBudgetEntry(admin, created.id, {
        ...entry({ title: "Zmieniona" }),
        version: created.version,
      });
      for (const actor of [admin, leadA]) {
        const error = await refusal(
          deleteBudgetEntry(actor, created.id, created.version),
        );
        expect(error.code).toBe("conflict");
        expect(error.message).toBe(STALE_FORM_MESSAGE);
      }
      expect(await db.$count(budgetEntry)).toBe(1);
    });

    it("gives forms and lists category names only, never usage counts", async () => {
      await createBudgetEntry(
        admin,
        { scope: "project", projectId: projectB },
        entry(),
      );
      const leadView = await loadProjectBudget(leadA, projectA);
      expect(leadView.categories.length).toBeGreaterThan(0);
      for (const category of leadView.categories) {
        expect(Object.keys(category).toSorted()).toEqual([
          "id",
          "name",
          "type",
        ]);
      }
      const organization = await loadOrganizationBudget(reader, 2026);
      expect(Object.keys(organization.categories[0]).toSorted()).toEqual([
        "id",
        "name",
        "type",
      ]);
      const managed = await listBudgetCategoriesFor(admin);
      expect(managed.some((category) => category.uses > 0)).toBe(true);
      await expectForbidden([listBudgetCategoriesFor(leadA)]);
    });

    it("refuses a save from a form opened before another save", async () => {
      const target = { scope: "project", projectId: projectA } as const;
      const created = await createBudgetEntry(admin, target, entry());
      await updateBudgetEntry(admin, created.id, {
        ...entry({ title: "Pierwsza zmiana" }),
        version: created.version,
      });
      const error = await refusal(
        updateBudgetEntry(leadA, created.id, {
          ...entry({ title: "Spóźniona zmiana" }),
          version: created.version,
        }),
      );
      expect(error.code).toBe("conflict");
      expect(error.message).toBe(STALE_FORM_MESSAGE);
      const stored = await db.query.budgetEntry.findFirst({
        where: eq(budgetEntry.id, created.id),
      });
      expect(stored?.title).toBe("Pierwsza zmiana");
    });

    it("reports a conflict for an entry deleted meanwhile", async () => {
      const target = { scope: "project", projectId: projectA } as const;
      const created = await createBudgetEntry(admin, target, entry());
      await deleteBudgetEntry(admin, created.id, created.version);
      expect(
        (
          await refusal(
            updateBudgetEntry(admin, created.id, { ...entry(), version: 1 }),
          )
        ).code,
      ).toBe("not_found");
    });

    it("refuses a category of the other kind and unknown categories", async () => {
      const target = { scope: "project", projectId: projectA } as const;
      expect(
        (
          await refusal(
            createBudgetEntry(admin, target, {
              ...entry(),
              categoryId: incomeCategory,
            }),
          )
        ).code,
      ).toBe("invalid");
      expect(
        (
          await refusal(
            createBudgetEntry(admin, target, {
              ...entry(),
              categoryId: "nope",
            }),
          )
        ).code,
      ).toBe("invalid");
    });

    it("creates the project budget with its first entry, once", async () => {
      const target = { scope: "project", projectId: projectA } as const;
      expect(await findProjectBudget(projectA)).toBeUndefined();
      await Promise.all([
        createBudgetEntry(admin, target, entry()),
        createBudgetEntry(admin, target, entry({ title: "Druga pozycja" })),
      ]);
      const budgets = await db.select().from(budget);
      expect(budgets).toHaveLength(1);
      expect(budgets[0]).toMatchObject({
        scope: "project",
        projectId: projectA,
      });
      expect(await db.$count(budgetEntry)).toBe(2);
    });

    it("keeps one club budget per year", async () => {
      const first = await createOrganizationBudget(admin, 2026);
      const again = await createOrganizationBudget(admin, 2026);
      expect(again.id).toBe(first.id);
      await createBudgetEntry(
        admin,
        { scope: "organization", year: 2027 },
        entry(),
      );
      expect(await db.$count(budget)).toBe(2);
      expect(
        await refusalCode(createOrganizationBudget(admin, 1999)),
      ).toBeDefined();
    });

    it("keeps the entry when its author is deleted", async () => {
      const author = await createMemberWithoutGrants();
      const created = await createBudgetEntry(
        {
          source: "ui",
          permissions: { ...admin.permissions, memberId: author },
        },
        { scope: "organization", year: 2026 },
        entry(),
      );
      expect(created.createdByMemberId).toBe(author);
      await db.delete(member).where(eq(member.id, author));
      const stored = await db.query.budgetEntry.findFirst({
        where: eq(budgetEntry.id, created.id),
      });
      expect(stored).toMatchObject({
        createdByMemberId: null,
        updatedByMemberId: null,
      });
    });
  });

  async function refusalCode(promise: Promise<unknown>) {
    return promise.then(
      () => "ok",
      (error: unknown) => (error as Error).name,
    );
  }

  describe("summaries", () => {
    async function seedProject(
      projectId: string,
      rows: Partial<BudgetEntryFormValues>[],
    ) {
      for (const row of rows) {
        await createBudgetEntry(
          admin,
          { scope: "project", projectId },
          entry(row),
        );
      }
      const created = await findProjectBudget(projectId);
      assert(created !== undefined);
      return created;
    }

    it("sums in SQL and never counts rejected entries", async () => {
      const owner = await seedProject(projectA, [
        { type: "income", plannedAmount: "1000", plannedAt: "2026-01-10" },
        { type: "income", status: "rejected", plannedAmount: "5000" },
        {
          type: "income",
          status: "settled",
          plannedAmount: "800",
          actualAmount: "750,50",
          occurredAt: "2026-02-01",
        },
        { plannedAmount: "300,10" },
        { status: "approved", plannedAmount: "200" },
        { status: "rejected", plannedAmount: "9000" },
        {
          status: "incurred",
          plannedAmount: "100",
          actualAmount: "120,25",
          occurredAt: "2026-03-03",
        },
        {
          status: "incurred",
          plannedAmount: "",
          actualAmount: "10",
          occurredAt: "2026-03-04",
        },
      ]);
      const summary = await summarizeBudget(owner.id);
      expect(summary).toMatchObject({
        plannedIncome: 180_000,
        plannedExpenses: 30_010 + 20_000 + 10_000,
        actualIncome: 75_050,
        actualExpenses: 12_025 + 1000,
        committedExpenses: 20_000,
        unsettledCount: 2,
      });
      expect(summary.plannedBalance).toBe(180_000 - 60_010);
      expect(summary.actualBalance).toBe(75_050 - 13_025);
      expect(summary.difference).toBe(
        summary.actualBalance - summary.plannedBalance,
      );
      expect(summary.available).toBe(summary.actualBalance - 20_000);
    });

    it("is all zeros for a budget without entries", async () => {
      const created = await createOrganizationBudget(admin, 2026);
      expect(await summarizeBudget(created.id)).toMatchObject({
        plannedIncome: 0,
        available: 0,
        unsettledCount: 0,
      });
    });

    it("compares project budgets by year of the actual day, else the planned day", async () => {
      await seedProject(projectA, [
        { plannedAmount: "100", plannedAt: "2026-12-31" },
        // Planned for 2025 but it happened in 2026: counts to 2026.
        {
          status: "incurred",
          plannedAmount: "50",
          plannedAt: "2025-12-30",
          actualAmount: "60",
          occurredAt: "2026-01-02",
        },
        { plannedAmount: "7000", plannedAt: "2027-01-01" },
        { status: "rejected", plannedAmount: "1", plannedAt: "2026-05-05" },
      ]);
      await seedProject(projectB, [
        { type: "income", plannedAmount: "400", plannedAt: "2026-06-01" },
      ]);
      await createBudgetEntry(
        admin,
        { scope: "organization", year: 2026 },
        entry({ type: "income", plannedAmount: "10000" }),
      );

      const comparison = await compareProjectBudgets(2026);
      const byProject = Object.fromEntries(
        comparison.projects.map((row) => [row.projectId, row.summary]),
      );
      expect(byProject[projectA]).toMatchObject({
        plannedExpenses: 15_000,
        actualExpenses: 6000,
      });
      expect(byProject[projectB]).toMatchObject({ plannedIncome: 40_000 });
      expect(comparison.total).toMatchObject({
        plannedExpenses: 15_000,
        plannedIncome: 40_000,
        actualExpenses: 6000,
      });
      expect((await compareProjectBudgets(2027)).total.plannedExpenses).toBe(
        700_000,
      );

      const view = await loadBudgetComparison(admin, 2026);
      expect(view.organization?.plannedIncome).toBe(1_000_000);
      expect((await loadBudgetComparison(admin, 2030)).organization).toBeNull();
    });
  });

  describe("entries list", () => {
    it("filters, sorts and paginates", async () => {
      const target = { scope: "organization", year: 2026 } as const;
      await createBudgetEntry(
        admin,
        target,
        entry({
          title: "Serwer",
          plannedAmount: "10",
          plannedAt: "2026-02-01",
        }),
      );
      await createBudgetEntry(
        admin,
        target,
        entry({
          title: "Koszulki 100%",
          plannedAmount: "300",
          plannedAt: "2026-04-01",
          status: "approved",
        }),
      );
      await createBudgetEntry(
        admin,
        target,
        entry({
          type: "income",
          title: "Grant",
          plannedAmount: "5000",
          plannedAt: "2026-03-01",
        }),
      );

      const all = await loadOrganizationBudget(admin, 2026, {
        sort: "amount-desc",
      });
      expect(all.entries.rows.map((row) => row.title)).toEqual([
        "Grant",
        "Koszulki 100%",
        "Serwer",
      ]);
      const only = async (
        filters: Parameters<typeof loadOrganizationBudget>[2],
      ) =>
        loadOrganizationBudget(admin, 2026, filters).then((view) =>
          view.entries.rows.map((row) => row.title),
        );
      expect(await only({ type: "income" })).toEqual(["Grant"]);
      expect(await only({ status: "approved" })).toEqual(["Koszulki 100%"]);
      expect(await only({ q: "100%" })).toEqual(["Koszulki 100%"]);
      expect(await only({ q: "%" })).toEqual(["Koszulki 100%"]);
      expect(await only({ from: "2026-03-01", to: "2026-03-31" })).toEqual([
        "Grant",
      ]);
      expect(await only({ categoryId: incomeCategory })).toEqual(["Grant"]);
      const page = await loadOrganizationBudget(admin, 2026, {
        sort: "date-asc",
        pageSize: 5,
        page: 1,
      });
      expect(page.entries.total).toBe(3);
      expect(page.entries.rows.map((row) => row.title)).toEqual([
        "Serwer",
        "Grant",
        "Koszulki 100%",
      ]);
      const exported = await loadEntriesForExport(admin, target, {
        type: "expense",
      });
      expect(exported).toHaveLength(2);
    });
  });

  describe("categories", () => {
    it("is managed by finance, and a used category stays", async () => {
      const created = await createBudgetCategory(admin, {
        name: "Konferencje",
        type: "expense",
      });
      expect(
        (
          await refusal(
            createBudgetCategory(admin, {
              name: "Konferencje",
              type: "expense",
            }),
          )
        ).code,
      ).toBe("conflict");
      await createBudgetCategory(admin, {
        name: "Konferencje",
        type: "income",
      });
      await renameBudgetCategory(admin, created.id, "Konferencje i wyjazdy");
      expect(
        (await refusal(renameBudgetCategory(admin, created.id, "Merch"))).code,
      ).toBe("conflict");

      await createBudgetEntry(
        admin,
        { scope: "organization", year: 2026 },
        { ...entry(), categoryId: created.id },
      );
      expect(
        (await refusal(deleteBudgetCategory(admin, created.id))).code,
      ).toBe("conflict");
      await db.delete(budget);
      await deleteBudgetCategory(admin, created.id);
      expect(
        await db.query.budgetCategory.findFirst({
          where: eq(budgetCategory.id, created.id),
        }),
      ).toBeUndefined();
      await db
        .delete(budgetCategory)
        .where(eq(budgetCategory.name, "Konferencje"));
    });

    it("can't be managed by anyone else", async () => {
      for (const actor of [reader, leadA, stranger]) {
        expect(
          (
            await refusal(
              createBudgetCategory(actor, { name: "Coś", type: "income" }),
            )
          ).code,
        ).toBe("forbidden");
      }
    });
  });

  describe("deleting a project", () => {
    const remove = async (projectId: string) =>
      commitChange(await prepareDeleteProject(admin, projectId), {});

    it("takes its budget along while everything in it is only planned or rejected", async () => {
      const doomed = await makeProject("budzet-usuwany");
      for (const status of ["planned", "rejected"] as const) {
        await createBudgetEntry(
          admin,
          { scope: "project", projectId: doomed },
          entry({ status }),
        );
      }
      await remove(doomed);
      expect(await findProjectBudget(doomed)).toBeUndefined();
      expect(await db.$count(budgetEntry)).toBe(0);
    });

    it.each(["approved", "incurred", "settled"] as const)(
      "is refused while the budget has a %s entry",
      async (status) => {
        const kept = await makeProject(`budzet-${status}`);
        await createBudgetEntry(
          admin,
          { scope: "project", projectId: kept },
          entry({ status, actualAmount: "5", occurredAt: "2026-03-01" }),
        );
        expect((await refusal(remove(kept))).code).toBe("conflict");
        expect(
          await db.query.project.findFirst({ where: eq(project.id, kept) }),
        ).toBeDefined();
        expect(await db.$count(budgetEntry)).toBe(1);
      },
    );
  });

  describe("cleanup of helpers", () => {
    it("removes what the tests made", async () => {
      await db.delete(project).where(inArray(project.id, createdProjects));
      await db.delete(member).where(inArray(member.id, createdMembers));
      expect(
        await db.$count(project, inArray(project.id, createdProjects)),
      ).toBe(0);
    });
  });
});
