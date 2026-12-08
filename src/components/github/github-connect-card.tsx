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
            Połącz swoje konto GitHub, żeby dostać dostęp do organizacji i żeby
            Twoja aktywność była przypisana do Ciebie.
          </p>
        ) : (
          <p>
            Połączone konto: <Badge variant="secondary">@{linkedHandle}</Badge>
          </p>
        )}
        {pendingHandle === null ? null : (
          <p className="text-muted-foreground">
            Oczekuje na zatwierdzenie przez zarząd: zmiana konta na @
            {pendingHandle}.
          </p>
        )}
        <Button asChild variant="outline">
          <a href="/api/v1/github/oauth/start">
            {linkedHandle === null ? "Połącz GitHub" : "Zmień konto GitHub"}
          </a>
        </Button>
      </CardContent>
    </Card>
  );
}
