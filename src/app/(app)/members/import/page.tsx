import { asc } from "drizzle-orm";
import { TriangleAlert } from "lucide-react";
import Link from "next/link";

import { RecruitmentImportWizard } from "@/components/members/import/recruitment-import-wizard";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { db } from "@/db";
import { section } from "@/db/schema/sections";
import { getCurrentMember } from "@/lib/current-member";
import { getUniversityInfoOptionsOrEmpty } from "@/lib/integrations/topwr";
import { suggestRecruitmentEdition } from "@/lib/member-import/edition";
import { can, getMemberPermissions } from "@/lib/permissions";

export default async function ImportMembersPage() {
  const currentMember = await getCurrentMember();
  const permissions =
    currentMember === null
      ? null
      : await getMemberPermissions(currentMember.id);

  if (permissions === null || !can(permissions, "members", "write")) {
    return (
      <p className="text-muted-foreground">
        Import członków jest dostępny dla zarządu.
      </p>
    );
  }

  const [sections, universityInfo] = await Promise.all([
    db.query.section.findMany({ orderBy: asc(section.name) }),
    getUniversityInfoOptionsOrEmpty(),
  ]);
  // Today in Poland as YYYY-MM-DD (the en-CA locale formats dates that way).
  const today = new Date().toLocaleDateString("en-CA", {
    timeZone: "Europe/Warsaw",
  });

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold">
          Import przyjętych z rekrutacji
        </h1>
        <p className="text-muted-foreground max-w-3xl text-sm">
          Wgraj eksport z Eventownika, a osoby przyjęte do sekcji dodamy jako
          nowych członków. Zaproszenia na GitHuba i Discorda wysyła się osobno.
        </p>
        <Link
          href="/members/import/legacy"
          className="text-muted-foreground text-sm underline underline-offset-4"
        >
          Import starego arkusza (legacy)
        </Link>
      </div>
      {universityInfo.departments.length === 0 ? (
        <Alert className="max-w-3xl">
          <TriangleAlert />
          <AlertTitle>ToPWR nie odpowiada</AlertTitle>
          <AlertDescription>
            Możesz importować dalej, a wydział i kierunek uzupełnić później na
            profilach. Możesz też spróbować za kilka minut.
          </AlertDescription>
        </Alert>
      ) : null}
      <RecruitmentImportWizard
        sections={sections.map(({ id, name }) => ({ id, name }))}
        universityInfo={universityInfo}
        defaultJoinedAt={today}
        suggestedEdition={suggestRecruitmentEdition(today)}
      />
    </div>
  );
}
