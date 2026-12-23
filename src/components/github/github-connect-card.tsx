import { Link2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/**
 * "Połącz GitHub" on the member's own profile: proves ownership of the
 * account through GitHub, so nobody can claim someone else's login.
 */
export function GithubConnectCard({
  linkedHandle,
  pendingHandle,
}: {
  linkedHandle: string | null;
  /** Account the member asked to switch to; waits for the board. */
  pendingHandle: string | null;
}) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Konto GitHub</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {linkedHandle === null ? (
          <p className="text-muted-foreground">
            Połącz konto GitHub, żeby dołączyć do organizacji. Twoja aktywność z
            GitHuba pojawi się wtedy na Twoim profilu.
          </p>
        ) : (
          <p>
            Połączone konto: <Badge variant="secondary">@{linkedHandle}</Badge>
          </p>
        )}
        {pendingHandle === null ? null : (
          <p className="text-muted-foreground">
            Zarząd musi jeszcze zatwierdzić zmianę konta na @{pendingHandle}.
          </p>
        )}
        <Button asChild variant="outline">
          <a href="/api/v1/github/oauth/start">
            <Link2 aria-hidden="true" data-icon="inline-start" />

            {linkedHandle === null ? "Połącz GitHub" : "Zmień konto GitHub"}
          </a>
        </Button>
      </CardContent>
    </Card>
  );
}
