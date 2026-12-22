/** The end date only means something while the project is completed. */
export function projectEndDate(row: {
  status: string;
  endedAt: Date | null;
}): Date | null {
  return row.status === "completed" ? row.endedAt : null;
}
