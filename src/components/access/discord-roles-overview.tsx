"use client";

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
import { useListPagination } from "@/hooks/use-list-pagination";

export interface DiscordRoleRow {
  id: string;
  name: string;
  manageable: boolean;
  mapped: boolean;
}

/** Read-only list of the server's roles; rules are edited in the table above. */
export function DiscordRolesOverview({ roles }: { roles: DiscordRoleRow[] }) {
  const { rows, pagination } = useListPagination(roles);
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-medium">Role na serwerze</h2>
        <p className="text-muted-foreground text-sm">
          Stan z ostatniego skanu. Żeby bot mógł zarządzać rolą, potrzebuje
          uprawnienia „Zarządzanie rolami”, a jego rola musi być na serwerze
          wyżej niż ta rola. Ról należących do innych botów i integracji nie
          można nadawać.
        </p>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Rola</TableHead>
            <TableHead>Bot może zarządzać</TableHead>
            <TableHead>Reguła w HRowniku</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((role) => (
            <TableRow key={role.id}>
              <TableCell className="min-w-32 wrap-break-word whitespace-normal">
                {role.name}
              </TableCell>
              <TableCell>
                <Badge variant={role.manageable ? "secondary" : "outline"}>
                  {role.manageable ? "Tak" : "Nie"}
                </Badge>
              </TableCell>
              <TableCell>
                <Badge variant={role.mapped ? "secondary" : "outline"}>
                  {role.mapped ? "Jest" : "Brak"}
                </Badge>
              </TableCell>
            </TableRow>
          ))}
          {roles.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={3}
                className="text-muted-foreground text-center"
              >
                Nie znamy jeszcze ról serwera. Uruchom skan w przeglądzie.
              </TableCell>
            </TableRow>
          ) : null}
        </TableBody>
      </Table>
      <ListPagination {...pagination} noun="rola" />
    </section>
  );
}
