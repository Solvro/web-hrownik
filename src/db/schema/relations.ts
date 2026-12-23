import { relations } from "drizzle-orm";

import { user } from "@/db/auth-schema";

import {
  accessEvent,
  accessException,
  accessOperation,
  accessOperationBatch,
  externalAccount,
  externalMembership,
} from "./access";
import { apiKey, apiKeyEndpointStat } from "./api-keys";
import { boardSettings, boardTerm } from "./boards";
import { budget, budgetCategory, budgetEntry } from "./budgets";
import {
  githubActivityEvent,
  projectRepository,
  teamRepository,
} from "./github";
import {
  knowledgeArticle,
  knowledgeArticleTag,
  knowledgeTag,
} from "./knowledge";
import {
  boardMeeting,
  boardMeetingActionItem,
  boardMeetingAgendaItem,
  boardMeetingAttendee,
} from "./meetings";
import { member, memberEmail, memberHrNote } from "./members";
import { project, projectStatus, team, teamMember } from "./projects";
import { memberRecruitment } from "./recruitment";
import {
  permissionGrant,
  permissionGroup,
  roleAssignment,
  roleDefinition,
  roleDefinitionPermissionGroup,
} from "./roles";
import { memberSection, section } from "./sections";

export const userRelations = relations(user, ({ one }) => ({
  member: one(member, { fields: [user.id], references: [member.userId] }),
}));

export const memberRelations = relations(member, ({ many, one }) => ({
  user: one(user, { fields: [member.userId], references: [user.id] }),
  parent: one(member, {
    fields: [member.parentId],
    references: [member.id],
    relationName: "memberParent",
  }),
  children: many(member, { relationName: "memberParent" }),
  emails: many(memberEmail),
  hrNote: one(memberHrNote),
  sections: many(memberSection),
  roleAssignments: many(roleAssignment),
  teamMemberships: many(teamMember),
  activityEvents: many(githubActivityEvent),
  recruitments: many(memberRecruitment),
  externalAccounts: many(externalAccount),
}));

export const memberRecruitmentRelations = relations(
  memberRecruitment,
  ({ one }) => ({
    member: one(member, {
      fields: [memberRecruitment.memberId],
      references: [member.id],
    }),
  }),
);

export const memberHrNoteRelations = relations(memberHrNote, ({ one }) => ({
  member: one(member, {
    fields: [memberHrNote.memberId],
    references: [member.id],
  }),
}));

export const memberEmailRelations = relations(memberEmail, ({ one }) => ({
  member: one(member, {
    fields: [memberEmail.memberId],
    references: [member.id],
  }),
}));

export const sectionRelations = relations(section, ({ many }) => ({
  members: many(memberSection),
  roleAssignments: many(roleAssignment),
}));

export const boardTermRelations = relations(boardTerm, ({ many }) => ({
  roleAssignments: many(roleAssignment),
}));

export const boardSettingsRelations = relations(boardSettings, ({ one }) => ({
  activeBoardTerm: one(boardTerm, {
    fields: [boardSettings.activeBoardTermId],
    references: [boardTerm.id],
  }),
}));

export const memberSectionRelations = relations(memberSection, ({ one }) => ({
  member: one(member, {
    fields: [memberSection.memberId],
    references: [member.id],
  }),
  section: one(section, {
    fields: [memberSection.sectionId],
    references: [section.id],
  }),
}));

export const roleDefinitionRelations = relations(
  roleDefinition,
  ({ many }) => ({
    assignments: many(roleAssignment),
    teamMembers: many(teamMember),
    permissionGroupLinks: many(roleDefinitionPermissionGroup),
  }),
);

export const permissionGroupRelations = relations(
  permissionGroup,
  ({ many }) => ({
    grants: many(permissionGrant),
    roleLinks: many(roleDefinitionPermissionGroup),
  }),
);

export const permissionGrantRelations = relations(
  permissionGrant,
  ({ one }) => ({
    permissionGroup: one(permissionGroup, {
      fields: [permissionGrant.permissionGroupId],
      references: [permissionGroup.id],
    }),
  }),
);

