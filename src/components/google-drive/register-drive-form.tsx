"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";

import { registerGoogleDrive } from "@/actions/google-drive";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { handleFormSubmit } from "@/lib/form-submit";
import type { DriveFormValues } from "@/lib/schemas/google-drive";
import { driveFormSchema } from "@/lib/schemas/google-drive";
import { showActionError } from "@/lib/show-action-error";

export function RegisterDriveForm() {
  const router = useRouter();
  const form = useForm<DriveFormValues>({
    resolver: zodResolver(driveFormSchema),
    defaultValues: { link: "" },
  });
  const pending = form.formState.isSubmitting;

  async function onSubmit(values: DriveFormValues) {
    try {
      const { name } = await registerGoogleDrive(values);
      toast.success(`Dodano dysk „${name}”`);
      form.reset();
      router.refresh();
    } catch (error) {
      showActionError(error);
    }
  }

  return (
    <form noValidate onSubmit={handleFormSubmit(form, onSubmit)}>
      <Controller
        name="link"
        control={form.control}
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid}>
            <FieldLabel htmlFor={field.name}>
              Link do dysku współdzielonego
            </FieldLabel>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                {...field}
                id={field.name}
                placeholder="https://drive.google.com/drive/folders/…"
                aria-invalid={fieldState.invalid}
              />
              <Button type="submit" disabled={pending}>
                {pending ? <Spinner /> : <Plus data-icon="inline-start" />}
                Dodaj dysk
              </Button>
            </div>
            {fieldState.invalid ? (
              <FieldError errors={[fieldState.error]} />
            ) : null}
          </Field>
        )}
      />
    </form>
  );
}
