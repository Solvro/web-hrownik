"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import {
  commitBulkDiscordLinks,
  previewBulkDiscordLinks,
} from "@/actions/access";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { suggestBulkAccountMembers } from "@/lib/access/account-name-suggestions";
import type { ExternalAccountRow } from "@/lib/access/views";
import { bulkDiscordLinkFormSchema } from "@/lib/schemas/access";
import type { BulkDiscordLinkFormValues } from "@/lib/schemas/access";
import { showActionError } from "@/lib/show-action-error";

import { useAccessConfirmedSubmit } from "./use-access-confirmed-submit";

export function BulkDiscordLinksDialog({
  accounts,
  members,
  linkedMemberIds,
}: {
  accounts: ExternalAccountRow[];
  members: {
    id: string;
    fullName: string;
    discordHandleHint?: string | null;
  }[];
  linkedMemberIds: string[];
}) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const confirmAccess = useAccessConfirmedSubmit();
  const rows = useMemo(
    () =>
      suggestBulkAccountMembers(
        accounts.filter(
          (account) => !account.isBot && account.disposition === "unmatched",
        ),
        members,
        linkedMemberIds,
      ),
    [accounts, members, linkedMemberIds],
  );
  const options = useMemo(
    () =>
      members
        .filter(({ id }) => !linkedMemberIds.includes(id))
        .map(({ id, fullName }) => ({ value: id, label: fullName })),
    [members, linkedMemberIds],
  );
  const form = useForm<BulkDiscordLinkFormValues>({
    resolver: zodResolver(bulkDiscordLinkFormSchema),
    defaultValues: { links: [] },
  });
  const links = useWatch({ control: form.control, name: "links" });
  const selectedCount = links.filter(({ memberId }) => memberId !== "").length;
  const pending = form.formState.isSubmitting;

  async function onSubmit(values: BulkDiscordLinkFormValues) {
    try {
      const selected = {
        links: values.links.filter(({ memberId }) => memberId !== ""),
      };
      const saved = await confirmAccess.run({
        preview: async () => previewBulkDiscordLinks(selected),
        commit: async (approved) => commitBulkDiscordLinks(selected, approved),
        confirmLabel: "Zapisz powiązania",
      });
      if (saved !== null) {
        toast.success(`Zapisano powiązania: ${selected.links.length}`);
        setOpen(false);
        router.refresh();
      }
    } catch (error) {
      showActionError(error);
    }
  }

  return (
    <>
      {confirmAccess.dialog}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (pending) {
            return;
          }
          if (next) {
            form.reset({
              links: rows.map(({ id, memberId }) => ({
                accountId: id,
                memberId,
              })),
            });
          }
          setOpen(next);
        }}
      >
        <DialogTrigger asChild>
          <Button type="button" variant="outline" disabled={rows.length === 0}>
            Powiąż konta hurtowo…
          </Button>
        </DialogTrigger>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>Przejrzyj sugerowane powiązania Discorda</DialogTitle>
            <DialogDescription>
              Dopasowujemy zapisany nick Discorda oraz imię i nazwisko.
              Jednoznaczne dopasowania są wstępnie wybrane. Sprawdź każdy wybór,
              popraw go lub pomiń. Konflikty wymagają ręcznego wyboru. Pomijamy
              boty, ignorowane konta i osoby z powiązanym kontem.
            </DialogDescription>
          </DialogHeader>
          <form
            noValidate
            onSubmit={(event) => void form.handleSubmit(onSubmit)(event)}
            className="space-y-4"
          >
            <p className="text-muted-foreground text-sm">
              Do zapisania: {selectedCount} z {rows.length}. Puste wiersze
              pozostaną bez zmian. Jednorazowo możesz zapisać do 500 powiązań.
            </p>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Konto na Discordzie</TableHead>
                  <TableHead>Członek w HRowniku</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row, index) => (
                  <TableRow key={row.id}>
                    <TableCell className="align-top whitespace-normal">
                      <p className="font-medium">
                        {row.displayName ?? row.handle ?? "Nieznane konto"}
                      </p>
                      {row.handle === null ? null : (
                        <p className="text-muted-foreground text-xs">
                          @{row.handle}
                        </p>
                      )}
                      <Badge variant="secondary" className="mt-1">
                        {row.memberId === ""
                          ? "Sprawdź ręcznie"
                          : "Jednoznaczne dopasowanie"}
                      </Badge>
                      {row.suggestions.length > 0 ? (
                        <p className="text-muted-foreground mt-1 text-xs">
                          Podpowiedzi:{" "}
                          {row.suggestions
                            .map(
                              (suggestion) =>
                                `${suggestion.fullName} (${suggestion.reason === "account" ? "zapisany nick" : suggestion.reason === "exact" ? "imię i nazwisko" : "podobne nazwisko"}${linkedMemberIds.includes(suggestion.id) ? ", konto już powiązane" : ""})`,
                            )
                            .join(", ")}
                        </p>
                      ) : (
                        <p className="text-muted-foreground mt-1 text-xs">
                          Brak dopasowania
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="min-w-64 align-top">
                      <Controller
                        name={`links.${index}.memberId`}
                        control={form.control}
                        render={({ field, fieldState }) => (
                          <Field data-invalid={fieldState.invalid}>
                            <FieldLabel
                              htmlFor={`bulk-discord-${row.id}`}
                              className="sr-only"
                            >
                              Członek dla {row.displayName ?? row.handle}
                            </FieldLabel>
                            <Combobox
                              id={`bulk-discord-${row.id}`}
                              aria-invalid={fieldState.invalid}
                              value={field.value}
                              onValueChange={field.onChange}
                              options={options}
                              disabled={pending}
                              placeholder="Pomiń lub wybierz członka"
                              searchPlaceholder="Szukaj po imieniu lub nazwisku…"
                            />
                            {field.value === "" ? null : (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={pending}
                                onClick={() => {
                                  field.onChange("");
                                }}
                              >
                                Pomiń konto
                              </Button>
                            )}
                            {fieldState.invalid ? (
                              <FieldError errors={[fieldState.error]} />
                            ) : null}
                          </Field>
                        )}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <FieldError errors={[form.formState.errors.links]} />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => {
                  setOpen(false);
                }}
              >
                Anuluj
              </Button>
              <Button type="submit" disabled={pending || selectedCount === 0}>
                {pending ? "Sprawdzanie…" : `Zapisz wybrane (${selectedCount})`}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
