"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowRight, Check, Pencil, Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";

import { commitAccountLink, previewAccountLink } from "@/actions/access";
import { useAccessConfirmedSubmit } from "@/components/access/use-access-confirmed-submit";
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
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { handleFormSubmit } from "@/lib/form-submit";
import type { GoogleAddressFormValues } from "@/lib/schemas/google-drive";
import { googleAddressFormSchema } from "@/lib/schemas/google-drive";
import { showActionError } from "@/lib/show-action-error";

/** Saves a member's Google address, after showing what changes on the drives. */
function useSaveAddress(memberId: string) {
  const router = useRouter();
  const confirmAccess = useAccessConfirmedSubmit();

  return async (email: string): Promise<boolean> => {
    const address = email.toLowerCase();
    const input = {
      newAccount: {
        provider: "google_drive" as const,
        externalId: address,
        handle: address,
        displayName: null,
      },
    };
    try {
      const saved = await confirmAccess.run({
        preview: async () => previewAccountLink(input, memberId),
        commit: async (approved) =>
          commitAccountLink(input, memberId, approved),
      });
      if (saved === null) {
        return false;
      }
      toast.success("Zapisano adres Google");
      router.refresh();
      return true;
    } catch (error) {
      showActionError(error);
      return false;
    }
  };
}

/** One click to confirm the student address HRownik proposes. */
export function UseProposedAddressButton({
  memberId,
  address,
  className,
}: {
  memberId: string;
  address: string;
  className?: string;
}) {
  const save = useSaveAddress(memberId);
  const [pending, setPending] = useState(false);

  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={pending}
      className={className}
      onClick={() => {
        setPending(true);
        void save(address).finally(() => {
          setPending(false);
        });
      }}
    >
      <Check aria-hidden="true" data-icon="inline-start" />
      Użyj adresu {address}
    </Button>
  );
}

export function GoogleAddressDialog({
  memberId,
  address,
}: {
  memberId: string;
  /** The address in use, if any. */
  address: string | null;
}) {
  const [open, setOpen] = useState(false);
  const save = useSaveAddress(memberId);
  const form = useForm<GoogleAddressFormValues>({
    resolver: zodResolver(googleAddressFormSchema),
    defaultValues: { email: address ?? "" },
  });

  async function onSubmit({ email }: GoogleAddressFormValues) {
    if (await save(email)) {
      setOpen(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          form.reset({ email: address ?? "" });
        }
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline">
          {address === null ? (
            <Plus aria-hidden="true" data-icon="inline-start" />
          ) : (
            <Pencil aria-hidden="true" data-icon="inline-start" />
          )}
          {address === null ? "Dodaj adres Google" : "Zmień adres Google"}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Adres Google</DialogTitle>
          <DialogDescription>
            Na ten adres HRownik udostępnia dyski. Przed zapisaniem zobaczysz,
            jakie dostępy się zmienią.
          </DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={handleFormSubmit(form, onSubmit)}>
          <Controller
            name="email"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>Adres e-mail</FieldLabel>
                <Input
                  {...field}
                  id={field.name}
                  type="email"
                  aria-invalid={fieldState.invalid}
                />
                <FieldDescription>
                  Adres studencki albo inne konto Google tej osoby.
                </FieldDescription>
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
              <ArrowRight aria-hidden="true" data-icon="inline-start" />
              Dalej
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
