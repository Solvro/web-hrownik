import { eq } from "drizzle-orm";

import { unregisterGoogleDrive } from "@/actions/google-drive";
import { DeleteButton } from "@/components/delete-button";
import { CopyAddressButton } from "@/components/google-drive/copy-address-button";
import { RegisterDriveForm } from "@/components/google-drive/register-drive-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { db } from "@/db";
import { accessRule } from "@/db/schema/access";
import { levelLabel } from "@/lib/access/describe";
import type { DriveSharedAccess } from "@/lib/access/providers/google-drive-scan";
import {
  getFailedDriveScan,
  listRegisteredDrives,
} from "@/lib/access/providers/google-drive-scan";
import { getCurrentMember } from "@/lib/current-member";
import { getServiceAccountEmail } from "@/lib/integrations/google-drive";
import { can, getMemberPermissions } from "@/lib/permissions";

const sharedAccessLabels: Record<string, string> = {
  group: "Grupa",
  domain: "Cała domena",
  anyone: "Każdy, kto ma link",
};

function sharedAccessOf(metadata: Record<string, unknown>) {
  return Array.isArray(metadata.sharedAccess)
    ? (metadata.sharedAccess as DriveSharedAccess[])
    : [];
}

/** The service account to invite, and the drives HRownik looks after. */
export async function DriveSetup() {
  const current = await getCurrentMember();
  const permissions =
    current === null ? null : await getMemberPermissions(current.id);
  const address = getServiceAccountEmail();
  if (
    permissions === null ||
    address === null ||
    !can(permissions, "integrations", "read")
  ) {
    return null;
  }
  const canEdit = can(permissions, "integrations", "write");
  const [drives, rules, scanFailure] = await Promise.all([
    listRegisteredDrives(),
    db.select().from(accessRule).where(eq(accessRule.provider, "google_drive")),
    getFailedDriveScan(),
  ]);

  return (
    <>
      <Card size="sm">
        <CardHeader>
          <CardTitle>Dyski współdzielone</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {scanFailure === null ? null : (
            <p role="alert" className="text-destructive text-sm wrap-anywhere">
              Ostatni skan się nie powiódł. {scanFailure}
            </p>
          )}
          {drives.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              Nie dodano jeszcze żadnego dysku.
            </p>
          ) : (
            <ul className="divide-y">
              {drives.map((drive) => {
                const hasRule = rules.some(
                  ({ targetId }) => targetId === drive.externalId,
                );
                const shared = sharedAccessOf(drive.metadata);
                return (
                  <li
                    key={drive.id}
                    className="space-y-2 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <a
                        href={`https://drive.google.com/drive/folders/${drive.externalId}`}
                        target="_blank"
                        rel="noreferrer"
                        className="font-medium wrap-anywhere hover:underline"
                      >
                        {drive.label}
                      </a>
                      {canEdit ? (
                        <div className="flex flex-wrap gap-2">
                          <DeleteButton
                            size="sm"
                            action={unregisterGoogleDrive.bind(null, drive.id)}
                            confirmMessage={`Usunąć dysk „${drive.label}” z HRownika razem z jego regułami i wyjątkami? Na samym dysku nic się nie zmieni.`}
                          >
                            Usuń z HRownika
                          </DeleteButton>
                        </div>
                      ) : null}
                    </div>
                    {hasRule ? null : (
                      <p className="text-muted-foreground text-sm">
                        Brak reguł, więc HRownik nikomu nie przyznaje tego
                        dysku.
                      </p>
                    )}
                    {shared.length === 0 ? null : (
                      <div className="text-muted-foreground text-sm">
                        <p>Dostęp mają też (HRownik tego nie zmienia):</p>
                        <ul className="list-disc pl-5">
                          {shared.map((entry) => (
                            <li
                              key={`${entry.type}:${entry.name}`}
                              className="wrap-anywhere"
                            >
                              {sharedAccessLabels[entry.type] ?? "Inne"}
                              {entry.name === "" ? "" : ` ${entry.name}`} –{" "}
                              {levelLabel(entry.role)}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
      {canEdit ? (
        <Card size="sm">
          <CardHeader>
            <CardTitle>Dodaj dysk</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <ol className="list-decimal space-y-2 pl-5 text-sm">
              <li>
                Otwórz dysk współdzielony na Dysku Google i wybierz „Zarządzaj
                członkami”.
              </li>
              <li>
                Dodaj ten adres jako „Menedżera”:
                <span className="mt-1 flex flex-wrap items-center gap-2">
                  <code className="bg-muted rounded-md px-2 py-1 break-all">
                    {address}
                  </code>
                  <CopyAddressButton address={address} />
                </span>
              </li>
              <li>Skopiuj link do dysku z przeglądarki i wklej go poniżej.</li>
            </ol>
            <RegisterDriveForm />
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}
