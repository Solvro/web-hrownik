export const MEETING_TYPES = [
  "board",
  "strategic",
  "operational",
  "other",
] as const;
export type MeetingType = (typeof MEETING_TYPES)[number];

export const MEETING_STATUSES = ["planned", "completed", "cancelled"] as const;
export type MeetingStatus = (typeof MEETING_STATUSES)[number];

export const PRESENCES = ["present", "absent", "excused"] as const;
export type Presence = (typeof PRESENCES)[number];

export const ACTION_STATUSES = ["open", "done", "cancelled"] as const;
export type ActionStatus = (typeof ACTION_STATUSES)[number];

export const meetingTypeLabels: Record<MeetingType, string> = {
  board: "Zarządowe",
  strategic: "Strategiczne",
  operational: "Operacyjne",
  other: "Inne",
};

export const meetingStatusLabels: Record<MeetingStatus, string> = {
  planned: "Zaplanowane",
  completed: "Odbyte",
  cancelled: "Odwołane",
};

export const presenceLabels: Record<Presence, string> = {
  present: "Obecny/a",
  absent: "Nieobecny/a",
  excused: "Usprawiedliwiony/a",
};

export const actionStatusLabels: Record<ActionStatus, string> = {
  open: "Do zrobienia",
  done: "Zrobione",
  cancelled: "Anulowane",
};
