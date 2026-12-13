import { zodResolver } from "@hookform/resolvers/zod";
import type { SubmitEvent } from "react";
import { createFormControl } from "react-hook-form";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";

import { getFormValidationIssues, handleFormSubmit } from "@/lib/form-submit";
import type { MemberFormInput } from "@/lib/schemas/members";
import { memberSelfEditSchema } from "@/lib/schemas/members";
import { showActionError } from "@/lib/show-action-error";

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
vi.mock("@/lib/show-action-error", () => ({ showActionError: vi.fn() }));

function submitEvent(element?: { isConnected: boolean }) {
  return {
    currentTarget: element ?? { isConnected: false },
    preventDefault: vi.fn(),
    persist: vi.fn(),
    stopPropagation: vi.fn(),
  } as unknown as SubmitEvent<HTMLFormElement>;
}

describe("form validation feedback", () => {
  beforeEach(() => vi.clearAllMocks());
  it("includes array-level, nested and form-wide messages without walking refs", () => {
    const ref: Record<string, unknown> = {};
    ref.self = ref;
    expect(
      getFormValidationIssues({
        emails: { message: "Dodaj e-mail", ref },
        roles: [{ endedAt: { message: "Sprawdź koniec" } }],
        items: { root: { message: "Dodaj pozycję" } },
        root: { server: { message: "Sprawdź formularz" } },
      }),
    ).toEqual([
      { path: "emails", message: "Dodaj e-mail" },
      { path: "roles.0.endedAt", message: "Sprawdź koniec" },
      { path: "items", message: "Dodaj pozycję" },
      { path: "server", message: "Sprawdź formularz" },
    ]);
  });

  it("reports an empty array rejected by the installed resolver without submitting", async () => {
    const form = createFormControl({
      resolver: zodResolver(
        z.object({ emails: z.array(z.string().trim()).min(1) }),
      ),
      defaultValues: { emails: [] as string[] },
    });
    const save = vi.fn();
    const onInvalid = vi.fn();
    const event = submitEvent();
    handleFormSubmit(form, save, onInvalid)(event);
    await vi.waitFor(() => {
      expect(toast.error).toHaveBeenCalledOnce();
    });
    expect(toast.error).toHaveBeenCalledWith("Sprawdź formularz", {
      description: "Dodaj co najmniej jedną pozycję.",
    });
    expect(onInvalid).toHaveBeenCalledOnce();
    expect(save).not.toHaveBeenCalled();
    expect(event.stopPropagation).toHaveBeenCalledOnce();
  });

  it("uses the installed resolver output for self edits and ignores hidden board fields", async () => {
    const defaults: MemberFormInput = {
      fullName: "",
      status: "new",
      emails: [],
      roleAssignments: [{ roleDefinitionId: "" }],
      studyField: "Informatyka",
    };
    const form = createFormControl({
      resolver: zodResolver(memberSelfEditSchema),
      defaultValues: defaults,
    });
    const onValid = vi.fn();
    const onInvalid = vi.fn();

    await form.handleSubmit(onValid, onInvalid)();

    expect(onInvalid).not.toHaveBeenCalled();
    expect(onValid).toHaveBeenCalledOnce();
    expect(onValid.mock.calls[0]?.[0]).toEqual({
      studyField: "Informatyka",
    });
  });

  it("catches rejected submit callbacks and keeps valid submissions free of validation toasts", async () => {
    const form = createFormControl({ defaultValues: { title: "Poprawny" } });
    const error = new Error("offline");
    handleFormSubmit(form, async () => {
      await Promise.reject(error);
    })(submitEvent());
    await vi.waitFor(() => {
      expect(showActionError).toHaveBeenCalledWith(error);
    });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("focuses a visible invalid custom select when no named input can be focused", async () => {
    const trigger = {
      id: "custom-role",
      matches: () => false,
      getClientRects: () => [1],
      getAttribute: (name: string) => (name === "aria-invalid" ? "true" : null),
      focus: vi.fn(),
      scrollIntoView: vi.fn(),
    };
    const element = { isConnected: true, querySelectorAll: () => [trigger] };
    const form = createFormControl({
      resolver: zodResolver(z.object({ role: z.string().trim().min(1) })),
      defaultValues: { role: "" },
    });
    handleFormSubmit(form, vi.fn())(submitEvent(element));
    await vi.waitFor(() => {
      expect(trigger.focus).toHaveBeenCalledOnce();
    });
    expect(trigger.scrollIntoView).toHaveBeenCalledWith({
      block: "center",
      behavior: "smooth",
    });
  });
});
