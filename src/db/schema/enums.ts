import { pgEnum } from "drizzle-orm/pg-core";

export const memberStatusEnum = pgEnum("member_status", [
  "new",
  "active",
  "inactive",
  "honorary",
]);

export const emailKindEnum = pgEnum("email_kind", ["login", "notification"]);

export const roleScopeEnum = pgEnum("role_scope", [
  "section",
  "project_team",
  "project",
  "board",
]);

export const projectStatusEnum = pgEnum("project_status", [
  "active",
  "completed",
  "suspended",
]);

export const projectVisibilityEnum = pgEnum("project_visibility", [
  "internal",
  "public",
]);

export const activityTypeEnum = pgEnum("activity_type", [
  "commit",
  "pull_request",
  "issue",
]);

export const recruitmentSourceEnum = pgEnum("recruitment_source", [
  "eventownik",
]);

export const teamRepositoryPermissionEnum = pgEnum(
  "team_repository_permission",
  ["pull", "triage", "push", "maintain"],
);

export const repositoryGithubStatusEnum = pgEnum("repository_github_status", [
  "active",
  "archived",
  "deleted",
  "transferred",
]);

// Access sync (PLAN.md „Wspólny fundament faz 5–7").

export const accessProviderEnum = pgEnum("access_provider", [
  "discord",
  "github",
  "google_drive",
]);

export const accessSubjectTypeEnum = pgEnum("access_subject_type", [
  "member_status",
  "section",
  "role_definition",
  "team",
  "project",
  // Leaders of one project, see `MemberFacts.leads`.
  "project_leads",
]);

export const accessTargetKindEnum = pgEnum("access_target_kind", [
  "discord_guild",
  "discord_role",
  "github_org",
  "github_team",
  "github_repo",
  "drive",
]);

export const externalAccountDispositionEnum = pgEnum(
  "external_account_disposition",
  ["linked", "unmatched", "ignored"],
);

export const externalAccountLinkSourceEnum = pgEnum(
  "external_account_link_source",
  ["oauth", "manual", "matched"],
);

export const externalMembershipStateEnum = pgEnum("external_membership_state", [
  "member",
  "invited",
  "invite_failed",
  "collaborator",
]);

export const externalMembershipSourceEnum = pgEnum(
  "external_membership_source",
  ["scan", "webhook", "operation"],
);

export const accessExceptionKindEnum = pgEnum("access_exception_kind", [
  "keep",
  "skip",
]);

export const accessScanKindEnum = pgEnum("access_scan_kind", [
  "full",
  "member",
]);

export const accessScanStatusEnum = pgEnum("access_scan_status", [
  "running",
  "succeeded",
  "failed",
  // Another scan or batch held the provider lock.
  "skipped",
]);

export const accessOperationKindEnum = pgEnum("access_operation_kind", [
  "invite",
  "cancel_invite",
  "add",
  "remove",
  "set_level",
  "remove_from_platform",
  "set_target_permission",
]);

export const accessOperationStatusEnum = pgEnum("access_operation_status", [
  "pending",
  "running",
  "succeeded",
  "failed",
  "skipped",
  "cancelled",
]);

export const accessBatchStatusEnum = pgEnum("access_batch_status", [
  "pending",
  "completed",
]);

export const accessEventResultEnum = pgEnum("access_event_result", [
  "ok",
  "error",
]);

export const accessLinkRequestStatusEnum = pgEnum(
  "access_link_request_status",
  ["pending", "approved", "rejected", "superseded"],
);

// What an API key may do on top of its owner's permissions.
export const apiKeyAccessEnum = pgEnum("api_key_access", ["read", "write"]);

export const apiAuditSourceEnum = pgEnum("api_audit_source", ["api", "mcp"]);

export const apiAuditOutcomeEnum = pgEnum("api_audit_outcome", [
  "saved",
  "rejected",
]);

export const knowledgeVisibilityEnum = pgEnum("knowledge_visibility", [
  "all_members",
  "board",
  "project_leads",
  "project",
]);

export const projectReportReviewEnum = pgEnum("project_report_review", [
  "accepted",
  "returned",
]);

export const budgetScopeEnum = pgEnum("budget_scope", [
  "organization",
  "project",
]);

export const budgetEntryTypeEnum = pgEnum("budget_entry_type", [
  "income",
  "expense",
]);

export const budgetEntryStatusEnum = pgEnum("budget_entry_status", [
  "planned",
  "approved",
  "incurred",
  "settled",
  "rejected",
]);

// Board meetings (PLAN.md 11.3).
export const meetingTypeEnum = pgEnum("meeting_type", [
  "board",
  "strategic",
  "operational",
  "other",
]);

export const meetingStatusEnum = pgEnum("meeting_status", [
  "planned",
  "completed",
  "cancelled",
]);

export const meetingPresenceEnum = pgEnum("meeting_presence", [
  "present",
  "absent",
  "excused",
]);

export const meetingActionStatusEnum = pgEnum("meeting_action_status", [
  "open",
  "done",
  "cancelled",
]);
