"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import * as z from "zod";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { handleFormSubmit } from "@/lib/form-submit";

const formSchema = z.object({ createGithubTeams: z.boolean() });

interface Question {
  title: string;
  checkboxLabel: string;
  submitLabel: string;
}

function ConfirmForm({
  question,
  onAnswer,
}: {
  question: Question;
  onAnswer: (createGithubTeams: boolean | null) => void;
}) {
  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: { createGithubTeams: true },
  });
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={handleFormSubmit(form, ({ createGithubTeams }) => {
        onAnswer(createGithubTeams);
      })}
    >
      <Controller
        name="createGithubTeams"
        control={form.control}
        render={({ field }) => (
          <Field orientation="horizontal">
            <Checkbox
              id={field.name}
              checked={field.value}
              onCheckedChange={(checked) => {
                field.onChange(checked === true);
              }}
            />
            <FieldLabel htmlFor={field.name} className="wrap-anywhere">
              {question.checkboxLabel}
            </FieldLabel>
          </Field>
        )}
      />
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            onAnswer(null);
          }}
        >
          <X aria-hidden="true" data-icon="inline-start" />
          Anuluj
        </Button>
        <Button type="submit">
          <Plus aria-hidden="true" data-icon="inline-start" />
          {question.submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * The confirmation step of adding a project or team for people who may also
 * create its GitHub teams. `ask` resolves to their choice, or `null` when
 * they cancel.
 */
export function useGithubTeamsConfirm() {
  const [question, setQuestion] = useState<Question | null>(null);
  const settle = useRef<((answer: boolean | null) => void) | null>(null);

  async function ask(next: Question) {
    return new Promise<boolean | null>((resolve) => {
      settle.current = resolve;
      setQuestion(next);
    });
  }

  function answer(value: boolean | null) {
    setQuestion(null);
    settle.current?.(value);
    settle.current = null;
  }

  const dialog =
    question === null ? null : (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) {
            answer(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{question.title}</DialogTitle>
            <DialogDescription>
              Zespoły na GitHubie możesz też utworzyć później w ustawieniach
              GitHuba.
            </DialogDescription>
          </DialogHeader>
          <ConfirmForm question={question} onAnswer={answer} />
        </DialogContent>
      </Dialog>
    );

  return { ask, dialog };
}
