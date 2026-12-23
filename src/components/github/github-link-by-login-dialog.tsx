"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, ArrowRight, Link2, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import * as z from "zod";

import type { GithubAccountLookup } from "@/actions/github";
import {
  commitContributorLink,
  lookupGithubAccountForLink,
  previewContributorLink,
} from "@/actions/github";
import { useAccessConfirmedSubmit } from "@/components/access/use-access-confirmed-submit";
import { Avatar, AvatarImage } from "@/components/ui/avatar";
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
import { handleFormSubmit } from "@/lib/form-submit";
import { githubLoginSchema } from "@/lib/schemas/github";
import { showActionError } from "@/lib/show-action-error";

const formSchema = z.object({ login: githubLoginSchema });

/**
 * Links a member to a GitHub account typed by login: the server resolves it,
 * the board confirms who it is, then the usual diff shows what changes.
 */
export function GithubLinkByLoginDialog({
  members,
}: {
  members: { id: string; fullName: string }[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [lookup, setLookup] = useState<GithubAccountLookup | null>(null);
  const [memberId, setMemberId] = useState("");
  const confirmAccess = useAccessConfirmedSubmit();
  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: { login: "" },
  });

  function reset(next: boolean) {
    setOpen(next);
    if (!next) {
      setLookup(null);
      setMemberId("");
      form.reset();
    }
  }

  async function find(values: z.infer<typeof formSchema>) {
    try {
      const found = await lookupGithubAccountForLink(values.login);
      if (found === null) {
        form.setError("login", { message: "Nie ma takiego konta na GitHubie" });
        return;
      }
      setLookup(found);
    } catch (error) {
      showActionError(error);
    }
  }

  async function link() {
    if (lookup === null) {
      return;
    }
    try {
      // Same path as linking a contributor: also sets the member's login,
      // checks it against other members and re-attributes past activity.
      const { handle } = lookup.newAccount;
      const saved = await confirmAccess.run({
        preview: async () => previewContributorLink(handle, memberId),
        commit: async (approved) =>
          commitContributorLink(handle, memberId, approved),
        confirmLabel: "Powiąż",
      });
      if (saved !== null) {
        toast.success("Konto powiązane");
        reset(false);
        router.refresh();
      }
    } catch (error) {
      showActionError(error);
    }
  }

  return (
    <Dialog open={open} onOpenChange={reset}>
      {confirmAccess.dialog}
      <DialogTrigger asChild>
        <Button type="button" variant="outline">
          <Link2 aria-hidden="true" data-icon="inline-start" />
          Powiąż po loginie…
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Powiąż członka z kontem GitHub</DialogTitle>
          <DialogDescription>
            Wpisz login, sprawdź, czy to właściwa osoba, i wybierz członka.
          </DialogDescription>
        </DialogHeader>
        {lookup === null ? (
          <form
            noValidate
            className="space-y-4"
            onSubmit={handleFormSubmit(form, find)}
          >
            <Controller
              name="login"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor={field.name}>Login GitHub</FieldLabel>
                  <Input
                    {...field}
                    id={field.name}
                    placeholder="nazwa-uzytkownika"
                    aria-invalid={fieldState.invalid}
                  />
                  {fieldState.invalid ? (
                    <FieldError errors={[fieldState.error]} />
                  ) : null}
                </Field>
              )}
            />
            <DialogFooter>
              <Button type="submit" disabled={form.formState.isSubmitting}>
                <Search aria-hidden="true" data-icon="inline-start" />
                Szukaj
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center gap-3 rounded-md border p-3">
              <Avatar>
                <AvatarImage src={lookup.avatarUrl} alt="" />
              </Avatar>
              <div className="text-sm">
                <p className="font-medium">
                  @{lookup.newAccount.handle}
                  {lookup.newAccount.displayName === null
                    ? ""
                    : ` (${lookup.newAccount.displayName})`}
                </p>
                <p className="text-muted-foreground">
                  Konto założone {lookup.createdAt.toLocaleDateString("pl-PL")}
                </p>
              </div>
            </div>
            {lookup.linkedMember === null ? null : (
              <p className="text-destructive text-sm">
                To konto jest już powiązane z członkiem:{" "}
                {lookup.linkedMember.fullName}. Najpierw je odłącz.
              </p>
            )}
            <Combobox
              aria-label="Członek"
              options={members.map((option) => ({
                value: option.id,
                label: option.fullName,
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
                  setLookup(null);
                }}
              >
                <ArrowLeft aria-hidden="true" data-icon="inline-start" />
                Wstecz
              </Button>
              <Button
                type="button"
                disabled={memberId === "" || lookup.linkedMember !== null}
                onClick={() => void link()}
              >
                <ArrowRight aria-hidden="true" data-icon="inline-start" />
                Dalej
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
