"use client";

import { Plus } from "lucide-react";
import { useState } from "react";

import { createTeam } from "@/actions/projects";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { showActionError } from "@/lib/show-action-error";

export function NewTeamForm({ projectId }: { projectId: string }) {
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);

  async function handleCreate() {
    if (name.trim() === "") {
      return;
    }
    setPending(true);
    try {
      await createTeam(projectId, name);
      setName("");
    } catch (error_) {
      showActionError(error_);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex gap-2">
        <Input
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
          placeholder="np. frontend"
          className="w-56"
        />
        <Button
          type="button"
          size="sm"
          disabled={pending || name.trim() === ""}
          onClick={() => void handleCreate()}
        >
          <Plus />
          Dodaj zespół
        </Button>
      </div>
    </div>
  );
}
