import {
  ArrowRightLeft,
  Ban,
  CircleMinus,
  CirclePlus,
  Mail,
} from "lucide-react";
import type { ReactNode } from "react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import type { DescribeLabels } from "@/lib/access/describe";
import {
  accountName,
  describeOperation,
  isDestructiveOperation,
} from "@/lib/access/describe";
import type { AccountSnapshot, PlannedOperation } from "@/lib/access/types";
import { cn } from "@/lib/utils";

export type OperationLike = Pick<
  PlannedOperation,
  "kind" | "target" | "level" | "previousLevel" | "grantee" | "account"
> & { memberId: string | null };

function OperationIcon({
  operation,
  blocked,
}: {
  operation: OperationLike;
  blocked: boolean;
}) {
  const className = "mt-0.5 size-4 shrink-0";
  if (blocked) {
    return <Ban className={cn(className, "text-muted-foreground")} />;
  }
  if (isDestructiveOperation(operation)) {
    return <CircleMinus className={cn(className, "text-destructive")} />;
  }
  if (operation.kind === "invite") {
    return <Mail className={cn(className, "text-muted-foreground")} />;
  }
  if (operation.kind === "set_level") {
    return (
      <ArrowRightLeft className={cn(className, "text-muted-foreground")} />
    );
  }
  return <CirclePlus className={cn(className, "text-muted-foreground")} />;
}

export function AccountChip({
  account,
  avatarUrl,
  matched = false,
}: {
  account: AccountSnapshot | null;
  avatarUrl?: string;
  /** Linked by an automatic scan rather than by a person. */
  matched?: boolean;
}) {
  const name = accountName(account);
  return (
    <span className="text-muted-foreground inline-flex min-w-0 items-center gap-1.5 text-xs">
      <Avatar size="sm" className="size-4">
        {avatarUrl === undefined ? null : (
          <AvatarImage src={avatarUrl} alt="" />
        )}
        <AvatarFallback className="text-[0.5rem]">
          {(account?.handle ?? account?.displayName ?? "?")
            .slice(0, 1)
            .toUpperCase()}
        </AvatarFallback>
      </Avatar>
      <span className="truncate">{name}</span>
      {matched ? <span>(dopasowane automatycznie)</span> : null}
    </span>
  );
}

/** One planned (or executed) platform operation as a readable line. */
export function AccessOperationRow({
  operation,
  labels,
  avatars = {},
  matchedAccounts = [],
  showMember = false,
  blocked = false,
  note,
  reasons = [],
  children,
}: {
  operation: OperationLike;
  labels: DescribeLabels;
  avatars?: Readonly<Record<string, string>>;
  /** external_account.id of automatically matched accounts. */
  matchedAccounts?: readonly string[];
  showMember?: boolean;
  blocked?: boolean;
  /** Why it can't run, shown under the line. */
  note?: string;
  reasons?: readonly string[];
  /** Status badge, actions, … on the right. */
  children?: ReactNode;
}) {
  const destructive = !blocked && isDestructiveOperation(operation);
  const memberName =
    operation.memberId === null
      ? null
      : (labels.members?.[operation.memberId] ?? null);
  return (
    <li
      className={cn(
        "flex items-start gap-2 rounded-md px-2 py-1.5 text-sm",
        destructive && "bg-destructive/5",
        blocked && "opacity-70",
      )}
    >
      <OperationIcon operation={operation} blocked={blocked} />
      <div className="min-w-0 flex-1 space-y-0.5">
        <p
          className={cn(
            destructive && "text-destructive",
            blocked && "text-muted-foreground",
          )}
        >
          {showMember && memberName !== null ? (
            <span className="font-medium">{memberName}: </span>
          ) : null}
          {describeOperation(operation, labels)}
        </p>
        {operation.account === null ? null : (
          <AccountChip
            account={operation.account}
            matched={
              operation.account.accountId !== null &&
              matchedAccounts.includes(operation.account.accountId)
            }
            avatarUrl={
              operation.account.accountId === null
                ? undefined
                : avatars[operation.account.accountId]
            }
          />
        )}
        {reasons.length === 0 ? null : (
          <p className="text-muted-foreground flex flex-wrap gap-x-3 text-xs">
            {reasons.map((reason) => (
              <span key={reason}>{reason}</span>
            ))}
          </p>
        )}
        {note === undefined ? null : (
          <p className="text-muted-foreground text-xs">{note}</p>
        )}
      </div>
      {children}
    </li>
  );
}
