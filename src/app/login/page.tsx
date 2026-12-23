"use client";

import { LoginCard } from "@/components/auth/login-card";
import { LoginMethodButton } from "@/components/auth/login-method-button";
import { authClient } from "@/lib/auth-client";

export default function LoginPage() {
  return (
    <LoginCard description="Wybierz metodę logowania">
      <div className="flex flex-col gap-4">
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
        {process.env.NODE_ENV === "development" && (
          <LoginMethodButton
            method="email"
            variant="outline"
            href="/login/email"
          >
            Logowanie deweloperskie
          </LoginMethodButton>
        )}
      </div>
    </LoginCard>
  );
}
