import { describe, expect, it } from "vitest";

import { targetProblem } from "@/lib/access/catalog";
import { formatHandle } from "@/lib/access/describe";
import { memberHistoryHref } from "@/lib/access/history-filter";
import { parseDriveId } from "@/lib/google-drive/drive-link";
import {
  pickStudentEmail,
  studentEmailFromIndex,
} from "@/lib/google-drive/emails";
import { newExternalAccountSchema } from "@/lib/schemas/access";
import {
  driveFormSchema,
  googleAddressFormSchema,
} from "@/lib/schemas/google-drive";

const ID = "0AAbCdEfGh_-12345";

describe("parseDriveId", () => {
  it.each([
    ID,
    `  ${ID}  `,
    `https://drive.google.com/drive/folders/${ID}`,
    `https://drive.google.com/drive/u/1/folders/${ID}?usp=sharing`,
    `https://drive.google.com/open?id=${ID}`,
  ])("reads the drive from %s", (input) => {
    expect(parseDriveId(input)).toBe(ID);
  });

  it.each([
    "",
    "Solvro",
    "https://drive.google.com/drive/my-drive",
    `https://example.com/drive/folders/${ID}`,
    `https://docs.google.com/document/d/${ID}/edit`,
    "https://drive.google.com/drive/folders/../x",
  ])("refuses %j", (input) => {
    expect(parseDriveId(input)).toBeNull();
  });
});

describe("member addresses", () => {
  it("prefers the student address the member signs in with", () => {
    expect(
      pickStudentEmail([
        { email: "jan@gmail.com", kind: "login" },
        { email: "111111@student.pwr.edu.pl", kind: "notification" },
        { email: "272001@Student.PWr.edu.pl", kind: "login" },
      ]),
    ).toBe("272001@student.pwr.edu.pl");
    expect(
      pickStudentEmail([{ email: "jan@pwr.edu.pl", kind: "login" }]),
    ).toBeNull();
  });

  it("builds an address only from a plain student index", () => {
    expect(studentEmailFromIndex(" 272001 ")).toBe("272001@student.pwr.edu.pl");
    expect(studentEmailFromIndex("brak")).toBeNull();
    expect(studentEmailFromIndex(null)).toBeNull();
  });

  it("is compared in lower case and must be an e-mail", () => {
    const account = {
      provider: "google_drive",
      externalId: "Jan@Gmail.com",
      handle: null,
      displayName: null,
    };
    expect(newExternalAccountSchema.parse(account)).toMatchObject({
      externalId: "jan@gmail.com",
      handle: "jan@gmail.com",
    });
    expect(
      newExternalAccountSchema.safeParse({ ...account, externalId: "jan" })
        .success,
    ).toBe(false);
    // Other platforms keep their own format and are left as typed.
    expect(
      newExternalAccountSchema.parse({
        ...account,
        provider: "discord",
        externalId: "100000000000000001",
      }),
    ).toMatchObject({ externalId: "100000000000000001", handle: null });
  });

  it("is shown without an @ prefix", () => {
    expect(formatHandle("jan@gmail.com")).toBe("jan@gmail.com");
    expect(formatHandle("jan")).toBe("@jan");
  });
});

describe("shared mechanisms", () => {
  it("links to the dashed route of the history page", () => {
    expect(memberHistoryHref("google_drive", "m1")).toBe(
      "/settings/google-drive/history?osoba=m1",
    );
    expect(memberHistoryHref("discord", "m1")).toBe(
      "/settings/discord/history?osoba=m1",
    );
  });

  it("flags rules of a drive HRownik no longer manages", () => {
    expect(
      targetProblem({ kind: "drive", deleted: false, manageable: false }),
    ).toBe("not_manageable");
  });
});

describe("drive forms", () => {
  it("explain what is wrong in Polish", () => {
    expect(
      driveFormSchema.safeParse({ link: "" }).error?.issues[0]?.message,
    ).toBe("Wklej link do dysku");
    expect(driveFormSchema.safeParse({ link: "abc" }).success).toBe(false);
    expect(
      googleAddressFormSchema.safeParse({ email: "nie-adres" }).success,
    ).toBe(false);
    expect(googleAddressFormSchema.parse({ email: " jan@gmail.com " })).toEqual(
      { email: "jan@gmail.com" },
    );
  });
});
