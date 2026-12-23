import {
  BookOpen,
  Building2,
  CalendarDays,
  FolderKanban,
  KeyRound,
  Shapes,
  ShieldCheck,
  Users,
  Wallet,
} from "lucide-react";
import type { ComponentProps, ComponentType } from "react";

import { GithubIcon } from "@/components/social-icons";
import type { PermissionResourceKey } from "@/lib/permissions/catalog";

/** Settings page of a platform, e.g. `/settings/google-drive`. */
export function integrationSettingsHref(provider: string): string {
  return `/settings/${provider.replaceAll("_", "-")}`;
}

export interface IntegrationNavItem {
  href: string;
  label: string;
  comingSoonMessage?: string;
}

export const googleDrivePlaceholder = {
  href: integrationSettingsHref("google_drive"),
  label: "Google Drive",
  comingSoonMessage: "Integracja z Google Drive będzie dostępna wkrótce.",
} satisfies IntegrationNavItem;

export const appNavItems: {
  href: string;
  label: string;
  icon: ComponentType<ComponentProps<"svg">>;
  requiredGrant?: { resource: PermissionResourceKey; action: string };
  /** Another grant that opens the item as well. */
  orGrant?: { resource: PermissionResourceKey; action: string };
}[] = [
  { href: "/members", label: "Członkowie", icon: Users },
  {
    href: "/boards",
    label: "Zarządy",
    icon: Building2,
    requiredGrant: { resource: "boards", action: "read" },
  },
  {
    href: "/board/meetings",
    label: "Spotkania",
    icon: CalendarDays,
    requiredGrant: { resource: "meetings", action: "read" },
  },
  { href: "/sections", label: "Sekcje", icon: Shapes },
  { href: "/projects", label: "Projekty", icon: FolderKanban },
  { href: "/knowledge", label: "Baza wiedzy", icon: BookOpen },
  {
    href: "/budget",
    label: "Budżet",
    icon: Wallet,
    requiredGrant: { resource: "finances", action: "read" },
    orGrant: { resource: "finances", action: "write" },
  },
  {
    href: "/settings/roles",
    label: "Role i uprawnienia",
    icon: ShieldCheck,
    requiredGrant: { resource: "roles", action: "write" },
  },
  {
    href: "/settings/api-keys",
    label: "Klucze API",
    icon: KeyRound,
    requiredGrant: { resource: "roles", action: "write" },
  },
  {
    href: "/settings/github",
    label: "GitHub",
    icon: GithubIcon,
    requiredGrant: { resource: "projects", action: "write" },
  },
];
