"use client";

import { Copy, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { ListFilters } from "@/components/list-filters";
import { ListPagination } from "@/components/list-pagination";
import { BulkSelectionBar } from "@/components/members/bulk-selection-bar";
import { MemberStatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DisabledReason } from "@/components/ui/disabled-reason";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { HIGHER_MEMBER_DENIED } from "@/lib/roles/messages";
import type { MemberStatus } from "@/lib/schemas/members";

export interface MembersTableRow {
  id: string;
  fullName: string;
  studentIndex: string | null;
  githubUsername: string | null;
  status: MemberStatus;
  sections: { id: string; name: string }[];
  roles: { id: string; name: string }[];
}

const statusLabels: Record<MemberStatus, string> = {
  new: "Nowy",
  active: "Aktywny",
  inactive: "Nieaktywny",
  honorary: "Honorowy",
};

const pageSizeOptions = [10, 25, 50, 100] as const;
type SortMode = "name-asc" | "name-desc" | "status-asc";

const defaultPageSize = 25;

async function copyStudentIndex(studentIndex: string) {
  try {
    await navigator.clipboard.writeText(studentIndex);
    toast.success("Skopiowano indeks");
  } catch {
    toast.error("Nie udało się skopiować indeksu", {
      description: "Zaznacz indeks i skopiuj go ręcznie.",
    });
  }
}

export function MembersTable({
  members,
  accessDiscrepancies,
  githubLoginCheck,
  githubWarnings,
  bulkEdit,
  withoutTeamIds,
}: {
  members: MembersTableRow[];
  /** Set for people who may change many members at once. */
  bulkEdit?: {
    /** People with higher permissions, who can't be selected. */
    lockedIds: string[];
  };
  /** Open access discrepancies per member; undefined hides the filter (no integration). */
  accessDiscrepancies?: Record<string, number>;
  /** Logins the last full scan found missing on GitHub; null when unknown. */
  githubLoginCheck: {
    invalidIds: string[];
    checkedAt: Date | string | null;
  } | null;
  githubWarnings: Record<string, string[]>;
  /** Active members in no project team; undefined hides the filter. */
  withoutTeamIds?: string[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParameters = useSearchParams();
  const [query, setQuery] = useState(searchParameters.get("q") ?? "");
  const [sectionId, setSectionId] = useState(
    searchParameters.get("section") ?? "all",
  );
  const [roleId, setRoleId] = useState(searchParameters.get("role") ?? "all");
  const [status, setStatus] = useState<MemberStatus | "all">(
    (searchParameters.get("status") as MemberStatus | "all" | null) ?? "all",
  );
  const [sort, setSort] = useState<SortMode>(
    (searchParameters.get("sort") as SortMode | null) ?? "name-asc",
  );
  const [pageSize, setPageSize] = useState<number>(() => {
    const fromUrl = Number(searchParameters.get("pageSize"));
    return Number.isFinite(fromUrl) && fromUrl > 0 ? fromUrl : defaultPageSize;
  });
  const [page, setPage] = useState(() =>
    Math.max(1, Number(searchParameters.get("page") ?? 1)),
  );
  const [githubFilter, setGithubFilter] = useState<"all" | "invalid">(
    (searchParameters.get("github") as "all" | "invalid" | null) ?? "all",
  );
  const [accessFilter, setAccessFilter] = useState<"all" | "discrepancies">(
    (searchParameters.get("access") as "all" | "discrepancies" | null) ?? "all",
  );
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const lockedIds = useMemo(() => new Set(bulkEdit?.lockedIds), [bulkEdit]);
  const [teamFilter, setTeamFilter] = useState<"all" | "none">(
    (searchParameters.get("team") as "all" | "none" | null) ?? "all",
  );
  const withoutTeam = useMemo(() => new Set(withoutTeamIds), [withoutTeamIds]);
  const invalidGithubIds = useMemo(
    () => new Set(githubLoginCheck?.invalidIds),
    [githubLoginCheck],
  );
  const githubCheckedAt =
    githubLoginCheck?.checkedAt == null
      ? null
      : new Date(githubLoginCheck.checkedAt);

  useEffect(() => {
    if (searchParameters.has("pageSize")) {
      return;
    }
    const stored = Number(localStorage.getItem("members-page-size"));
    if (Number.isFinite(stored) && stored > 0) {
      setPageSize(stored);
    }
  }, [searchParameters]);

  function updateUrl(updates: Record<string, string | number>) {
    const parameters = new URLSearchParams(searchParameters.toString());
    for (const [key, value] of Object.entries(updates)) {
      const stringValue = String(value);
      const isDefault =
        (key === "q" && stringValue === "") ||
        (["section", "role", "status", "github", "access", "team"].includes(
          key,
        ) &&
          stringValue === "all") ||
        (key === "sort" && stringValue === "name-asc") ||
        (key === "page" && stringValue === "1") ||
        (key === "pageSize" && stringValue === String(defaultPageSize));
      if (isDefault) {
        parameters.delete(key);
      } else {
        parameters.set(key, stringValue);
      }
    }
    router.replace(
      parameters.size === 0 ? pathname : `${pathname}?${parameters.toString()}`,
      { scroll: false },
    );
  }

  const sectionOptions = useMemo(
    () =>
      members
        .flatMap((memberRow) => memberRow.sections)
        .filter(
          (section, index, sections) =>
            sections.findIndex((item) => item.id === section.id) === index,
        )
        .toSorted((a, b) => a.name.localeCompare(b.name, "pl")),
    [members],
  );

  const roleOptions = useMemo(
    () =>
      members
        .flatMap((memberRow) => memberRow.roles)
        .filter(
          (role, index, roles) =>
            roles.findIndex((item) => item.id === role.id) === index,
        )
        .toSorted((a, b) => a.name.localeCompare(b.name, "pl")),
    [members],
  );

  const filtered = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return members
      .filter((memberRow) => {
        const matchesQuery =
          normalizedQuery === "" ||
          memberRow.fullName.toLowerCase().includes(normalizedQuery) ||
          (memberRow.studentIndex?.includes(normalizedQuery) ?? false) ||
          (memberRow.githubUsername?.toLowerCase().includes(normalizedQuery) ??
            false) ||
          memberRow.sections.some((section) =>
            section.name.toLowerCase().includes(normalizedQuery),
          ) ||
          memberRow.roles.some((role) =>
            role.name.toLowerCase().includes(normalizedQuery),
          );
        const matchesSection =
          sectionId === "all" ||
          memberRow.sections.some((section) => section.id === sectionId);
        const matchesRole =
          roleId === "all" ||
          memberRow.roles.some((role) => role.id === roleId);
        const matchesStatus = status === "all" || memberRow.status === status;
        const matchesGithub =
          githubFilter === "all" ||
          invalidGithubIds.has(memberRow.id) ||
          memberRow.id in githubWarnings;
        const matchesAccess =
          accessFilter === "all" ||
          (accessDiscrepancies?.[memberRow.id] ?? 0) > 0;

        const matchesTeam =
          teamFilter === "all" || withoutTeam.has(memberRow.id);

        return (
          matchesTeam &&
          matchesQuery &&
          matchesSection &&
          matchesRole &&
          matchesStatus &&
          matchesGithub &&
          matchesAccess
        );
      })
      .toSorted((first, second) => {
        if (sort === "name-desc") {
          return second.fullName.localeCompare(first.fullName, "pl");
        }
        if (sort === "status-asc") {
          return statusLabels[first.status].localeCompare(
            statusLabels[second.status],
            "pl",
          );
        }
        return first.fullName.localeCompare(second.fullName, "pl");
      });
  }, [
    members,
    query,
    roleId,
    sectionId,
    sort,
    status,
    githubFilter,
    invalidGithubIds,
    githubWarnings,
    accessFilter,
    accessDiscrepancies,
    teamFilter,
    withoutTeam,
  ]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const paginated = filtered.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize,
  );

  const selected = members.filter(
    (row) => selectedIds.has(row.id) && !lockedIds.has(row.id),
  );
  const matching = filtered.filter((row) => !lockedIds.has(row.id));
  const selectedMatching = matching.filter((row) =>
    selectedIds.has(row.id),
  ).length;

  function select(ids: readonly string[], checked: boolean) {
    setSelectedIds((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (checked) {
          next.add(id);
        } else {
          next.delete(id);
        }
      }
      return next;
    });
  }

  function selectMatching(checked: boolean) {
    select(
      matching.map(({ id }) => id),
      checked,
    );
  }

  return (
    <div className="flex flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-start gap-2">
        <ListFilters
          pageSizeControl={
            <Select
              value={String(pageSize)}
              onValueChange={(value) => {
                setPageSize(Number(value));
                localStorage.setItem("members-page-size", value);
                setPage(1);
                updateUrl({ pageSize: value, page: 1 });
              }}
            >
              <SelectTrigger
                aria-label="Liczba wyników na stronę"
                className="w-full sm:w-auto"
              >
                <SelectValue placeholder="Na stronę" />
              </SelectTrigger>
              <SelectContent>
                {pageSizeOptions.map((option) => (
                  <SelectItem key={option} value={String(option)}>
                    {option} / stronę
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
          query={query}
          onQueryChange={(value) => {
            setQuery(value);
            setPage(1);
            updateUrl({ q: value, page: 1 });
          }}
          queryPlaceholder="Szukaj: imię, indeks, GitHub, sekcja, rola…"
          className="min-w-0 flex-1"
          selects={[
            {
              value: sectionId,
              onValueChange: (value) => {
                setSectionId(value);
                setPage(1);
                updateUrl({ section: value, page: 1 });
              },
              placeholder: "Sekcja",
              options: [
                { value: "all", label: "Wszystkie sekcje" },
                ...sectionOptions.map((section) => ({
                  value: section.id,
                  label: section.name,
                })),
              ],
            },
            {
              value: roleId,
              onValueChange: (value) => {
                setRoleId(value);
                setPage(1);
                updateUrl({ role: value, page: 1 });
              },
              placeholder: "Rola",
              options: [
                { value: "all", label: "Wszystkie role" },
                ...roleOptions.map((role) => ({
                  value: role.id,
                  label: role.name,
                })),
              ],
            },
            {
              value: status,
              onValueChange: (value) => {
                setStatus(value as MemberStatus | "all");
                setPage(1);
                updateUrl({ status: value, page: 1 });
              },
              placeholder: "Status",
              options: [
                { value: "all", label: "Wszystkie statusy" },
                ...Object.entries(statusLabels).map(([value, label]) => ({
                  value,
                  label,
                })),
              ],
            },
            {
              value: githubFilter,
              onValueChange: (value) => {
                setGithubFilter(value as "all" | "invalid");
                setPage(1);
                updateUrl({ github: value, page: 1 });
              },
              placeholder: "GitHub",
              options: [
                { value: "all", label: "Wszystkie konta" },
                { value: "invalid", label: "Nieprawidłowe konto" },
              ],
            },
            ...(accessDiscrepancies === undefined
              ? []
              : [
                  {
                    value: accessFilter,
                    onValueChange: (value: string) => {
                      setAccessFilter(value as "all" | "discrepancies");
                      setPage(1);
                      updateUrl({ access: value, page: 1 });
                    },
                    placeholder: "Dostępy",
                    options: [
                      { value: "all", label: "Wszystkie dostępy" },
                      {
                        value: "discrepancies",
                        label: "Rozbieżności w dostępach",
                      },
                    ],
                  },
                ]),
            ...(withoutTeamIds === undefined
              ? []
              : [
                  {
                    value: teamFilter,
                    onValueChange: (value: string) => {
                      setTeamFilter(value as "all" | "none");
                      setPage(1);
                      updateUrl({ team: value, page: 1 });
                    },
                    placeholder: "Zespół projektowy",
                    options: [
                      { value: "all", label: "Wszystkie zespoły" },
                      { value: "none", label: "Bez zespołu projektowego" },
                    ],
                  },
                ]),
            {
              value: sort,
              onValueChange: (value) => {
                setSort(value as SortMode);
                updateUrl({ sort: value });
              },
              placeholder: "Sortowanie",
              kind: "sort",
              options: [
                { value: "name-asc", label: "nazwa A-Z" },
                { value: "name-desc", label: "nazwa Z-A" },
                { value: "status-asc", label: "status" },
              ],
            },
          ]}
        ></ListFilters>
      </div>

      {bulkEdit === undefined ? null : (
        <BulkSelectionBar
          selected={selected}
          hidden={selected.length - selectedMatching}
          matching={matching.length}
          onSelectMatching={() => {
            selectMatching(true);
          }}
          onClear={() => {
            setSelectedIds(new Set());
          }}
        />
      )}

      <div className="flex-1">
        <Table>
          <TableHeader>
            <TableRow>
              {bulkEdit === undefined ? null : (
                <TableHead className="w-8">
                  <Checkbox
                    aria-label="Zaznacz wszystkich pasujących do filtrów"
                    disabled={matching.length === 0}
                    checked={
                      selectedMatching === 0
                        ? false
                        : selectedMatching === matching.length
                          ? true
                          : "indeterminate"
                    }
                    onCheckedChange={(checked) => {
                      selectMatching(checked === true);
                    }}
                  />
                </TableHead>
              )}
              <TableHead>Imię i nazwisko</TableHead>
              <TableHead>Indeks</TableHead>
              <TableHead>Sekcje</TableHead>
              <TableHead>GitHub</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {paginated.map((memberRow) => {
              const githubUsernameInvalid = invalidGithubIds.has(memberRow.id);
              return (
                <TableRow
                  key={memberRow.id}
                  data-state={
                    selectedIds.has(memberRow.id) ? "selected" : undefined
                  }
                >
                  {bulkEdit === undefined ? null : (
                    <TableCell>
                      <DisabledReason
                        decision={
                          lockedIds.has(memberRow.id)
                            ? { allowed: false, reason: HIGHER_MEMBER_DENIED }
                            : { allowed: true }
                        }
                      >
                        <Checkbox
                          aria-label={`Zaznacz: ${memberRow.fullName}`}
                          disabled={lockedIds.has(memberRow.id)}
                          className="disabled:bg-muted"
                          checked={
                            selectedIds.has(memberRow.id) &&
                            !lockedIds.has(memberRow.id)
                          }
                          onCheckedChange={(checked) => {
                            select([memberRow.id], checked === true);
                          }}
                        />
                      </DisabledReason>
                    </TableCell>
                  )}
                  <TableCell>
                    <span className="inline-flex items-center gap-1.5">
                      <Link
                        href={`/members/${memberRow.id}`}
                        className="font-medium hover:underline"
                      >
                        {memberRow.fullName}
                      </Link>
                      {(accessDiscrepancies?.[memberRow.id] ?? 0) > 0 ? (
                        <TooltipProvider>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <TriangleAlert className="text-warning size-4 shrink-0 cursor-help" />
                            </TooltipTrigger>
                            <TooltipContent>
                              <p>Rozbieżności w dostępach na platformach</p>
                            </TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      ) : null}
                    </span>
                    <div className="mt-1">
                      <MemberStatusBadge status={memberRow.status} />
                    </div>
                  </TableCell>
                  <TableCell>
                    {memberRow.studentIndex === null ? (
                      "—"
                    ) : (
                      <span className="inline-flex items-center gap-1">
                        <span className="font-mono tabular-nums select-text">
                          {memberRow.studentIndex}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Kopiuj indeks ${memberRow.studentIndex}`}
                          onClick={() => {
                            if (memberRow.studentIndex !== null) {
                              void copyStudentIndex(memberRow.studentIndex);
                            }
                          }}
                        >
                          <Copy aria-hidden="true" />
                        </Button>
                      </span>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {memberRow.sections.map((section) => (
                        <Badge key={section.id} variant="outline">
                          {section.name}
                        </Badge>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell>
                    {memberRow.githubUsername === null ? (
                      "—"
                    ) : (
                      <span className="inline-flex items-center gap-1.5">
                        <a
                          href={`https://github.com/${memberRow.githubUsername}`}
                          target="_blank"
                          rel="noreferrer"
                          className="hover:underline"
                        >
                          {memberRow.githubUsername}
                        </a>
                        {!githubUsernameInvalid &&
                        memberRow.id in githubWarnings ? (
                          <TooltipProvider>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <TriangleAlert className="text-warning size-4 shrink-0 cursor-help" />
                              </TooltipTrigger>
                              <TooltipContent>
                                {githubWarnings[memberRow.id].map((warning) => (
                                  <p key={warning}>{warning}</p>
                                ))}
                              </TooltipContent>
                            </Tooltip>
                          </TooltipProvider>
                        ) : null}
                        {githubUsernameInvalid ? (
                          <TooltipProvider>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <TriangleAlert className="text-destructive size-4 shrink-0 cursor-help" />
                              </TooltipTrigger>
                              <TooltipContent>
                                <p>Konto GitHub nie istnieje</p>
                                {githubCheckedAt === null ? null : (
                                  <p className="opacity-80">
                                    Sprawdzono podczas skanu{" "}
                                    {githubCheckedAt.toLocaleDateString(
                                      "pl-PL",
                                    )}
                                  </p>
                                )}
                              </TooltipContent>
                            </Tooltip>
                          </TooltipProvider>
                        ) : null}
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
            {paginated.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={bulkEdit === undefined ? 4 : 5}
                  className="text-muted-foreground text-center"
                >
                  Brak wyników.
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>
      <ListPagination
        currentPage={currentPage}
        pageCount={pageCount}
        pageSize={pageSize}
        total={filtered.length}
        noun="członek"
        onPageChange={(nextPage) => {
          setPage(nextPage);
          updateUrl({ page: nextPage });
        }}
      />
    </div>
  );
}
