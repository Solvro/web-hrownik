"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";

import {
  commitAccountLink,
  ignoreExternalAccount,
  previewAccountLink,
} from "@/actions/access";
import { DeleteButton } from "@/components/delete-button";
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
import type { DescribeLabels } from "@/lib/access/describe";
import type { AccessProviderKey } from "@/lib/access/types";
import type { AccessTargetRow, ExternalAccountRow } from "@/lib/access/views";
import type { IgnoreExternalAccountValues } from "@/lib/schemas/access";
import { ignoreExternalAccountSchema } from "@/lib/schemas/access";
import { showActionError } from "@/lib/show-action-error";

import { AccessExceptionDialog } from "./access-exception-dialog";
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
      toast.success("Konto oznaczone jako znane");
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
        <form
          noValidate
          onSubmit={(event) => void form.handleSubmit(onSubmit)(event)}
        >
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
              Anuluj
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting}>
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
}: {
  account: ExternalAccountRow;
  members: { id: string; fullName: string }[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [memberId, setMemberId] = useState(
    account.discrepancy?.candidates[0]?.memberId ?? "",
  );
  const confirmAccess = useAccessConfirmedSubmit();

  async function link() {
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
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {confirmAccess.dialog}
      <DialogTrigger asChild>
        <Button type="button" size="sm">
          Powiąż z członkiem…
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Powiąż konto z członkiem</DialogTitle>
          <DialogDescription>
            Przed zapisaniem zobaczysz, jakie dostępy się zmienią.
          </DialogDescription>
        </DialogHeader>
        <Combobox
          aria-label="Członek"
          options={members.map((member) => ({
            value: member.id,
            label: member.fullName,
          }))}
          value={memberId}
          onValueChange={setMemberId}
          placeholder="Wybierz członka"
        />
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setOpen(false);
            }}
          >
            Anuluj
          </Button>
          <Button
            type="button"
            disabled={memberId === ""}
            onClick={() => void link()}
          >
            Dalej
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Accounts on the platform without a member in HRownik (unknown and
 * ignored), with match proposals, linking, ignoring and removal.
 */
export function ExternalAccountsTable({
  accounts,
  members,
  labels,
  canEdit,
  exceptions,
}: {
  accounts: ExternalAccountRow[];
  members: { id: string; fullName: string }[];
  labels: DescribeLabels;
  canEdit: boolean;
  /** Offers „Dodaj do wyjątków" per account. */
  exceptions?: { provider: AccessProviderKey; targets: AccessTargetRow[] };
}) {
  const { apply, dialog } = useApplyOperations(labels);
  return (
    <>
      {dialog}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Konto</TableHead>
            <TableHead>Stan</TableHead>
            <TableHead>Szczegóły</TableHead>
            <TableHead>Propozycje</TableHead>
            {canEdit ? <TableHead>Akcje</TableHead> : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {accounts.map((account) => {
            const removal = account.discrepancy?.operations[0];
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
                    <span>
                      {account.handle === null
                        ? account.displayName
                        : `@${account.handle}`}
                    </span>
                  </span>
                </TableCell>
                <TableCell className="space-x-1">
                  {account.disposition === "ignored" ? (
                    <Badge variant="secondary">
                      Ignorowane: {account.ignoreReason}
                    </Badge>
                  ) : (
                    <Badge variant="outline">Bez członka</Badge>
                  )}
                  {account.isBot ? <Badge variant="outline">Bot</Badge> : null}
                  {account.isOwner ? (
                    <Badge variant="outline">Właściciel</Badge>
                  ) : null}
                </TableCell>
                <TableCell className="space-y-1 text-sm">
                  {account.orgRole === null ? null : (
                    <p>
                      Rola:{" "}
                      {account.orgRole === "admin" ? "właściciel" : "członek"}
                    </p>
                  )}
                  {account.teams.length === 0 ? null : (
                    <p>Zespoły: {account.teams.join(", ")}</p>
                  )}
                  <p className="text-muted-foreground">
                    Widoczne od{" "}
                    {account.firstSeenAt.toLocaleDateString("pl-PL")}
                  </p>
                </TableCell>
                <TableCell className="text-sm">
                  {account.discrepancy === null ||
                  account.discrepancy.candidates.length === 0
                    ? "—"
                    : account.discrepancy.candidates
                        .map(({ fullName }) => fullName)
                        .join(", ")}
                </TableCell>
                {canEdit ? (
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      <LinkDialog account={account} members={members} />
                      {account.disposition === "ignored" ? null : (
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
                              Dodaj do wyjątków
                            </Button>
                          }
                        />
                      )}
                      {removal === undefined ? null : (
                        <DeleteButton
                          size="sm"
                          action={async () => apply([removal])}
                          confirmMessage="Usunąć to konto z platformy? HRownik nie zrobi tego automatycznie, decyzja należy do Ciebie."
                        >
                          Usuń z platformy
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
                colSpan={5}
                className="text-muted-foreground text-center"
              >
                Wszystkie konta są powiązane z członkami.
              </TableCell>
            </TableRow>
          ) : null}
        </TableBody>
      </Table>
    </>
  );
}
