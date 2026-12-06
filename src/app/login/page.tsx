"use client";

import Image from "next/image";

import logoMono from "@/assets/logo-mono.svg";
import { EmailLoginForm } from "@/components/auth/email-login-form";
import { LoginMethodButton } from "@/components/auth/login-method-button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { FieldGroup, FieldSeparator } from "@/components/ui/field";
import { authClient } from "@/lib/auth-client";

const logoMonoSource = logoMono as unknown as string;

export default function LoginPage() {
  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <Card className="bg-background w-full max-w-sm">
        <CardHeader className="items-center justify-center text-center">
          <span className="text-sidebar-primary-foreground mb-2 flex size-12 w-full shrink-0 items-center justify-center rounded-xl">
            <Image
              src={logoMonoSource}
              alt=""
              className="size-10"
              aria-hidden="true"
            />
          </span>
          <CardTitle className="text-xl">Zaloguj się do HRownika</CardTitle>
          <CardDescription>Wybierz metodę logowania</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <FieldGroup className="gap-3">
            <LoginMethodButton
              method="keycloak"
              variant="default"
              onClick={() => {
                void authClient.signIn.oauth2({
                  providerId: "keycloak",
                  callbackURL: "/",
                });
              }}
            >
              Zaloguj przez Solvro Auth
            </LoginMethodButton>
            <LoginMethodButton
              method="usos"
              variant="outline"
              onClick={() => {
                void authClient.signIn.usos({ callbackURL: "/" });
              }}
            >
              Zaloguj przez USOS
            </LoginMethodButton>
          </FieldGroup>
          {process.env.NODE_ENV === "development" && (
            <>
              <FieldSeparator>Tryb deweloperski</FieldSeparator>
              <EmailLoginForm />
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
