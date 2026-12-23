"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  AlertTriangle,
  Check,
  CircleAlert,
  Link2,
  Save,
  SkipForward,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import {
  commitBulkAccountLinks,
  previewBulkAccountLinks,
} from "@/actions/access";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
import { suggestBulkAccountMembers } from "@/lib/access/account-name-suggestions";
import type { BulkAccountMatch } from "@/lib/access/account-name-suggestions";
import type { ExternalAccountRow } from "@/lib/access/views";
import { handleFormSubmit } from "@/lib/form-submit";
import { bulkAccountLinkFormSchema } from "@/lib/schemas/access";
import type {
  BulkAccountLinkFormValues,
  BulkAccountLinkProvider,
} from "@/lib/schemas/access";
import { githubLoginSchema } from "@/lib/schemas/github";
import { showActionError } from "@/lib/show-action-error";
import { cn } from "@/lib/utils";

import { useAccessConfirmedSubmit } from "./use-access-confirmed-submit";

const matchPresentation: Record<
  BulkAccountMatch,
  { label: string; description: string; className: string; icon: typeof Check }
> = {
  conflict: {
    label: "Konflikt dopasowań",
    description:
      "Dane wskazują na kilka powiązań lub członek ma już konto. Wybierz ręcznie właściwą osobę.",
    className: "bg-destructive/5 ring-destructive/30",
    icon: CircleAlert,
  },
  none: {
    label: "Brak dopasowania",
    description:
      "Nie znaleźliśmy podpowiedzi. Wybierz członka lub pomiń konto.",
    className: "bg-destructive/5 ring-destructive/30",
    icon: CircleAlert,
  },
  similar: {
    label: "Podobne nazwisko",
    description:
      "Nazwisko ma inną pisownię. Sprawdź, do kogo należy konto, i wybierz członka.",
    className: "bg-warning/10 ring-warning/30",
    icon: AlertTriangle,
  },
  surname: {
    label: "Tylko nazwisko",
    description:
      "Zgadza się samo nazwisko. Sprawdź imię i wybierz właściwą osobę.",
    className: "bg-warning/10 ring-warning/30",
    icon: AlertTriangle,
  },
  account: {
    label: "Zgodny zapisany nick",
    description:
      "Zgadza się zapisany login lub nick. Przed zapisem sprawdź nazwę konta.",
    className: "bg-warning/10 ring-warning/30",
    icon: AlertTriangle,
  },
  exact: {
    label: "Zgodne imię i nazwisko",
    description: "Jednoznaczne dopasowanie imienia i nazwiska.",
    className: "",
    icon: Check,
  },
};

