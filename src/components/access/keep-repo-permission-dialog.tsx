"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { Check, ShieldCheck, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";

import { keepRepoPermission } from "@/actions/access";
import { Button } from "@/components/ui/button";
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
import { Textarea } from "@/components/ui/textarea";
import { handleFormSubmit } from "@/lib/form-submit";
import type { KeepRepoPermissionValues } from "@/lib/schemas/access";
import { keepRepoPermissionSchema } from "@/lib/schemas/access";
import { showActionError } from "@/lib/show-action-error";

/** „Zostaw": keeps a team's repository permission as it is on GitHub. */
export function KeepRepoPermissionDialog({
  teamId,
  repoId,
  teamLabel,
  repoName,
  actual,
  expected,
}: {
  teamId: string;
  repoId: string;
  teamLabel: string;
  repoName: string;
} & Pick<KeepRepoPermissionValues, "actual" | "expected">) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const form = useForm<KeepRepoPermissionValues>({
    resolver: zodResolver(keepRepoPermissionSchema),
    defaultValues: { teamId, repoId, actual, expected, reason: "" },
  });

  async function onSubmit(values: KeepRepoPermissionValues) {
    try {
      await keepRepoPermission(values);
      toast.success("Zostawiono bez zmian");
      setOpen(false);
      router.refresh();
    } catch (error) {
      showActionError(error);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          form.reset({ teamId, repoId, actual, expected, reason: "" });
        }
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline">
          <ShieldCheck aria-hidden="true" data-icon="inline-start" />
          Zostaw
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Zostawić uprawnienia?</DialogTitle>
          <DialogDescription>
            Na GitHubie nic się nie zmieni. HRownik przestanie proponować zmianę
            dostępu zespołu {teamLabel} do {repoName}, dopóki nie zmieni się ten
            dostęp albo to, czego HRownik oczekuje. Wyjątek możesz usunąć w
            zakładce Wyjątki.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={handleFormSubmit(form, onSubmit)}
        >
          <Controller
            name="reason"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>Powód</FieldLabel>
                <Textarea
                  {...field}
                  id={field.name}
                  aria-invalid={fieldState.invalid}
                />
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
              </Field>
            )}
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
            <Button type="submit" disabled={form.formState.isSubmitting}>
              <Check aria-hidden="true" data-icon="inline-start" />
              Zostaw
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
