import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Checkbox } from "@/components/ui/checkbox";
import type {
  DiscordLookupAccount,
  DiscordLookupResult,
} from "@/lib/access/discord-lookup";

function names(account: DiscordLookupAccount) {
  const handle = account.handle === null ? null : `@${account.handle}`;
  return [account.displayName, handle].filter(Boolean).join(" · ");
}

/**
 * What the server inventory knows about the typed Discord name: an exact
 * username to confirm and link on save, or a few accounts as a hint only.
 */
export function DiscordAccountHint({
  result,
  canLink,
  checked,
  onCheckedChange,
}: {
  result: DiscordLookupResult;
  canLink: boolean;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const { exact, candidates } = result;
  if (exact === null && candidates.length === 0) {
    return null;
  }
  return (
    <div className="bg-muted/50 space-y-2 rounded-md border p-3 text-sm">
      {exact === null ? null : (
        <label className="flex items-center gap-3">
          {canLink ? (
            <Checkbox
              checked={checked}
              onCheckedChange={(value) => {
                onCheckedChange(value === true);
              }}
            />
          ) : null}
          <Avatar className="size-8">
            {exact.avatarUrl === null ? null : (
              <AvatarImage src={exact.avatarUrl} alt="" />
            )}
            <AvatarFallback>
              {(exact.displayName ?? exact.handle ?? "?")
                .slice(0, 1)
                .toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <span className="min-w-0">
            <span className="block font-medium">{names(exact)}</span>
            <span className="text-muted-foreground block text-xs">
              {canLink
                ? checked
                  ? "Znaleźliśmy to konto na serwerze. Zostanie powiązane po zapisaniu. Odznacz, jeśli to nie ta osoba."
                  : "Znaleźliśmy to konto na serwerze. Zaznacz, żeby powiązać je po zapisaniu."
                : "Znaleźliśmy to konto na serwerze. Powiązać je może zarząd z uprawnieniem do integracji."}
            </span>
          </span>
        </label>
      )}
      {exact === null && candidates.length > 0 ? (
        <div className="space-y-1">
          <p className="text-muted-foreground text-xs">
            Nie ma dokładnie takiej nazwy. Może chodzi o jedno z tych kont?
          </p>
          <ul className="space-y-1">
            {candidates.map((candidate) => (
              <li key={candidate.id}>{names(candidate)}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
