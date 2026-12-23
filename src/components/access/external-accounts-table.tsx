"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowRight, EyeOff, Link2, Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";

import {
  commitAccountLink,
  ignoreExternalAccount,
  previewAccountLink,
} from "@/actions/access";
import { DeleteButton } from "@/components/delete-button";
import { GithubLinkByLoginDialog } from "@/components/github/github-link-by-login-dialog";
import { ListPagination } from "@/components/list-pagination";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useListPagination } from "@/hooks/use-list-pagination";
import { suggestAccountMembers } from "@/lib/access/account-name-suggestions";
import { EXCEPTION_KIND_LABELS, formatHandle } from "@/lib/access/describe";
import type { DescribeLabels } from "@/lib/access/describe";
import type { AccessProviderKey } from "@/lib/access/types";
import type { AccessTargetRow, ExternalAccountRow } from "@/lib/access/views";
import { handleFormSubmit } from "@/lib/form-submit";
import type { IgnoreExternalAccountValues } from "@/lib/schemas/access";
import { ignoreExternalAccountSchema } from "@/lib/schemas/access";
import { showActionError } from "@/lib/show-action-error";

import { AccessExceptionDialog } from "./access-exception-dialog";
import { BulkAccountLinksDialog } from "./bulk-account-links-dialog";
import { useAccessConfirmedSubmit } from "./use-access-confirmed-submit";
import { useApplyOperations } from "./use-apply-operations";

