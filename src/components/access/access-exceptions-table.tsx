"use client";

import { Plus } from "lucide-react";

import { deleteAccessException } from "@/actions/access";
import { DeleteButton } from "@/components/delete-button";
import { ListPagination } from "@/components/list-pagination";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useListPagination } from "@/hooks/use-list-pagination";
import { EXCEPTION_KIND_LABELS } from "@/lib/access/describe";
import type { AccessProviderKey } from "@/lib/access/types";
import type { AccessExceptionRow, AccessTargetRow } from "@/lib/access/views";

import { AccessExceptionDialog } from "./access-exception-dialog";

/** Protected accounts/members and withheld grants, with their reasons. */
export function AccessExceptionsTable({
  provider,
  exceptions,
  targets,
  members,
  canEdit,
}: {
  provider: AccessProviderKey;
  exceptions: AccessExceptionRow[];
  targets: AccessTargetRow[];
  members: { id: string; fullName: string }[];
  canEdit: boolean;
}) {
  const { rows, pagination } = useListPagination(exceptions);
  return (
    <div className="space-y-3">
      {canEdit ? (
        <AccessExceptionDialog
          provider={provider}
          targets={targets}
          members={members}
          trigger={
            <Button type="button" size="sm" variant="outline">
              <Plus data-icon="inline-start" />
              Dodaj wyjątek
            </Button>
          }
        />
      ) : null}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Kto</TableHead>
            <TableHead>Rodzaj</TableHead>
            <TableHead>Cel</TableHead>
            <TableHead>Powód</TableHead>
            <TableHead>Ważny do</TableHead>
            {canEdit ? <TableHead /> : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((exception) => (
            <TableRow key={exception.id}>
              <TableCell>{exception.subjectLabel}</TableCell>
              <TableCell>
                <Badge variant="outline">
                  {EXCEPTION_KIND_LABELS[exception.kind]}
                </Badge>
              </TableCell>
              <TableCell>{exception.targetLabel}</TableCell>
              <TableCell className="text-muted-foreground">
                {exception.reason}
              </TableCell>
              <TableCell>
                {exception.expiresAt?.toLocaleDateString("pl-PL") ??
                  "bezterminowo"}
              </TableCell>
              {canEdit ? (
                <TableCell>
                  <DeleteButton
                    size="sm"
                    action={deleteAccessException.bind(null, exception.id)}
                    confirmMessage="Usunąć ten wyjątek? Dostęp znów będzie liczony według reguł."
                  >
                    Usuń
                  </DeleteButton>
                </TableCell>
              ) : null}
            </TableRow>
          ))}
          {exceptions.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={canEdit ? 6 : 5}
                className="text-muted-foreground text-center"
              >
                Brak wyjątków.
              </TableCell>
            </TableRow>
          ) : null}
        </TableBody>
      </Table>
      <ListPagination {...pagination} noun="wyjątek" />
    </div>
  );
}
