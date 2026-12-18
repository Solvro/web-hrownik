"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Check, Copy, KeyRound, X } from "lucide-react";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";

import { createApiKey } from "@/actions/api-keys";
import { Button } from "@/components/ui/button";
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { handleFormSubmit } from "@/lib/form-submit";
import type { ApiKeyFormValues } from "@/lib/schemas/api-keys";
import { apiKeyFormSchema } from "@/lib/schemas/api-keys";
import { showActionError } from "@/lib/show-action-error";

export function CreateApiKeyDialog({ onClose }: { onClose: () => void }) {
  const [created, setCreated] = useState<{
    name: string;
    secret: string;
  } | null>(null);

  return created === null ? (
    <ApiKeyNameForm onCreated={setCreated} />
  ) : (
    <RevealSecretContent
      name={created.name}
      secret={created.secret}
      onClose={() => {
        setCreated(null);
        onClose();
      }}
    />
  );
}

function ApiKeyNameForm({
  onCreated,
}: {
  onCreated: (created: { name: string; secret: string }) => void;
}) {
  const form = useForm<ApiKeyFormValues>({
    resolver: zodResolver(apiKeyFormSchema),
    defaultValues: { name: "", access: "read" },
  });

  async function onSubmit(values: ApiKeyFormValues) {
    try {
      const result = await createApiKey(values);
      form.reset();
      onCreated({ name: result.name, secret: result.secret });
    } catch (error) {
      showActionError(error);
    }
  }

  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Nowy klucz API</DialogTitle>
        <DialogDescription>
          Klucz daje dostęp do danych przez /api/v1. Zostanie pokazany tylko
          raz, zaraz po wygenerowaniu.
        </DialogDescription>
      </DialogHeader>
      <form onSubmit={handleFormSubmit(form, onSubmit)} noValidate>
        <FieldGroup>
          <Controller
            name="name"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>Nazwa</FieldLabel>
                <Input
                  {...field}
                  id={field.name}
                  placeholder="np. Integracja Discord"
                  aria-invalid={fieldState.invalid}
                />
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
              </Field>
            )}
          />
          <Controller
            name="access"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>Dostęp</FieldLabel>
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger
                    id={field.name}
                    aria-invalid={fieldState.invalid}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="read">Tylko odczyt</SelectItem>
                    <SelectItem value="write">Odczyt i zapis</SelectItem>
                  </SelectContent>
                </Select>
                <FieldDescription>
                  {field.value === "write"
                    ? "Klucz będzie wprowadzać zmiany w Twoim imieniu, z Twoimi aktualnymi uprawnieniami. Może też wysyłać zaproszenia na Discordzie i GitHubie."
                    : "Klucz pozwoli tylko odczytywać dane."}
                </FieldDescription>
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
              </Field>
            )}
          />
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                <X aria-hidden="true" data-icon="inline-start" />
                Anuluj
              </Button>
            </DialogClose>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              <KeyRound aria-hidden="true" data-icon="inline-start" />
              Wygeneruj
            </Button>
          </DialogFooter>
        </FieldGroup>
      </form>
    </DialogContent>
  );
}

function RevealSecretContent({
  name,
  secret,
  onClose,
}: {
  name: string;
  secret: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);

  async function copySecret() {
    await navigator.clipboard.writeText(secret);
    setCopied(true);
    setTimeout(() => {
      setCopied(false);
    }, 2000);
  }

  return (
    <DialogContent
      showCloseButton={false}
      onInteractOutside={(event) => {
        event.preventDefault();
      }}
      onEscapeKeyDown={(event) => {
        event.preventDefault();
      }}
    >
      <DialogHeader>
        <DialogTitle>Klucz „{name}” gotowy</DialogTitle>
        <DialogDescription>
          To jedyny moment, w którym zobaczysz ten klucz. Skopiuj go teraz — po
          zamknięciu tego okna nie będzie już dostępny.
        </DialogDescription>
      </DialogHeader>
      <div className="flex items-center gap-2">
        <code className="bg-muted flex-1 overflow-x-auto rounded-md border px-3 py-2 text-sm break-all">
          {secret}
        </code>
        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={() => void copySecret()}
          aria-label="Skopiuj klucz"
        >
          {copied ? <Check /> : <Copy />}
        </Button>
      </div>
      <DialogFooter>
        <Button type="button" onClick={onClose}>
          <Check aria-hidden="true" data-icon="inline-start" />
          Skopiowałem, zamknij
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