export function BulkAccountLinksDialog({
  provider,
  accounts,
  members,
  linkedMemberIds,
}: {
  provider: BulkAccountLinkProvider;
  accounts: ExternalAccountRow[];
  members: {
    id: string;
    fullName: string;
    discordHandleHint?: string | null;
    githubUsername?: string | null;
  }[];
  linkedMemberIds: string[];
}) {
  const providerName = provider === "discord" ? "Discorda" : "GitHuba";
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const confirmAccess = useAccessConfirmedSubmit();
  const rows = useMemo(
    () =>
      suggestBulkAccountMembers(
        accounts.filter(
          (account) =>
            !account.isBot &&
            account.disposition === "unmatched" &&
            (provider !== "github" ||
              githubLoginSchema.safeParse(account.handle).success),
        ),
        members,
        linkedMemberIds,
        provider,
      ),
    [accounts, members, linkedMemberIds, provider],
  );
  const options = useMemo(
    () =>
      members
        .filter(({ id }) => !linkedMemberIds.includes(id))
        .map(({ id, fullName }) => ({ value: id, label: fullName })),
    [members, linkedMemberIds],
  );
  const form = useForm<BulkAccountLinkFormValues>({
    resolver: zodResolver(bulkAccountLinkFormSchema),
    defaultValues: { links: [] },
  });
  const links = useWatch({ control: form.control, name: "links" });
  const selectedCount = links.filter(({ memberId }) => memberId !== "").length;
  const pending = form.formState.isSubmitting;

  async function onSubmit(values: BulkAccountLinkFormValues) {
    try {
      const selected = {
        links: values.links.filter(({ memberId }) => memberId !== ""),
      };
      const saved = await confirmAccess.run({
        preview: async () => previewBulkAccountLinks(provider, selected),
        commit: async (approved) =>
          commitBulkAccountLinks(provider, selected, approved),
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
            <Link2 aria-hidden="true" data-icon="inline-start" />
            Powiąż konta hurtowo…
          </Button>
        </DialogTrigger>
        <DialogContent className="flex max-h-[90dvh] flex-col overflow-hidden sm:max-w-4xl">
          <DialogHeader className="shrink-0">
            <DialogTitle>
              Przejrzyj sugerowane powiązania {providerName}
            </DialogTitle>
            <DialogDescription>
              Dopasowujemy{" "}
              {provider === "discord"
                ? "zapisany nick Discorda"
                : "zapisany login GitHuba"}{" "}
              oraz imię i nazwisko. Jednoznaczne dopasowania są wstępnie
              wybrane. Sprawdź każdy wybór, popraw go lub pomiń. Konflikty
              wymagają ręcznego wyboru. Pomijamy boty, ignorowane konta i osoby
              z powiązanym kontem. Najpierw pokazujemy konta wymagające uwagi, a
              pełne dopasowania na końcu.
              {provider === "github"
                ? " Zaproszenia znane tylko z adresu e-mail pomijamy do czasu ustalenia loginu GitHub. Jeśli brakuje nazw profili, uruchom ponownie skanowanie GitHuba."
                : null}
            </DialogDescription>
          </DialogHeader>
          <form
            noValidate
            onSubmit={handleFormSubmit(form, onSubmit)}
            className="flex min-h-0 flex-col gap-4"
          >
            <p className="text-muted-foreground shrink-0 text-sm">
              Do zapisania: {selectedCount} z {rows.length}. Puste wiersze
              pozostaną bez zmian. Jednorazowo możesz zapisać do 500 powiązań.
            </p>
            <div
              role="region"
              aria-label={`Sugerowane powiązania kont ${providerName}`}
              className="min-h-0 [scrollbar-gutter:stable] overflow-y-auto overscroll-contain px-1 py-1"
            >
              <div className="space-y-3">
                {rows.map((row, index) => {
                  const presentation = matchPresentation[row.match];
                  const Icon = presentation.icon;
                  const severity =
                    row.match === "conflict" || row.match === "none"
                      ? "text-destructive"
                      : row.match === "exact"
                        ? "text-muted-foreground"
                        : "text-warning";

                  return (
                    <Card
                      key={row.id}
                      size="sm"
                      className={presentation.className}
                    >
                      <CardContent className="grid gap-4 sm:grid-cols-2">
                        <div className="min-w-0 space-y-2">
                          <div>
                            <p className="font-medium">
                              {row.displayName ??
                                row.handle ??
                                "Nieznane konto"}
                            </p>
                            {row.handle === null ? null : (
                              <p className="text-muted-foreground text-xs">
                                @{row.handle}
                              </p>
                            )}
                          </div>
                          <Badge
                            variant="outline"
                            className={cn("h-auto whitespace-normal", severity)}
                          >
                            <Icon aria-hidden="true" />
                            {presentation.label}
                          </Badge>
                          <p className={cn("text-xs", severity)}>
                            {presentation.description}
                          </p>
                          {row.suggestions.length > 0 ? (
                            <p className="text-muted-foreground mt-1 text-xs">
                              Podpowiedzi:{" "}
                              {row.suggestions
                                .map(
                                  (suggestion) =>
                                    `${suggestion.fullName} (${suggestion.reason === "account" ? "zapisany nick" : suggestion.reason === "exact" ? "imię i nazwisko" : suggestion.reason === "surname" ? "zgodne nazwisko" : "podobne nazwisko"}${linkedMemberIds.includes(suggestion.id) ? ", konto już powiązane" : ""})`,
                                )
                                .join(", ")}
                            </p>
                          ) : null}
                        </div>
                        <div className="min-w-0">
                          <Controller
                            name={`links.${index}.memberId`}
                            control={form.control}
                            render={({ field, fieldState }) => (
                              <Field data-invalid={fieldState.invalid}>
                                <FieldLabel
                                  htmlFor={`bulk-${provider}-${row.id}`}
                                >
                                  Członek w HRowniku
                                </FieldLabel>
                                <Combobox
                                  id={`bulk-${provider}-${row.id}`}
                                  aria-label={`Członek dla ${row.displayName ?? row.handle ?? "nieznanego konta"}`}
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
                                    variant="outline"
                                    size="sm"
                                    className="w-fit"
                                    disabled={pending}
                                    onClick={() => {
                                      field.onChange("");
                                    }}
                                  >
                                    <SkipForward
                                      aria-hidden="true"
                                      data-icon="inline-start"
                                    />
                                    Pomiń konto
                                  </Button>
                                )}
                                {fieldState.invalid ? (
                                  <FieldError errors={[fieldState.error]} />
                                ) : null}
                              </Field>
                            )}
                          />
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            </div>
            <FieldError errors={[form.formState.errors.links]} />
            <DialogFooter className="shrink-0">
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => {
                  setOpen(false);
                }}
              >
                <X aria-hidden="true" data-icon="inline-start" />
                Anuluj
              </Button>
              <Button type="submit" disabled={pending || selectedCount === 0}>
                <Save aria-hidden="true" data-icon="inline-start" />
                {pending ? "Sprawdzanie…" : `Zapisz wybrane (${selectedCount})`}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
