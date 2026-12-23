"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Pencil, Plus, Save, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";

import {
  createBudgetCategory,
  deleteBudgetCategory,
  renameBudgetCategory,
} from "@/actions/budgets";
import { DeleteButton } from "@/components/delete-button";
import { Badge } from "@/components/ui/badge";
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
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { BudgetEntryType } from "@/lib/budgets/rules";
import { entryTypeLabels } from "@/lib/budgets/rules";
import { handleFormSubmit } from "@/lib/form-submit";
import { declineNumeric } from "@/lib/polish";
import type { BudgetCategoryFormValues } from "@/lib/schemas/budgets";
import { budgetCategoryFormSchema } from "@/lib/schemas/budgets";
import { showActionError } from "@/lib/show-action-error";

interface CategoryRow {
  id: string;
  name: string;
  type: BudgetEntryType;
  uses: number;
}

function NewCategoryForm() {
  const router = useRouter();
  const form = useForm<BudgetCategoryFormValues>({
    resolver: zodResolver(budgetCategoryFormSchema),
    defaultValues: { name: "", type: "expense" },
  });

  async function onSubmit(values: BudgetCategoryFormValues) {
    try {
      await createBudgetCategory(values);
      form.reset({ name: "", type: values.type });
      router.refresh();
    } catch (error) {
      showActionError(error);
    }
  }

  return (
    <form
      onSubmit={handleFormSubmit(form, onSubmit)}
      noValidate
      className="flex flex-col gap-3 sm:flex-row sm:items-start"
    >
      <Controller
        name="name"
        control={form.control}
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid} className="sm:max-w-xs">
            <FieldLabel htmlFor="new-category-name">Nowa kategoria</FieldLabel>
            <Input
              {...field}
              id="new-category-name"
              aria-invalid={fieldState.invalid}
            />
            {fieldState.invalid ? (
              <FieldError errors={[fieldState.error]} />
            ) : null}
          </Field>
        )}
      />
      <Controller
        name="type"
        control={form.control}
        render={({ field }) => (
          <Field className="sm:w-40">
            <FieldLabel htmlFor="new-category-type">Rodzaj</FieldLabel>
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger id="new-category-type" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(entryTypeLabels).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
      />
      <Button
        type="submit"
        className="sm:mt-6"
        disabled={form.formState.isSubmitting}
      >
        <Plus aria-hidden="true" data-icon="inline-start" />
        Dodaj
      </Button>
    </form>
  );
}

const renameSchema = budgetCategoryFormSchema.pick({ name: true });

function RenameDialog({ category }: { category: CategoryRow }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const form = useForm<{ name: string }>({
    resolver: zodResolver(renameSchema),
    defaultValues: { name: category.name },
  });

  async function onSubmit(values: { name: string }) {
    try {
      await renameBudgetCategory(category.id, values.name);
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
          form.reset({ name: category.name });
        }
      }}
    >
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={`Zmień nazwę kategorii: ${category.name}`}
        >
          <Pencil aria-hidden="true" data-icon="inline-start" />
          Zmień nazwę
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={handleFormSubmit(form, onSubmit)} noValidate>
          <DialogHeader>
            <DialogTitle>Zmień nazwę kategorii</DialogTitle>
            <DialogDescription>
              Nowa nazwa pojawi się przy wszystkich pozycjach tej kategorii.
            </DialogDescription>
          </DialogHeader>
          <div className="py-4">
            <Controller
              name="name"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="rename-category">Nazwa</FieldLabel>
                  <Input
                    {...field}
                    id="rename-category"
                    aria-invalid={fieldState.invalid}
                  />
                  {fieldState.invalid ? (
                    <FieldError errors={[fieldState.error]} />
                  ) : null}
                </Field>
              )}
            />
          </div>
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
              <Save aria-hidden="true" data-icon="inline-start" />
              Zapisz
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function BudgetCategoryManager({
  categories,
}: {
  categories: CategoryRow[];
}) {
  return (
    <div className="space-y-6">
      <NewCategoryForm />
      <ul className="divide-y rounded-lg border">
        {categories.map((category) => (
          <li
            key={category.id}
            className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <p className="font-medium wrap-break-word">{category.name}</p>
              <p className="text-muted-foreground mt-1 flex flex-wrap items-center gap-2 text-sm">
                <Badge variant="secondary">
                  {entryTypeLabels[category.type]}
                </Badge>
                {category.uses === 0
                  ? "nieużywana"
                  : declineNumeric(category.uses, "pozycja")}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <RenameDialog category={category} />
              {category.uses === 0 ? (
                <DeleteButton
                  size="sm"
                  ariaLabel={`Usuń kategorię: ${category.name}`}
                  hasAccessProviders={false}
                  action={async () => deleteBudgetCategory(category.id)}
                  confirmMessage={`Na pewno usunąć kategorię "${category.name}"?`}
                >
                  Usuń
                </DeleteButton>
              ) : (
                <span className="text-muted-foreground text-xs">
                  Używanej kategorii nie można usunąć
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
