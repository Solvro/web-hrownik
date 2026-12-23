"use client";

import { ChevronsUpDown, LogOut, Plug, User } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";

import logoSolvro from "@/assets/logo_solvro.svg";
import type { IntegrationNavItem } from "@/components/app-nav-items";
import { appNavItems } from "@/components/app-nav-items";
import {
  DiscordIcon,
  GithubIcon,
  GoogleDriveIcon,
} from "@/components/social-icons";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarSeparator,
  useSidebar,
} from "@/components/ui/sidebar";
import { authClient } from "@/lib/auth-client";
import { grantKey } from "@/lib/permissions/catalog";
import { showActionError } from "@/lib/show-action-error";

import { ModeToggle } from "./mode-toggle";

const logoSolvroSource = logoSolvro as unknown as string;

function IntegrationIcon({ href }: { href: string }) {
  switch (href.split("/")[2]) {
    case "discord": {
      return <DiscordIcon />;
    }
    case "github": {
      return <GithubIcon />;
    }
    case "google-drive": {
      return <GoogleDriveIcon />;
    }
    default: {
      return <Plug />;
    }
  }
}

function getInitials(fullName: string): string {
  return fullName
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

export function AppSidebar({
  memberId,
  memberName,
  memberPhotoUrl,
  memberEmail,
  grantKeys,
  integrationNavItems = [],
}: {
  memberId: string;
  memberName: string;
  memberPhotoUrl: string | null;
  memberEmail: string;
  grantKeys: string[];
  /** Available platforms and previews (empty hides the group). */
  integrationNavItems?: IntegrationNavItem[];
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { isMobile, setOpenMobile } = useSidebar();

  const grants = new Set(grantKeys);
  const generalNavItems = appNavItems.filter(
    (item) => item.requiredGrant === undefined,
  );
  const integrationHrefs = new Set(
    integrationNavItems.map((item) => item.href),
  );
  const adminNavItems = appNavItems.filter(
    (item) =>
      item.requiredGrant !== undefined &&
      !integrationHrefs.has(item.href) &&
      [item.requiredGrant, item.orGrant].some(
        (grant) =>
          grant !== undefined &&
          grants.has(grantKey(grant.resource, grant.action)),
      ),
  );

  function closeMobileSidebar() {
    if (isMobile) {
      setOpenMobile(false);
    }
  }
  const initials = getInitials(memberName);

  return (
    <Sidebar collapsible="icon" variant="inset">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              asChild
              tooltip="HRownik"
              className="group-data-[collapsible=icon]:p-1!"
            >
              <Link href="/" onClick={closeMobileSidebar}>
                <span className="flex size-6 shrink-0 items-center justify-center">
                  <Image
                    src={logoSolvroSource}
                    alt=""
                    className="size-5 dark:brightness-0 dark:invert"
                    aria-hidden="true"
                  />
                </span>
                <span className="text-lg font-semibold">HRownik</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Ogólne</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {generalNavItems.map((item) => (
                <SidebarMenuItem key={item.href}>
                  <SidebarMenuButton
                    asChild
                    isActive={pathname.startsWith(item.href)}
                    tooltip={item.label}
                  >
                    <Link href={item.href} onClick={closeMobileSidebar}>
                      <item.icon />
                      <span>{item.label}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        {adminNavItems.length === 0 ? null : (
          <SidebarGroup>
            <SidebarGroupLabel>Administracja</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {adminNavItems.map((item) => (
                  <SidebarMenuItem key={item.href}>
                    <SidebarMenuButton
                      asChild
                      isActive={pathname.startsWith(item.href)}
                      tooltip={item.label}
                    >
                      <Link href={item.href} onClick={closeMobileSidebar}>
                        <item.icon />
                        <span>{item.label}</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
        {integrationNavItems.length === 0 ? null : (
          <SidebarGroup>
            <SidebarGroupLabel>Integracje</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {integrationNavItems.map((item) => (
                  <SidebarMenuItem key={item.href}>
                    <SidebarMenuButton
                      asChild={item.comingSoonMessage === undefined}
                      isActive={pathname.startsWith(item.href)}
                      tooltip={item.label}
                      onClick={
                        item.comingSoonMessage === undefined
                          ? undefined
                          : () => {
                              closeMobileSidebar();
                              toast.info(item.comingSoonMessage);
                            }
                      }
                    >
                      {item.comingSoonMessage === undefined ? (
                        <Link href={item.href} onClick={closeMobileSidebar}>
                          <IntegrationIcon href={item.href} />
                          <span>{item.label}</span>
                        </Link>
                      ) : (
                        <>
                          <IntegrationIcon href={item.href} />
                          <span>{item.label}</span>
                        </>
                      )}
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <ModeToggle sidebar />
          </SidebarMenuItem>
        </SidebarMenu>
        <SidebarSeparator className="my-1" />
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SidebarMenuButton size="lg" tooltip={memberName}>
                  <Avatar className="size-8 rounded-lg">
                    {memberPhotoUrl === null ? null : (
                      <AvatarImage src={memberPhotoUrl} alt={memberName} />
                    )}
                    <AvatarFallback className="rounded-lg">
                      {initials}
                    </AvatarFallback>
                  </Avatar>
                  <div className="grid flex-1 text-left text-sm leading-tight">
                    <span className="truncate font-medium">{memberName}</span>
                    <span className="text-muted-foreground truncate text-xs">
                      {memberEmail}
                    </span>
                  </div>
                  <ChevronsUpDown className="ml-auto size-4" />
                </SidebarMenuButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                side={isMobile ? "top" : "right"}
                align="end"
                sideOffset={4}
                className="w-(--radix-dropdown-menu-trigger-width) max-w-[calc(100vw-1rem)] min-w-56 rounded-md"
              >
                <DropdownMenuLabel className="p-0 font-normal">
                  <div className="flex items-center gap-2 px-1 py-1.5 text-left text-sm">
                    <Avatar className="size-8 rounded-lg">
                      {memberPhotoUrl === null ? null : (
                        <AvatarImage src={memberPhotoUrl} alt={memberName} />
                      )}
                      <AvatarFallback className="rounded-lg">
                        {initials}
                      </AvatarFallback>
                    </Avatar>
                    <div className="grid flex-1 text-left text-sm leading-tight">
                      <span className="truncate font-medium">{memberName}</span>
                      <span className="text-muted-foreground truncate text-xs">
                        {memberEmail}
                      </span>
                    </div>
                  </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link
                    href={`/members/${memberId}`}
                    onClick={closeMobileSidebar}
                  >
                    <User />
                    Dane członka
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => {
                    void authClient
                      .signOut()
                      .then(({ error }) => {
                        if (error !== null) {
                          showActionError(error.code ?? error);
                          return;
                        }
                        closeMobileSidebar();
                        router.push("/login");
                      })
                      .catch(showActionError);
                  }}
                >
                  <LogOut />
                  Wyloguj
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
