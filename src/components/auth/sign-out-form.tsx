"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft } from "lucide-react";
import { useForm } from "react-hook-form";
import * as z from "zod";

import { signOutAction } from "@/actions/auth";
import { Button } from "@/components/ui/button";
import { handleFormSubmit } from "@/lib/form-submit";

const signOutSchema = z.object({});

export function SignOutForm() {
  const form = useForm<z.infer<typeof signOutSchema>>({
    resolver: zodResolver(signOutSchema),
    defaultValues: {},
  });

  return (
    <form
      noValidate
      onSubmit={handleFormSubmit(form, async () => {
        await signOutAction();
      })}
      className="mt-6"
    >
      <Button
        type="submit"
        variant="outline"
        className="w-full"
        disabled={form.formState.isSubmitting}
      >
        <ArrowLeft aria-hidden="true" data-icon="inline-start" />
        Wróć do logowania
      </Button>
    </form>
  );
}
