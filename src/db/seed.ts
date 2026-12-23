import { hashPassword } from "better-auth/crypto";
import { and, eq, inArray, notExists } from "drizzle-orm";

import { db } from "@/db";
import { account, user } from "@/db/auth-schema";
import { boardSettings, boardTerm } from "@/db/schema/boards";
import { budgetCategory } from "@/db/schema/budgets";
import { member, memberEmail } from "@/db/schema/members";
import { env } from "@/env";
import { defaultBudgetCategories } from "@/lib/budgets/default-categories";

import {
  permissionGrant,
  permissionGroup,
  roleAssignment,
  roleDefinition,
  roleDefinitionPermissionGroup,
} from "./schema/roles";

const roleDefinitions: (typeof roleDefinition.$inferInsert)[] = [
  // Sekcja
  { scope: "section", name: "przewodniczący" },
  { scope: "section", name: "wiceprzewodniczący" },
  { scope: "section", name: "członek" },

  // Zarząd
  { scope: "board", name: "prezes" },
  { scope: "board", name: "wiceprezes" },
  { scope: "board", name: "sekretarz" },

  // Zespół projektu — pełne nazwy, bez skrótów; admin może dodać własne w panelu.
  { scope: "project_team", name: "Project Manager" },
  { scope: "project_team", name: "Tech Lead" },
  { scope: "project_team", name: "programista" },
  { scope: "project_team", name: "UI/UX designer" },
  { scope: "project_team", name: "członek zespołu" },

  // Cały projekt.
  { scope: "project", name: "Product Owner" },
];

const PROJECT_TEAM_LEAD_ROLE_NAMES = ["Project Manager", "Tech Lead"];
const PROJECT_LEAD_ROLE_NAMES = ["Product Owner"];

const permissionGroups: (typeof permissionGroup.$inferInsert)[] = [
  {
    name: "Zarząd",
    description: "Pełne zarządzanie członkami, sekcjami, projektami i rolami.",
  },
  {
    name: "Liderzy projektów",
    description:
      "Prowadzenie własnego projektu (nadawane przez rolę w zespole).",
  },
  {
    name: "Właściciele projektów",
    description: "Zarządzanie całym projektem (nadawane rolą projektu).",
  },
];

const ZARZAD_GRANTS = [
  { resource: "members", action: "read" },
  { resource: "members", action: "write" },
  { resource: "boards", action: "read" },
  { resource: "boards", action: "write" },
  { resource: "sections", action: "read" },
  { resource: "sections", action: "write" },
  { resource: "projects", action: "read" },
  { resource: "projects", action: "write" },
  { resource: "knowledge", action: "write" },
  { resource: "roles", action: "read" },
  { resource: "roles", action: "write" },
  { resource: "integrations", action: "read" },
  { resource: "integrations", action: "write" },
  { resource: "finances", action: "read" },
  { resource: "finances", action: "write" },
  { resource: "meetings", action: "read" },
  { resource: "meetings", action: "write" },
];

const SEED_BOARD_NAME = "XVIII Zarząd";

const PROJECT_LEAD_GRANTS = [{ resource: "project_team", action: "lead" }];

