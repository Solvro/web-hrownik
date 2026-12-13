"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { LogIn } from "lucide-react";
import { Controller, useForm } from "react-hook-form";

import { Button } from "@/components/ui/button";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth-client";
import { handleFormSubmit } from "@/lib/form-submit";
import type { EmailLoginValues } from "@/lib/schemas/auth";
import { emailLoginSchema } from "@/lib/schemas/auth";
import { showActionError } from "@/lib/show-action-error";

const loginInputClassName =
  "border-foreground/45 focus-visible:border-foreground focus-visible:ring-foreground/25";

export function EmailLoginForm() {
  const form = useForm<EmailLoginValues>({
    resolver: zodResolver(emailLoginSchema),
    defaultValues: { email: "", password: "" },
  });
  const { isSubmitting } = form.formState;

  async function onSubmit(values: EmailLoginValues) {
    try {
      const { error } = await authClient.signIn.email({
        ...values,
        callbackURL: "/",
      });
      if (error !== null) {
        showActionError(error.code ?? error);
      }
    } catch (error) {
      showActionError(error);
    }
  }

  return (
    <form method="post" noValidate onSubmit={handleFormSubmit(form, onSubmit)}>
      <FieldGroup className="gap-4">
        <Controller
          name="email"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="login-email">Adres e-mail</FieldLabel>
              <Input
                {...field}
                id="login-email"
                type="email"
                placeholder="hr@solvro.pl"
                className={loginInputClassName}
                autoComplete="username"
                aria-invalid={fieldState.invalid}
                aria-describedby={
                  fieldState.invalid ? "login-email-error" : undefined
                }
              />
              {fieldState.invalid ? (
                <FieldError
                  id="login-email-error"
                  errors={[fieldState.error]}
                />
              ) : null}
            </Field>
          )}
        />
        <Controller
          name="password"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="login-password">Hasło</FieldLabel>
              <Input
                {...field}
                id="login-password"
                type="password"
                className={loginInputClassName}
                autoComplete="current-password"
                aria-invalid={fieldState.invalid}
                aria-describedby={
                  fieldState.invalid ? "login-password-error" : undefined
                }
              />
              {fieldState.invalid ? (
                <FieldError
                  id="login-password-error"
                  errors={[fieldState.error]}
                />
              ) : null}
            </Field>
          )}
        />
        <Button type="submit" size="lg" disabled={isSubmitting}>
          <LogIn aria-hidden="true" data-icon="inline-start" />
          {isSubmitting ? "Logowanie…" : "Zaloguj się"}
        </Button>
      </FieldGroup>
    </form>
  );
}
