import { and, asc, eq } from "drizzle-orm";

import { LinkRequestActions } from "@/components/github/link-request-actions";
import { Avatar, AvatarImage } from "@/components/ui/avatar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { db } from "@/db";
import { accessLinkRequest, externalAccount } from "@/db/schema/access";
import { member } from "@/db/schema/members";

/** Board-only: members asking to switch their GitHub account (proved by OAuth). */
export async function GithubLinkRequests() {
  const requests = await db
    .select({
      id: accessLinkRequest.id,
      memberName: member.fullName,
      handle: accessLinkRequest.handle,
      avatarUrl: accessLinkRequest.avatarUrl,
      createdAt: accessLinkRequest.createdAt,
      currentHandle: externalAccount.handle,
    })
    .from(accessLinkRequest)
    .innerJoin(member, eq(member.id, accessLinkRequest.memberId))
    .leftJoin(
      externalAccount,
      and(
        eq(externalAccount.memberId, accessLinkRequest.memberId),
        eq(externalAccount.provider, "github"),
      ),
    )
    .where(
      and(
        eq(accessLinkRequest.provider, "github"),
        eq(accessLinkRequest.status, "pending"),
      ),
    )
    .orderBy(asc(accessLinkRequest.createdAt));
  if (requests.length === 0) {
    return null;
  }
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Prośby o zmianę konta GitHub</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="space-y-3">
          {requests.map((request) => (
            <li
              key={request.id}
              className="flex flex-col gap-2 rounded-md border p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex items-center gap-3">
                {request.avatarUrl === null ? null : (
                  <Avatar>
                    <AvatarImage src={request.avatarUrl} alt="" />
                  </Avatar>
                )}
                <div>
                  <p className="font-medium">{request.memberName}</p>
                  <p className="text-muted-foreground">
                    {request.currentHandle === null
                      ? `Chce połączyć konto @${request.handle}`
                      : `Chce zmienić konto z @${request.currentHandle} na @${request.handle}`}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    Wysłana {request.createdAt.toLocaleDateString("pl-PL")}
                  </p>
                </div>
              </div>
              <LinkRequestActions requestId={request.id} />
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
