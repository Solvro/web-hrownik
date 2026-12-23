import { describe, expect, it } from "vitest";

import { entriesToCsv } from "@/lib/budgets/export";
import {
  budgetEntryStatuses,
  creatableStatuses,
  entryRights,
  entryYear,
} from "@/lib/budgets/rules";
import { csvCell, neutralizeSpreadsheetFormula, toCsv } from "@/lib/csv";
import { budgetEntryFormSchema } from "@/lib/schemas/budgets";

const finance = { finance: true, lead: false };
const lead = { finance: false, lead: true };
const stranger = { finance: false, lead: false };

describe("entryRights", () => {
  it("lets finance do everything with every status", () => {
    for (const status of budgetEntryStatuses) {
      expect(entryRights(finance, status)).toEqual({
        canEdit: true,
        canDelete: true,
        actualsOnly: false,
        statuses: [...budgetEntryStatuses],
      });
    }
  });

  it("lets a lead edit and delete planned and incurred entries", () => {
    for (const status of ["planned", "incurred"] as const) {
      expect(entryRights(lead, status)).toEqual({
        canEdit: true,
        canDelete: true,
        actualsOnly: false,
        statuses: ["planned", "incurred"],
      });
    }
  });

  it("only lets a lead report actuals on an approved entry", () => {
    expect(entryRights(lead, "approved")).toEqual({
      canEdit: true,
      canDelete: false,
      actualsOnly: true,
      statuses: ["incurred"],
    });
  });

  it("locks settled and rejected entries for a lead", () => {
    for (const status of ["settled", "rejected"] as const) {
      expect(entryRights(lead, status).canEdit).toBe(false);
      expect(entryRights(lead, status).canDelete).toBe(false);
    }
  });

  it("gives nothing to everybody else", () => {
    for (const status of budgetEntryStatuses) {
      expect(entryRights(stranger, status).canEdit).toBe(false);
      expect(entryRights(stranger, status).canDelete).toBe(false);
    }
    expect(creatableStatuses(stranger)).toEqual([]);
    expect(creatableStatuses(lead)).toEqual(["planned", "incurred"]);
  });
});

describe("entryYear", () => {
  it("counts to the day it happened, else the planned day", () => {
    expect(
      entryYear({ occurredAt: "2026-01-02", plannedAt: "2025-12-30" }),
    ).toBe(2026);
    expect(entryYear({ occurredAt: null, plannedAt: "2025-12-30" })).toBe(2025);
    expect(entryYear({ occurredAt: null, plannedAt: null })).toBeNull();
  });
});

const valid = {
  type: "expense",
  categoryId: "c",
  status: "planned",
  title: "Hosting",
  description: "",
  plannedAmount: "100,00",
  actualAmount: "",
  plannedAt: "2026-03-01",
  occurredAt: "",
  documentUrl: "",
} as const;

describe("budgetEntryFormSchema", () => {
  it("accepts a plan", () => {
    expect(budgetEntryFormSchema.safeParse(valid).success).toBe(true);
  });

  it("wants a planned amount and day for a plan", () => {
    const result = budgetEntryFormSchema.safeParse({
      ...valid,
      plannedAmount: "",
      plannedAt: "",
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path[0])).toEqual([
      "plannedAmount",
      "plannedAt",
    ]);
  });

  it("wants the real amount and day for incurred and settled entries", () => {
    for (const status of ["incurred", "settled"] as const) {
      const result = budgetEntryFormSchema.safeParse({ ...valid, status });
      expect(result.error?.issues.map((issue) => issue.path[0])).toEqual([
        "actualAmount",
        "occurredAt",
      ]);
    }
    expect(
      budgetEntryFormSchema.safeParse({
        ...valid,
        status: "incurred",
        plannedAmount: "",
        actualAmount: "12,50",
        plannedAt: "",
        occurredAt: "2026-03-02",
      }).success,
    ).toBe(true);
  });

  it("refuses zero, negative and unreadable amounts", () => {
    for (const plannedAmount of ["0", "-1", "dużo", "1,234,5"]) {
      expect(
        budgetEntryFormSchema.safeParse({ ...valid, plannedAmount }).success,
      ).toBe(false);
    }
  });

  it("only takes https links", () => {
    for (const documentUrl of [
      "http://a.pl/f",
      "javascript:alert(1)",
      "faktura",
    ]) {
      expect(
        budgetEntryFormSchema.safeParse({ ...valid, documentUrl }).success,
      ).toBe(false);
    }
    expect(
      budgetEntryFormSchema.safeParse({
        ...valid,
        documentUrl: "https://drive.google.com/file/d/1",
      }).success,
    ).toBe(true);
  });
});

describe("csv export", () => {
  it("neutralizes cells a spreadsheet would run as formulas", () => {
    for (const cell of ["=1+1", "+1", "-1", "@SUM(A1)", "\tx", "\rx"]) {
      expect(neutralizeSpreadsheetFormula(cell)).toBe(`'${cell}`);
    }
    expect(neutralizeSpreadsheetFormula("Hosting")).toBe("Hosting");
    expect(neutralizeSpreadsheetFormula("12,50")).toBe("12,50");
  });

  it("quotes delimiters, quotes and line breaks", () => {
    expect(csvCell("a;b", ";")).toBe('"a;b"');
    expect(csvCell('say "hi"', ";")).toBe('"say ""hi"""');
    expect(csvCell("a\nb", ";")).toBe('"a\nb"');
    expect(toCsv([["a", "b,c"]])).toBe('a,"b,c"');
  });

  it("writes the filtered entries", () => {
    const csv = entriesToCsv([
      {
        type: "expense",
        status: "settled",
        categoryName: "Merch",
        title: '=HYPERLINK("http://evil")',
        description: null,
        plannedAmount: 123_456,
        actualAmount: 100_000,
        plannedAt: "2026-03-01",
        occurredAt: null,
        documentUrl: null,
      },
    ]);
    const [header, row] = csv.replace("\uFEFF", "").split("\r\n");
    expect(header.startsWith("Rodzaj;Status;Kategoria;Tytuł")).toBe(true);
    expect(row).toBe(
      'Wydatek;Rozliczona;Merch;"\'=HYPERLINK(""http://evil"")";;1234,56;1000,00;2026-03-01;;',
    );
  });
});