async function seed() {
  await db
    .insert(roleDefinition)
    .values(roleDefinitions)
    .onConflictDoNothing({
      target: [roleDefinition.scope, roleDefinition.name],
    });
  // Rename the active placeholder from migrations or older seeds in place.
  await db
    .update(boardTerm)
    .set({ name: SEED_BOARD_NAME, updatedAt: new Date() })
    .where(
      and(
        inArray(boardTerm.name, [
          "Aktualna kadencja",
          "Zaimportowana kadencja",
        ]),
        eq(
          boardTerm.id,
          db
            .select({ id: boardSettings.activeBoardTermId })
            .from(boardSettings),
        ),
        notExists(
          db
            .select({ id: boardTerm.id })
            .from(boardTerm)
            .where(eq(boardTerm.name, SEED_BOARD_NAME)),
        ),
      ),
    );

  const [currentBoardTerm] = await db
    .insert(boardTerm)
    .values({ name: SEED_BOARD_NAME })
    .onConflictDoUpdate({
      target: boardTerm.name,
      set: { updatedAt: new Date() },
    })
    .returning();
  await db
    .insert(boardSettings)
    .values({ id: "singleton", activeBoardTermId: currentBoardTerm.id })
    .onConflictDoNothing({ target: boardSettings.id });

  await db
    .insert(permissionGroup)
    .values(permissionGroups)
    .onConflictDoNothing({ target: permissionGroup.name });

  const zarzadGroup = await db.query.permissionGroup.findFirst({
    where: eq(permissionGroup.name, "Zarząd"),
  });
  const projectLeadGroup = await db.query.permissionGroup.findFirst({
    where: eq(permissionGroup.name, "Liderzy projektów"),
  });
  const projectOwnerGroup = await db.query.permissionGroup.findFirst({
    where: eq(permissionGroup.name, "Właściciele projektów"),
  });
  if (
    zarzadGroup === undefined ||
    projectLeadGroup === undefined ||
    projectOwnerGroup === undefined
  ) {
    throw new Error("Permission groups were not seeded.");
  }

  await db
    .insert(permissionGrant)
    .values(
      ZARZAD_GRANTS.map((grant) => ({
        ...grant,
        permissionGroupId: zarzadGroup.id,
      })),
    )
    .onConflictDoNothing({
      target: [
        permissionGrant.permissionGroupId,
        permissionGrant.resource,
        permissionGrant.action,
      ],
    });
  await db
    .insert(permissionGrant)
    .values(
      PROJECT_LEAD_GRANTS.map((grant) => ({
        ...grant,
        permissionGroupId: projectLeadGroup.id,
      })),
    )
    .onConflictDoNothing({
      target: [
        permissionGrant.permissionGroupId,
        permissionGrant.resource,
        permissionGrant.action,
      ],
    });
  await db
    .insert(permissionGrant)
    .values(
      PROJECT_LEAD_GRANTS.map((grant) => ({
        ...grant,
        permissionGroupId: projectOwnerGroup.id,
      })),
    )
    .onConflictDoNothing({
      target: [
        permissionGrant.permissionGroupId,
        permissionGrant.resource,
        permissionGrant.action,
      ],
    });

  const boardRoles = await db.query.roleDefinition.findMany({
    where: eq(roleDefinition.scope, "board"),
  });
  await db
    .insert(roleDefinitionPermissionGroup)
    .values(
      boardRoles.map((role) => ({
        roleDefinitionId: role.id,
        permissionGroupId: zarzadGroup.id,
      })),
    )
    .onConflictDoNothing({
      target: [
        roleDefinitionPermissionGroup.roleDefinitionId,
        roleDefinitionPermissionGroup.permissionGroupId,
      ],
    });

  const projectTeamLeadRoles = await db.query.roleDefinition.findMany({
    where: and(
      eq(roleDefinition.scope, "project_team"),
      inArray(roleDefinition.name, PROJECT_TEAM_LEAD_ROLE_NAMES),
    ),
  });
  await db
    .insert(roleDefinitionPermissionGroup)
    .values(
      projectTeamLeadRoles.map((role) => ({
        roleDefinitionId: role.id,
        permissionGroupId: projectLeadGroup.id,
      })),
    )
    .onConflictDoNothing({
      target: [
        roleDefinitionPermissionGroup.roleDefinitionId,
        roleDefinitionPermissionGroup.permissionGroupId,
      ],
    });

  const projectLeadRoles = await db.query.roleDefinition.findMany({
    where: and(
      eq(roleDefinition.scope, "project"),
      inArray(roleDefinition.name, PROJECT_LEAD_ROLE_NAMES),
    ),
  });
  await db
    .insert(roleDefinitionPermissionGroup)
    .values(
      projectLeadRoles.map((role) => ({
        roleDefinitionId: role.id,
        permissionGroupId: projectOwnerGroup.id,
      })),
    )
    .onConflictDoNothing({
      target: [
        roleDefinitionPermissionGroup.roleDefinitionId,
        roleDefinitionPermissionGroup.permissionGroupId,
      ],
    });

  await db
    .insert(budgetCategory)
    .values(defaultBudgetCategories)
    .onConflictDoNothing();

  const adminUser = await seedAdminUser(zarzadGroup.id);

  console.log(`Seeded ${roleDefinitions.length} role definitions.`);
  console.log(`Seeded admin user ${adminUser.email}.`);
}

