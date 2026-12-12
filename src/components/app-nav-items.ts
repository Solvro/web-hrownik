import {
  Building2,
  FolderKanban,
  KeyRound,
  Shapes,
  ShieldCheck,
  Users,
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
}

export const appNavItems: {
  href: string;
  label: string;
  icon: ComponentType<ComponentProps<"svg">>;
  requiredGrant?: { resource: PermissionResourceKey; action: string };
}[] = [
  { href: "/members", label: "Członkowie", icon: Users },
  {
    href: "/boards",
    label: "Zarządy",
    icon: Building2,
    requiredGrant: { resource: "boards", action: "read" },
  },
  { href: "/sections", label: "Sekcje", icon: Shapes },
  { href: "/projects", label: "Projekty", icon: FolderKanban },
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
