"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Save, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";

import {
  createKnowledgeArticle,
  updateKnowledgeArticle,
} from "@/actions/knowledge";
import { MarkdownContent } from "@/components/knowledge/markdown-content";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { UnsavedChangesGuard } from "@/components/unsaved-changes-guard";
import { useSyncedDefaults } from "@/components/use-synced-defaults";
import { handleFormSubmit } from "@/lib/form-submit";
import { knowledgeVisibilityLabels } from "@/lib/knowledge/labels";
import { tagSlug } from "@/lib/knowledge/text";
import { knowledgeArticleSchema, splitTags } from "@/lib/schemas/knowledge";
import type {
  KnowledgeArticleValues,
  KnowledgeVisibility,
} from "@/lib/schemas/knowledge";
import { showActionError } from "@/lib/show-action-error";

// Radix Select has no empty value.
const NO_PROJECT = "none";

export function ArticleForm({
  articleId,
  defaultValues,
  visibilities,
  projects,
  projectRequired,
  tagSuggestions,
  cancelHref,
}: {
  /** Absent when creating. */
  articleId?: string;
  defaultValues: KnowledgeArticleValues;
  visibilities: KnowledgeVisibility[];
  projects: { id: string; name: string }[];
  /** Project leaders can't keep an article outside their projects. */
  projectRequired: boolean;
  tagSuggestions: string[];
  cancelHref: string;
}) {
  const router = useRouter();
  const form = useForm<KnowledgeArticleValues>({
    resolver: zodResolver(knowledgeArticleSchema),
    defaultValues,
  });
  useSyncedDefaults(form, defaultValues, defaultValues.loadedUpdatedAt);
  const [tab, setTab] = useState("write");
  // Keeps the form locked between a successful save and the route change.
  const [navigating, setNavigating] = useState(false);

  const hasUnsavedChanges =
    form.formState.isDirty && !form.formState.isSubmitting;

  async function onSubmit(values: KnowledgeArticleValues) {
    try {
      const { slug } =
        articleId === undefined
          ? await createKnowledgeArticle(values)
          : await updateKnowledgeArticle(articleId, values);
      setNavigating(true);
      form.reset(values);
      router.push(`/knowledge/${slug}`);
    } catch (error) {
      showActionError(error);
      router.refresh();
    }
  }

  return (
    <form
      onSubmit={handleFormSubmit(form, onSubmit, (errors) => {
        if (errors.content !== undefined) {
          setTab("write");
        }
      })}
      noValidate
      className="max-w-3xl"
    >
      <UnsavedChangesGuard when={hasUnsavedChanges} />
      <FieldSet disabled={form.formState.isSubmitting || navigating}>
        <FieldGroup>
          <Controller
            name="title"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>Tytuł</FieldLabel>
                <Input
                  {...field}
                  id={field.name}
                  aria-invalid={fieldState.invalid}
                />
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
              </Field>
            )}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Controller
              name="visibility"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor={field.name}>Kto widzi</FieldLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger
                      id={field.name}
                      className="w-full"
                      aria-invalid={fieldState.invalid}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {visibilities.map((visibility) => (
                        <SelectItem key={visibility} value={visibility}>
                          {knowledgeVisibilityLabels[visibility]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {fieldState.invalid ? (
                    <FieldError errors={[fieldState.error]} />
                  ) : null}
                </Field>
              )}
            />
            <Controller
              name="projectId"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor={field.name}>Projekt</FieldLabel>
                  <Select
                    value={
                      field.value === "" && !projectRequired
                        ? NO_PROJECT
                        : field.value
                    }
                    onValueChange={(value) => {
                      field.onChange(value === NO_PROJECT ? "" : value);
                    }}
                  >
                    <SelectTrigger
                      id={field.name}
                      className="w-full"
                      aria-invalid={fieldState.invalid}
                    >
                      <SelectValue placeholder="Wybierz projekt" />
                    </SelectTrigger>
                    <SelectContent>
                      {projectRequired ? null : (
                        <SelectItem value={NO_PROJECT}>Bez projektu</SelectItem>
                      )}
                      {projects.map((project) => (
                        <SelectItem key={project.id} value={project.id}>
                          {project.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {fieldState.invalid ? (
                    <FieldError errors={[fieldState.error]} />
                  ) : null}
                </Field>
              )}
            />
          </div>
          <Controller
            name="tags"
            control={form.control}
            render={({ field, fieldState }) => {
              const chosen = splitTags(field.value);
              const chosenSlugs = new Set(chosen.map((tag) => tagSlug(tag)));
              const rest = tagSuggestions.filter(
                (tag) => !chosenSlugs.has(tagSlug(tag)),
              );
              return (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor={field.name}>Tagi</FieldLabel>
                  <Input
                    {...field}
                    id={field.name}
                    placeholder="np. rekrutacja, finanse"
                    aria-invalid={fieldState.invalid}
                  />
                  <FieldDescription>Oddziel tagi przecinkami.</FieldDescription>
                  {rest.length === 0 ? null : (
                    <div className="flex flex-wrap gap-1">
                      {rest.map((tag) => (
                        <Badge key={tag} variant="outline" asChild>
                          <button
                            type="button"
                            className="cursor-pointer"
                            aria-label={`Dodaj tag ${tag}`}
                            onClick={() => {
                              field.onChange([...chosen, tag].join(", "));
                            }}
                          >
                            <Plus />
                            {tag}
                          </button>
                        </Badge>
                      ))}
                    </div>
                  )}
                  {fieldState.invalid ? (
                    <FieldError errors={[fieldState.error]} />
                  ) : null}
                </Field>
              );
            }}
          />
          <Controller
            name="content"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={field.name}>Treść</FieldLabel>
                <Tabs value={tab} onValueChange={setTab}>
                  <TabsList>
                    <TabsTrigger value="write">Edycja</TabsTrigger>
                    <TabsTrigger value="preview">Podgląd</TabsTrigger>
                  </TabsList>
                  <TabsContent value="write">
                    <Textarea
                      {...field}
                      id={field.name}
                      aria-invalid={fieldState.invalid}
                      className="min-h-80 font-mono"
                    />
                  </TabsContent>
                  <TabsContent
                    value="preview"
                    className="min-h-80 rounded-md border p-3"
                  >
                    {field.value.trim() === "" ? (
                      <p className="text-muted-foreground">
                        Nie ma jeszcze czego pokazać.
                      </p>
                    ) : (
                      <MarkdownContent content={field.value} />
                    )}
                  </TabsContent>
                </Tabs>
                <FieldDescription>
                  Możesz używać formatowania Markdown: # nagłówek,
                  **pogrubienie**, - lista, [opis](https://adres).
                </FieldDescription>
                {fieldState.invalid ? (
                  <FieldError errors={[fieldState.error]} />
                ) : null}
              </Field>
            )}
          />
          <div className="flex gap-2">
            <Button type="submit">
              {articleId === undefined ? <Plus /> : <Save />}
              {articleId === undefined ? "Dodaj artykuł" : "Zapisz"}
            </Button>
            <Button type="button" variant="outline" asChild>
              <Link href={cancelHref} prefetch={false}>
                <X aria-hidden="true" data-icon="inline-start" />
                Anuluj
              </Link>
            </Button>
          </div>
        </FieldGroup>
      </FieldSet>
    </form>
  );
}
