/**
 * Suggests the recruitment edition name for a date (YYYY-MM-DD, Polish time).
 * The winter edition runs from 1 August, the summer one from 1 February; a
 * January date still belongs to the winter edition that started the previous
 * August, so its year is the year that edition began.
 */
export function suggestRecruitmentEdition(date: string): string {
  const [year, month] = date.split("-").map(Number);
  if (month >= 8) {
    return `Rekrutacja ${String(year)} Zima`;
  }
  if (month >= 2) {
    return `Rekrutacja ${String(year)} Lato`;
  }
  return `Rekrutacja ${String(year - 1)} Zima`;
}
