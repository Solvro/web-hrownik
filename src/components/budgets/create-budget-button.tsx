"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { createOrganizationBudget } from "@/actions/budgets";
import { Button } from "@/components/ui/button";
import { showActionError } from "@/lib/show-action-error";

export function CreateBudgetButton({ year }: { year: number }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  return (
    <Button
      type="button"
      disabled={pending}
      onClick={() => {
        setPending(true);
        createOrganizationBudget(year)
          .then(() => {
            router.refresh();
          })
          .catch(showActionError)
          .finally(() => {
            setPending(false);
          });
      }}
    >
      <Plus aria-hidden="true" data-icon="inline-start" />
      {pending ? "Tworzę…" : `Utwórz budżet na rok ${year}`}
    </Button>
  );
}