export const roleDefinitionPermissionGroupRelations = relations(
  roleDefinitionPermissionGroup,
  ({ one }) => ({
    roleDefinition: one(roleDefinition, {
      fields: [roleDefinitionPermissionGroup.roleDefinitionId],
      references: [roleDefinition.id],
    }),
    permissionGroup: one(permissionGroup, {
      fields: [roleDefinitionPermissionGroup.permissionGroupId],
      references: [permissionGroup.id],
    }),
  }),
);

export const roleAssignmentRelations = relations(roleAssignment, ({ one }) => ({
  member: one(member, {
    fields: [roleAssignment.memberId],
    references: [member.id],
  }),
  roleDefinition: one(roleDefinition, {
    fields: [roleAssignment.roleDefinitionId],
    references: [roleDefinition.id],
  }),
  boardTerm: one(boardTerm, {
    fields: [roleAssignment.boardTermId],
    references: [boardTerm.id],
  }),
  section: one(section, {
    fields: [roleAssignment.sectionId],
    references: [section.id],
  }),
  project: one(project, {
    fields: [roleAssignment.projectId],
    references: [project.id],
  }),
}));

export const projectRelations = relations(project, ({ many }) => ({
  repositories: many(projectRepository),
  teams: many(team),
  roleAssignments: many(roleAssignment),
  activityEvents: many(githubActivityEvent),
  statusHistory: many(projectStatus),
}));

export const projectStatusRelations = relations(projectStatus, ({ one }) => ({
  project: one(project, {
    fields: [projectStatus.projectId],
    references: [project.id],
  }),
}));

export const teamRelations = relations(team, ({ one, many }) => ({
  project: one(project, {
    fields: [team.projectId],
    references: [project.id],
  }),
  members: many(teamMember),
  repositories: many(teamRepository),
}));

export const teamMemberRelations = relations(teamMember, ({ one }) => ({
  team: one(team, { fields: [teamMember.teamId], references: [team.id] }),
  member: one(member, {
    fields: [teamMember.memberId],
    references: [member.id],
  }),
  roleDefinition: one(roleDefinition, {
    fields: [teamMember.roleDefinitionId],
    references: [roleDefinition.id],
  }),
}));

export const projectRepositoryRelations = relations(
  projectRepository,
  ({ one, many }) => ({
    project: one(project, {
      fields: [projectRepository.projectId],
      references: [project.id],
    }),
    activityEvents: many(githubActivityEvent),
    teams: many(teamRepository),
  }),
);

export const teamRepositoryRelations = relations(teamRepository, ({ one }) => ({
  team: one(team, { fields: [teamRepository.teamId], references: [team.id] }),
  projectRepository: one(projectRepository, {
    fields: [teamRepository.projectRepositoryId],
    references: [projectRepository.id],
  }),
}));

export const apiKeyRelations = relations(apiKey, ({ one, many }) => ({
  createdBy: one(member, {
    fields: [apiKey.createdByMemberId],
    references: [member.id],
  }),
  endpointStats: many(apiKeyEndpointStat),
}));

export const apiKeyEndpointStatRelations = relations(
  apiKeyEndpointStat,
  ({ one }) => ({
    apiKey: one(apiKey, {
      fields: [apiKeyEndpointStat.apiKeyId],
      references: [apiKey.id],
    }),
  }),
);

export const githubActivityEventRelations = relations(
  githubActivityEvent,
  ({ one }) => ({
    project: one(project, {
      fields: [githubActivityEvent.projectId],
      references: [project.id],
    }),
    projectRepository: one(projectRepository, {
      fields: [githubActivityEvent.projectRepositoryId],
      references: [projectRepository.id],
    }),
    member: one(member, {
      fields: [githubActivityEvent.memberId],
      references: [member.id],
    }),
  }),
);

export const externalAccountRelations = relations(
  externalAccount,
  ({ one, many }) => ({
    member: one(member, {
      fields: [externalAccount.memberId],
      references: [member.id],
    }),
    memberships: many(externalMembership),
    exceptions: many(accessException),
  }),
);

export const externalMembershipRelations = relations(
  externalMembership,
  ({ one }) => ({
    account: one(externalAccount, {
      fields: [externalMembership.externalAccountId],
      references: [externalAccount.id],
    }),
  }),
);

export const accessExceptionRelations = relations(
  accessException,
  ({ one }) => ({
    account: one(externalAccount, {
      fields: [accessException.externalAccountId],
      references: [externalAccount.id],
    }),
    member: one(member, {
      fields: [accessException.memberId],
      references: [member.id],
    }),
  }),
);

