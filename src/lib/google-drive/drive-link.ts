const DRIVE_ID = /^[\w-]{10,}$/u;

/**
 * The shared drive's id from what someone pasted: the address from the
 * browser (`…/drive/folders/<id>`, `…/drive/u/1/folders/<id>`, `?id=<id>`)
 * or the id itself. Null when it is neither.
 */
export function parseDriveId(input: string): string | null {
  const value = input.trim();
  if (DRIVE_ID.test(value)) {
    return value;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.hostname !== "drive.google.com") {
    return null;
  }
  const id =
    /\/folders\/([^/]+)/u.exec(url.pathname)?.[1] ?? url.searchParams.get("id");
  return id !== null && DRIVE_ID.test(id) ? id : null;
}