function IgnoreDialog({ accountId }: { accountId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const form = useForm<IgnoreExternalAccountValues>({
    resolver: zodResolver(ignoreExternalAccountSchema),
    defaultValues: { reason: "" },
  });

  async function onSubmit(values: IgnoreExternalAccountValues) {
    try {
      await ignoreExternalAccount(accountId, values);
      toast.success("Konto zignorowane");
      setOpen(false);
      router.refresh();
    } catch (error) {
      showActionError(error);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline">
          <EyeOff aria-hidden="true" data-icon="inline-start" />
          Ignoruj
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Ignoruj konto</DialogTitle>
          <DialogDescription>
            Konto zniknie z listy rozbieżności. Na platformie nic się nie
            zmieni.
          </DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={handleFormSubmit(form, onSubmit)}>
          <Controller
            name="reason"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>Powód</FieldLabel>
                <Input
                  {...field}
                  id={field.name}
                  placeholder="np. bot, konto organizacyjne, gość"
                  aria-invalid={fieldState.invalid}
                />
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
              </Field>
            )}
          />
          <DialogFooter className="mt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setOpen(false);
              }}
            >
              <X aria-hidden="true" data-icon="inline-start" />
              Anuluj
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              <EyeOff aria-hidden="true" data-icon="inline-start" />
              Ignoruj
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function LinkDialog({
  account,
  members,
  provider,
}: {
  provider: AccessProviderKey;
  account: ExternalAccountRow;
  members: {
    id: string;
    fullName: string;
    discordHandleHint?: string | null;
    githubUsername?: string | null;
  }[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const suggestions = useMemo(() => {
    const names =
      provider === "discord" && !account.isBot
        ? suggestAccountMembers(account.displayName, members)
        : [];
    const suggestedIds = new Set(names.map(({ id }) => id));
    const accountMatches = (account.discrepancy?.candidates ?? [])
      .filter(
        ({ memberId }) =>
          !suggestedIds.has(memberId) &&
          members.some(({ id }) => id === memberId),
      )
      .map(({ memberId, fullName }) => ({
        id: memberId,
        fullName,
        reason: "account" as const,
      }));
    return [...names, ...accountMatches];
  }, [
    provider,
    account.isBot,
    account.displayName,
    account.discrepancy,
    members,
  ]);
  const exactMatches = suggestions.filter(({ reason }) => reason === "exact");
  const [memberId, setMemberId] = useState(
    provider === "discord"
      ? exactMatches.length === 1
        ? exactMatches[0].id
        : ""
      : (account.discrepancy?.candidates[0]?.memberId ?? ""),
  );
  const [pending, setPending] = useState(false);
  const confirmAccess = useAccessConfirmedSubmit();

  async function link() {
    setPending(true);
    try {
      const input = { accountId: account.id };
      const saved = await confirmAccess.run({
        preview: async () => previewAccountLink(input, memberId),
        commit: async (approved) =>
          commitAccountLink(input, memberId, approved),
        confirmLabel: "Powiąż",
      });
      if (saved !== null) {
        toast.success("Konto powiązane");
        setOpen(false);
        router.refresh();
      }
    } catch (error) {
      showActionError(error);
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm">
          <Link2 aria-hidden="true" data-icon="inline-start" />
          Powiąż z członkiem…
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Powiąż konto z członkiem</DialogTitle>
          <DialogDescription>
            Wybierz osobę, do której należy konto
            {account.displayName !== null && account.displayName !== ""
              ? ` „${account.displayName}”`
              : ""}
            {account.handle !== null && account.handle !== ""
              ? ` (${formatHandle(account.handle)})`
              : ""}
            . Przed zapisaniem zobaczysz, jakie dostępy się zmienią.
          </DialogDescription>
        </DialogHeader>
        {suggestions.length > 0 ? (
          <div className="space-y-2">
            <p className="text-sm font-medium">
              {provider === "discord"
                ? "Podpowiedzi na podstawie nazwy i danych konta"
                : "Sugerowani członkowie"}
            </p>
            <div className="max-h-48 space-y-1 overflow-y-auto">
              {suggestions.map((suggestion) => (
                <Button
                  key={suggestion.id}
                  type="button"
                  variant={memberId === suggestion.id ? "secondary" : "outline"}
                  className="h-auto w-full flex-wrap justify-between gap-1 text-left whitespace-normal"
                  aria-pressed={memberId === suggestion.id}
                  disabled={pending}
                  onClick={() => {
                    setMemberId(suggestion.id);
                  }}
                >
                  <span>{suggestion.fullName}</span>
                  <span className="text-muted-foreground text-xs">
                    {suggestion.reason === "exact"
                      ? "Zgodne imię i nazwisko"
                      : suggestion.reason === "surname"
                        ? "Zgodne nazwisko"
                        : suggestion.reason === "similar"
                          ? "Podobne nazwisko"
                          : "Zgodne dane konta"}
                  </span>
                </Button>
              ))}
            </div>
          </div>
        ) : provider === "discord" ? (
          <p className="text-muted-foreground text-sm">
            Brak podpowiedzi. Wyszukaj członka na liście poniżej.
          </p>
        ) : null}
        <Combobox
          aria-label="Członek"
          disabled={pending}
          options={members.map((member) => ({
            value: member.id,
            label: member.fullName,
          }))}
          value={memberId}
          onValueChange={setMemberId}
          placeholder="Wyszukaj dowolnego członka"
          searchPlaceholder="Szukaj po imieniu lub nazwisku…"
        />
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setOpen(false);
            }}
          >
            <X aria-hidden="true" data-icon="inline-start" />
            Anuluj
          </Button>
          <Button
            type="button"
            disabled={memberId === "" || pending}
            onClick={() => void link()}
          >
            <ArrowRight aria-hidden="true" data-icon="inline-start" />

            {pending ? "Sprawdzanie…" : "Dalej"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Accounts on the platform without a member in HRownik (unknown and
 * ignored on GitHub), with linking, exceptions and removal.
 */
export function ExternalAccountsTable({
  provider,
  accounts,
  members,
  linkedMemberIds = [],
  labels,
  canEdit,
  exceptions,
}: {
  provider: AccessProviderKey;
  accounts: ExternalAccountRow[];
  members: {
    id: string;
    fullName: string;
    discordHandleHint?: string | null;
    githubUsername?: string | null;
  }[];
  linkedMemberIds?: string[];
  labels: DescribeLabels;
  canEdit: boolean;
  /** Offers „Dodaj do wyjątków" per account. */
  exceptions?: { provider: AccessProviderKey; targets: AccessTargetRow[] };
}) {
  const { rows, pagination } = useListPagination(accounts);
  const { apply, dialog } = useApplyOperations(labels);
  return (
    <div className="space-y-3">
      {dialog}
      {(provider === "discord" || provider === "github") && canEdit ? (
        <div className="flex flex-wrap items-center gap-2">
          <BulkAccountLinksDialog
            provider={provider}
            accounts={accounts}
            members={members}
            linkedMemberIds={linkedMemberIds}
          />
          {provider === "github" ? (
            <GithubLinkByLoginDialog members={members} />
          ) : null}
        </div>
      ) : null}
      {provider === "discord" ? (
        <p className="text-muted-foreground mb-4 text-sm">
          Konta Discorda bez powiązania w HRowniku. Powiąż konto z członkiem lub
          dodaj wyjątek, jeśli ta osoba ma pozostać na serwerze.
        </p>
      ) : null}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Konto</TableHead>
            <TableHead>Stan</TableHead>
            <TableHead>
              {provider === "discord" ? "Role na serwerze" : "Uprawnienia"}
            </TableHead>
            {canEdit ? <TableHead>Akcje</TableHead> : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((account) => {
            // One removal from the guild/org, or one per shared drive.
            const removals = account.discrepancy?.operations ?? [];
            return (
              <TableRow key={account.id}>
                <TableCell>
                  <span className="flex items-center gap-2">
                    <Avatar size="sm">
                      {account.avatarUrl === null ? null : (
                        <AvatarImage src={account.avatarUrl} alt="" />
                      )}
                      <AvatarFallback>
                        {(account.handle ?? "?").slice(0, 1).toUpperCase()}
                      </AvatarFallback>
                    </Avatar>
                    <span className="flex flex-col">
                      <span className="font-medium">
                        {account.displayName ??
                          account.handle ??
                          "Nieznane konto"}
                      </span>
                      {account.handle === null ? null : (
                        <span className="text-muted-foreground text-xs">
                          {formatHandle(account.handle)}
                        </span>
                      )}
                      <span className="text-muted-foreground text-xs">
                        Widoczne od{" "}
                        {account.firstSeenAt.toLocaleDateString("pl-PL")}
                      </span>
                    </span>
                  </span>
                </TableCell>
                <TableCell className="space-x-1">
                  {provider === "discord" ? (
                    <Badge
                      variant={
                        account.discrepancy === null
                          ? "secondary"
                          : "destructive"
                      }
                    >
                      {account.discrepancy === null
                        ? "Brak konfliktu"
                        : "Niepowiązane konto"}
                    </Badge>
                  ) : account.disposition === "ignored" ? (
                    <Badge variant="secondary">
                      Ignorowane: {account.ignoreReason}
                    </Badge>
                  ) : (
                    <Badge variant="outline">Spoza HRownika</Badge>
                  )}
                  {account.isBot ? <Badge variant="outline">Bot</Badge> : null}
                  {account.isOwner ? (
                    <Badge variant="outline">Właściciel</Badge>
                  ) : null}
                  {account.exceptions.map((exception) => (
                    <div
                      key={exception.id}
                      className="mt-1 max-w-[35ch] space-x-1 whitespace-normal"
                    >
                      <Badge variant="outline">Wyjątek</Badge>
                      <span className="text-muted-foreground text-xs wrap-anywhere">
                        {EXCEPTION_KIND_LABELS[exception.kind]}
                        {exception.targetLabel === null
                          ? ""
                          : ` („${exception.targetLabel}”)`}
                        : {exception.reason}
                      </span>
                    </div>
                  ))}
                </TableCell>
                <TableCell className="w-64 max-w-64 text-sm whitespace-normal">
                  <div className="max-w-[35ch] space-y-1 wrap-anywhere">
                    {account.orgRole === null ? null : (
                      <p>
                        Rola:{" "}
                        {account.orgRole === "admin" ? "właściciel" : "członek"}
                      </p>
                    )}
                    {account.teams.length === 0 ? null : (
                      <p>
                        {provider === "github"
                          ? "Zespoły: "
                          : provider === "google_drive"
                            ? "Dyski: "
                            : ""}
                        {account.teams.join(", ")}
                      </p>
                    )}
                    {account.orgRole === null && account.teams.length === 0 ? (
                      <span className="text-muted-foreground">
                        {provider === "discord" ? "Brak ról" : "Brak uprawnień"}
                      </span>
                    ) : null}
                  </div>
                </TableCell>
                {canEdit ? (
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      <LinkDialog
                        provider={provider}
                        account={account}
                        members={members}
                      />
                      {provider === "discord" ||
                      account.disposition === "ignored" ? null : (
                        <IgnoreDialog accountId={account.id} />
                      )}
                      {exceptions === undefined ? null : (
                        <AccessExceptionDialog
                          provider={exceptions.provider}
                          targets={exceptions.targets}
                          members={members}
                          defaults={{ externalAccountId: account.id }}
                          trigger={
                            <Button type="button" size="sm" variant="outline">
                              <Plus
                                aria-hidden="true"
                                data-icon="inline-start"
                              />
                              Dodaj do wyjątków
                            </Button>
                          }
                        />
                      )}
                      {removals.length === 0 ? null : (
                        <DeleteButton
                          size="sm"
                          action={async () => apply(removals)}
                          confirmMessage={
                            provider === "discord"
                              ? "Usunąć to konto z serwera Discord? Ta osoba straci dostęp do serwera."
                              : provider === "google_drive"
                                ? "Usunąć ten adres z dysków współdzielonych? Ta osoba straci do nich dostęp."
                                : "Usunąć to konto z platformy? HRownik nie zrobi tego automatycznie, decyzja należy do Ciebie."
                          }
                        >
                          {provider === "discord"
                            ? "Usuń z serwera"
                            : provider === "google_drive"
                              ? "Usuń z dysku"
                              : "Usuń z platformy"}
                        </DeleteButton>
                      )}
                    </div>
                  </TableCell>
                ) : null}
              </TableRow>
            );
          })}
          {accounts.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={canEdit ? 4 : 3}
                className="text-muted-foreground text-center"
              >
                Wszystkie konta są powiązane z członkami.
              </TableCell>
            </TableRow>
          ) : null}
        </TableBody>
      </Table>
      <ListPagination {...pagination} noun="konto" />
    </div>
  );
}
