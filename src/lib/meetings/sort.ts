/** Upcoming planned meetings first, soonest on top; then the rest, newest first. */
export function sortMeetings<T extends { scheduledAt: Date; status: string }>(
  meetings: readonly T[],
  now: Date,
): T[] {
  const isUpcoming = (meeting: T) =>
    meeting.status === "planned" &&
    meeting.scheduledAt.getTime() >= now.getTime();
  return meetings.toSorted((a, b) => {
    const upcomingA = isUpcoming(a);
    const upcomingB = isUpcoming(b);
    if (upcomingA !== upcomingB) {
      return upcomingA ? -1 : 1;
    }
    const delta = a.scheduledAt.getTime() - b.scheduledAt.getTime();
    return upcomingA ? delta : -delta;
  });
}
