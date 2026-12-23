"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { ListPagination } from "@/components/list-pagination";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { AccessEventRow } from "@/lib/access/views";

const actionLabels: Record<string, string> = {
  invite: "Zaproszenie",
  cancel_invite: "Anulowanie zaproszenia",
  add: "Nadanie dostępu",
  remove: "Odebranie dostępu",
  set_level: "Zmiana poziomu",
  remove_from_platform: "Usunięcie z platformy",
  set_target_permission: "Zmiana uprawnień",
  link: "Powiązanie konta",
  unlink: "Odłączenie konta",
  ignore: "Zignorowanie konta",
  "exception.create": "Dodanie wyjątku",
  "exception.delete": "Usunięcie wyjątku",
  "rule.create": "Dodanie reguły",
  "rule.update": "Zmiana reguły",
  "rule.delete": "Usunięcie reguły",
  "target.delegation": "Zmiana delegowania",
  "delegation.enable": "Włączenie delegowania",
  "delegation.disable": "Wyłączenie delegowania",
  login_rename: "Zmiana loginu",
  "operation.skip": "Pominięcie operacji",
  "operation.cancel": "Anulowanie operacji",
  "target.register": "Dodanie dysku",
  "target.unregister": "Usunięcie dysku z HRownika",
  scan: "Skan",
};

/** Audit log of an integration, paginated through the `historia` URL parameter. */
export function AccessEventLog({
  rows,
  total,
  page,
  pageSize,
}: {
  rows: AccessEventRow[];
  total: number;
  page: number;
  pageSize: number;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParameters = useSearchParams();
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-3">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Kiedy</TableHead>
            <TableHead>Akcja</TableHead>
            <TableHead>Kogo dotyczy</TableHead>
            <TableHead>Cel</TableHead>
            <TableHead>Wynik</TableHead>
            <TableHead>Kto</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell className="text-muted-foreground text-xs whitespace-nowrap">
                {row.createdAt.toLocaleString("pl-PL")}
              </TableCell>
              <TableCell>
                {actionLabels[row.action] ?? row.action}
                {/* Other details are internal notes, not written for reading. */}
                {row.action.startsWith("operation.") && row.detail !== null ? (
                  <p className="text-muted-foreground min-w-48 text-xs whitespace-normal">
                    {row.detail}
                  </p>
                ) : null}
              </TableCell>
              <TableCell>{row.subject}</TableCell>
              <TableCell>{row.targetLabel ?? "—"}</TableCell>
              <TableCell>
                <Badge
                  variant={row.result === "ok" ? "secondary" : "destructive"}
                >
                  {row.result === "ok" ? "OK" : "Błąd"}
                </Badge>
              </TableCell>
              <TableCell className="text-muted-foreground">
                {row.triggeredBy ?? "automatycznie"}
              </TableCell>
            </TableRow>
          ))}
          {rows.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={6}
                className="text-muted-foreground text-center"
              >
                Brak wpisów.
              </TableCell>
            </TableRow>
          ) : null}
        </TableBody>
      </Table>
      <ListPagination
        currentPage={page}
        pageCount={pageCount}
        pageSize={pageSize}
        total={total}
        noun="zdarzenie"
        onPageChange={(next) => {
          const parameters = new URLSearchParams(searchParameters.toString());
          parameters.set("historia", String(next));
          router.replace(`${pathname}?${parameters.toString()}`, {
            scroll: false,
          });
        }}
      />
    </div>
  );
}