async function seedAdminUser(zarzadGroupId: string) {
  const email = env.ADMIN_EMAIL.toLowerCase();
  const now = new Date();

  const existingUser = await db
    .select()
    .from(user)
    .where(eq(user.email, email))
    .limit(1);

  const [adminUser] =
    existingUser.length > 0
      ? await db
          .update(user)
          .set({
            name: "Administrator",
            emailVerified: true,
            updatedAt: now,
          })
          .where(eq(user.id, existingUser[0].id))
          .returning()
      : await db
          .insert(user)
          .values({
            id: crypto.randomUUID(),
            name: "Administrator",
            email,
            emailVerified: true,
            createdAt: now,
            updatedAt: now,
          })
          .returning();

  const password = await hashPassword(env.ADMIN_PASSWORD);
  const existingCredentialAccount = await db
    .select()
    .from(account)
    .where(
      and(
        eq(account.userId, adminUser.id),
        eq(account.providerId, "credential"),
      ),
    )
    .limit(1);

  await (existingCredentialAccount.length > 0
    ? db
        .update(account)
        .set({ password, updatedAt: now })
        .where(eq(account.id, existingCredentialAccount[0].id))
    : db.insert(account).values({
        id: crypto.randomUUID(),
        accountId: adminUser.id,
        providerId: "credential",
        userId: adminUser.id,
        password,
        createdAt: now,
        updatedAt: now,
      }));

  const existingMember = await db
    .select()
    .from(member)
    .where(eq(member.userId, adminUser.id))
    .limit(1);

  const [adminMember] =
    existingMember.length > 0
      ? await db
          .update(member)
          .set({ fullName: "Administrator", status: "active", updatedAt: now })
          .where(eq(member.id, existingMember[0].id))
          .returning()
      : await db
          .insert(member)
          .values({
            id: crypto.randomUUID(),
            userId: adminUser.id,
            fullName: "Administrator",
            status: "active",
            createdAt: now,
            updatedAt: now,
          })
          .returning();

  await db
    .insert(memberEmail)
    .values({
      id: crypto.randomUUID(),
      memberId: adminMember.id,
      email,
      kind: "login",
      verifiedAt: now,
    })
    .onConflictDoNothing({ target: memberEmail.email });

  const boardRole = await db.query.roleDefinition.findFirst({
    where: and(
      eq(roleDefinition.scope, "board"),
      eq(roleDefinition.name, "prezes"),
    ),
    with: {
      permissionGroupLinks: {
        where: eq(
          roleDefinitionPermissionGroup.permissionGroupId,
          zarzadGroupId,
        ),
      },
    },
  });

  if (boardRole === undefined || boardRole.permissionGroupLinks.length === 0) {
    throw new Error("Board role definition was not seeded.");
  }

  const existingBoardAssignment = await db
    .select()
    .from(roleAssignment)
    .where(
      and(
        eq(roleAssignment.memberId, adminMember.id),
        eq(roleAssignment.roleDefinitionId, boardRole.id),
      ),
    )
    .limit(1);

  if (existingBoardAssignment.length === 0) {
    await db.insert(roleAssignment).values({
      id: crypto.randomUUID(),
      memberId: adminMember.id,
      roleDefinitionId: boardRole.id,
      boardTermId: await getActiveBoardTermId(),
      startedAt: now,
    });
  }

  return adminUser;
}

async function getActiveBoardTermId(): Promise<string> {
  const settings = await db.query.boardSettings.findFirst();
  if (
    settings?.activeBoardTermId === undefined ||
    settings.activeBoardTermId === null
  ) {
    throw new Error("Board term was not seeded.");
  }
  return settings.activeBoardTermId;
}

await seed();
process.exit(0);
