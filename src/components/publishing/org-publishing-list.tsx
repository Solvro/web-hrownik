import {
  previewOrgPublication,
  publishOrgPublication,
} from "@/actions/publishing";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { loadActor } from "@/lib/actor";
import { endMarker, startMarker } from "@/lib/publishing/markers";
import {
  BOARD_BLOCK,
  MEMBERS_BLOCK,
  ORG_PROFILE_PATH,
  PROJECTS_BLOCK,
  loadOrgProfiles,
} from "@/lib/publishing/org-profile";
import { loadRemovalFailures } from "@/lib/publishing/removals";

import { MarkerSnippet } from "./marker-snippet";
import { PublicationDialog } from "./publication-dialog";
import { PublicationStatus } from "./publication-status";

function markers(blocks: string[]): string {
  return blocks
    .map((block) => `${startMarker(block)}\n${endMarker(block)}`)
    .join("\n\n");
}

const sections = {
  public: {
    blocks: [BOARD_BLOCK, PROJECTS_BLOCK],
    description: "Zarząd i publiczne projekty.",
  },
  private: {
    blocks: [BOARD_BLOCK, PROJECTS_BLOCK, MEMBERS_BLOCK],
    description: "Zarząd, publiczne projekty i lista członków koła.",
  },
} as const;

export async function OrgPublishingList({ memberId }: { memberId: string }) {
  const profiles = await loadOrgProfiles(await loadActor(memberId, "ui"));
  // Project repositories have no card here, but a failed removal must show.
  const failures = await loadRemovalFailures(
    profiles.map((profile) => profile.repository),
  );
  return (
    <div className="space-y-4">
      {failures.length === 0 ? null : (
        <Card size="sm">
          <CardHeader>
            <CardTitle>Dane do usunięcia z repozytoriów</CardTitle>
            <CardDescription>
              Ktoś wycofał zgodę albo odszedł, a plik może go nadal wymieniać.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2 text-sm">
              {failures.map((failure) => (
                <li key={failure.repository}>
                  <p className="font-medium break-all">{failure.repository}</p>
                  <p className="text-destructive">{failure.removalProblem}</p>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
      {profiles.map((profile) => (
        <Card key={profile.key} size="sm">
          <CardHeader>
            <CardTitle>{profile.title}</CardTitle>
            <CardDescription className="break-words">
              {profile.repository}, plik {ORG_PROFILE_PATH}.{" "}
              {sections[profile.key].description}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <PublicationStatus
              preview={profile.preview}
              record={profile.record}
              stale={profile.stale}
            />
            {profile.preview.state === "changes" ||
            profile.preview.state === "unchanged" ? (
              <PublicationDialog
                target={profile.repository}
                preview={previewOrgPublication.bind(null, profile.key)}
                publish={publishOrgPublication.bind(null, profile.key)}
              />
            ) : null}
            <p className="text-muted-foreground text-sm">
              Znaczniki do wklejenia w plik (można użyć tylko wybranych):
            </p>
            <MarkerSnippet
              markers={markers([...sections[profile.key].blocks])}
            />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
