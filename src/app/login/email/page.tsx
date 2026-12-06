import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { EmailLoginForm } from "@/components/auth/email-login-form";
import { LoginCard } from "@/components/auth/login-card";
import { Button } from "@/components/ui/button";

export default function EmailLoginPage() {
  if (process.env.NODE_ENV !== "development") {
    notFound();
  }

  return (
    <LoginCard description="Tryb deweloperski">
      <EmailLoginForm />
      <div className="text-center">
        <Button
          asChild
          size="sm"
          variant="link"
          className="text-muted-foreground hover:text-foreground"
        >
          <Link href="/login">
            <ArrowLeft
              aria-hidden="true"
              className="motion-safe:transition-transform motion-safe:group-hover/button:-translate-x-1 motion-safe:group-focus-visible/button:-translate-x-1"
            />
            Wróć do metod logowania
          </Link>
        </Button>
      </div>
    </LoginCard>
  );
}
