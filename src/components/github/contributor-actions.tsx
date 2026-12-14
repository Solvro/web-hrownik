"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowRight, EyeOff, Link2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";

import {
  commitContributorLink,
  ignoreGithubContributor,
  previewContributorLink,
} from "@/actions/github";
import { useAccessConfirmedSubmit } from "@/components/access/use-access-confirmed-submit";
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
import type { IgnoreExternalAccountValues } from "@/lib/schemas/access";
import { ignoreExternalAccountSchema } from "@/lib/schemas/access";
import { showActionError } from "@/lib/show-action-error";

function LinkContributorDialog({
  login,
  members,
}: {
  login: string;
  members: { id: string; fullName: string }[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [memberId, setMemberId] = useState("");
  const confirmAccess = useAccessConfirmedSubmit();

  async function link() {
    try {
      const saved = await confirmAccess.run({
        preview: async () => previewContributorLink(login, memberId),
        commit: async (approved) =>
          commitContributorLink(login, memberId, approved),
        confirmLabel: "Powiąż",
      });
      if (saved !== null) {
        toast.success("Konto powiązane z członkiem");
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
        <Button type="button" size="sm" variant="outline" className="h-7">
          <Link2 aria-hidden="true" data-icon="inline-start" />
          Powiąż z członkiem…
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Powiąż @{login} z członkiem</DialogTitle>
          <DialogDescription>
            Zapiszemy login w profilu członka i przypiszemy mu dotychczasową
            aktywność z tego konta.
          </DialogDescription>
        </DialogHeader>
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
            disabled={memberId === ""}
            onClick={() => void link()}
          >
            <ArrowRight aria-hidden="true" data-icon="inline-start" />
            Dalej
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function IgnoreContributorDialog({ login }: { login: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const form = useForm<IgnoreExternalAccountValues>({
    resolver: zodResolver(ignoreExternalAccountSchema),
    defaultValues: { reason: "zewnętrzny kontrybutor" },
  });

  async function onSubmit(values: IgnoreExternalAccountValues) {
    try {
      await ignoreGithubContributor(login, values);
      toast.success("Kontrybutor zignorowany");
      setOpen(false);
      router.refresh();
    } catch (error) {
      showActionError(error);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="h-7">
          <EyeOff aria-hidden="true" data-icon="inline-start" />
          Ignoruj
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Ignoruj @{login}</DialogTitle>
          <DialogDescription>
            Konto zniknie z listy kontrybutorów. Na GitHubie nic się nie zmieni.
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
                  placeholder="np. zewnętrzny kontrybutor, bot"
                  aria-invalid={fieldState.invalid}
                />
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
              </Field>
            )}
          />
          <DialogFooter className="mt-4">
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

/** Board actions of one contributor row. */
export function ContributorActions({
  login,
  members,
}: {
  login: string;
  members: { id: string; fullName: string }[];
}) {
  return (
    <>
      <LinkContributorDialog login={login} members={members} />
      <IgnoreContributorDialog login={login} />
    </>
  );
}
