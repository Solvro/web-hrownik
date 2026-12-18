/** Where each write command is served over REST; `:id` comes from the path. */
export const REST_ROUTES: Readonly<
  Record<string, { method: "POST" | "PATCH"; path: string }>
> = {
  create_member: { method: "POST", path: "/api/v1/members" },
  update_member: { method: "PATCH", path: "/api/v1/members/:id" },
  assign_role: { method: "POST", path: "/api/v1/role-assignments" },
  update_role_assignment: {
    method: "PATCH",
    path: "/api/v1/role-assignments/:id",
  },
  create_section: { method: "POST", path: "/api/v1/sections" },
  update_section: { method: "PATCH", path: "/api/v1/sections/:id" },
  create_project: { method: "POST", path: "/api/v1/projects" },
  update_project: { method: "PATCH", path: "/api/v1/projects/:id" },
  create_team: { method: "POST", path: "/api/v1/projects/:id/teams" },
  update_team: { method: "PATCH", path: "/api/v1/teams/:id" },
  add_team_member: { method: "POST", path: "/api/v1/teams/:id/members" },
  update_team_member: {
    method: "PATCH",
    path: "/api/v1/team-memberships/:id",
  },
};
