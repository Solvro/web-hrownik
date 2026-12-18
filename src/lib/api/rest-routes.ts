/**
 * Where each write command is served over REST. `pathField` is the input
 * field that `:id` in the path fills; it must not be repeated in the body.
 */
export const REST_ROUTES: Readonly<
  Record<
    string,
    { method: "POST" | "PATCH"; path: string; pathField: string | null }
  >
> = {
  create_member: { method: "POST", path: "/api/v1/members", pathField: null },
  update_member: {
    method: "PATCH",
    path: "/api/v1/members/:id",
    pathField: "memberId",
  },
  assign_role: {
    method: "POST",
    path: "/api/v1/role-assignments",
    pathField: null,
  },
  update_role_assignment: {
    method: "PATCH",
    path: "/api/v1/role-assignments/:id",
    pathField: "roleAssignmentId",
  },
  create_section: {
    method: "POST",
    path: "/api/v1/sections",
    pathField: null,
  },
  update_section: {
    method: "PATCH",
    path: "/api/v1/sections/:id",
    pathField: "sectionId",
  },
  create_project: {
    method: "POST",
    path: "/api/v1/projects",
    pathField: null,
  },
  update_project: {
    method: "PATCH",
    path: "/api/v1/projects/:id",
    pathField: "projectId",
  },
  create_team: {
    method: "POST",
    path: "/api/v1/projects/:id/teams",
    pathField: "projectId",
  },
  update_team: {
    method: "PATCH",
    path: "/api/v1/teams/:id",
    pathField: "teamId",
  },
  add_team_member: {
    method: "POST",
    path: "/api/v1/teams/:id/members",
    pathField: "teamId",
  },
  update_team_member: {
    method: "PATCH",
    path: "/api/v1/team-memberships/:id",
    pathField: "teamMembershipId",
  },
};