export const accessOperationBatchRelations = relations(
  accessOperationBatch,
  ({ many, one }) => ({
    operations: many(accessOperation),
    createdBy: one(member, {
      fields: [accessOperationBatch.createdByMemberId],
      references: [member.id],
    }),
  }),
);

export const accessOperationRelations = relations(
  accessOperation,
  ({ one }) => ({
    batch: one(accessOperationBatch, {
      fields: [accessOperation.batchId],
      references: [accessOperationBatch.id],
    }),
    account: one(externalAccount, {
      fields: [accessOperation.externalAccountId],
      references: [externalAccount.id],
    }),
    member: one(member, {
      fields: [accessOperation.memberId],
      references: [member.id],
    }),
  }),
);

export const accessEventRelations = relations(accessEvent, ({ one }) => ({
  account: one(externalAccount, {
    fields: [accessEvent.externalAccountId],
    references: [externalAccount.id],
  }),
  member: one(member, {
    fields: [accessEvent.memberId],
    references: [member.id],
  }),
  operation: one(accessOperation, {
    fields: [accessEvent.operationId],
    references: [accessOperation.id],
  }),
}));

export const knowledgeArticleRelations = relations(
  knowledgeArticle,
  ({ one, many }) => ({
    project: one(project, {
      fields: [knowledgeArticle.projectId],
      references: [project.id],
    }),
    tags: many(knowledgeArticleTag),
  }),
);

export const knowledgeArticleTagRelations = relations(
  knowledgeArticleTag,
  ({ one }) => ({
    article: one(knowledgeArticle, {
      fields: [knowledgeArticleTag.articleId],
      references: [knowledgeArticle.id],
    }),
    tag: one(knowledgeTag, {
      fields: [knowledgeArticleTag.tagId],
      references: [knowledgeTag.id],
    }),
  }),
);

export const boardMeetingRelations = relations(
  boardMeeting,
  ({ one, many }) => ({
    createdBy: one(member, {
      fields: [boardMeeting.createdByMemberId],
      references: [member.id],
    }),
    attendees: many(boardMeetingAttendee),
    agendaItems: many(boardMeetingAgendaItem),
    actionItems: many(boardMeetingActionItem),
  }),
);

export const boardMeetingAttendeeRelations = relations(
  boardMeetingAttendee,
  ({ one }) => ({
    meeting: one(boardMeeting, {
      fields: [boardMeetingAttendee.meetingId],
      references: [boardMeeting.id],
    }),
    member: one(member, {
      fields: [boardMeetingAttendee.memberId],
      references: [member.id],
    }),
  }),
);

export const budgetRelations = relations(budget, ({ one, many }) => ({
  project: one(project, {
    fields: [budget.projectId],
    references: [project.id],
  }),
  entries: many(budgetEntry),
}));

export const budgetCategoryRelations = relations(
  budgetCategory,
  ({ many }) => ({
    entries: many(budgetEntry),
  }),
);

export const budgetEntryRelations = relations(budgetEntry, ({ one }) => ({
  budget: one(budget, {
    fields: [budgetEntry.budgetId],
    references: [budget.id],
  }),
  category: one(budgetCategory, {
    fields: [budgetEntry.categoryId],
    references: [budgetCategory.id],
  }),
}));

export const boardMeetingAgendaItemRelations = relations(
  boardMeetingAgendaItem,
  ({ one }) => ({
    meeting: one(boardMeeting, {
      fields: [boardMeetingAgendaItem.meetingId],
      references: [boardMeeting.id],
    }),
    owner: one(member, {
      fields: [boardMeetingAgendaItem.ownerMemberId],
      references: [member.id],
    }),
  }),
);

export const boardMeetingActionItemRelations = relations(
  boardMeetingActionItem,
  ({ one }) => ({
    meeting: one(boardMeeting, {
      fields: [boardMeetingActionItem.meetingId],
      references: [boardMeeting.id],
    }),
    agendaItem: one(boardMeetingAgendaItem, {
      fields: [boardMeetingActionItem.agendaItemId],
      references: [boardMeetingAgendaItem.id],
    }),
    owner: one(member, {
      fields: [boardMeetingActionItem.ownerMemberId],
      references: [member.id],
    }),
  }),
);
