import { isGithubConfigured } from "@/lib/integrations/github";

import { createDebouncedTask } from "./debounce";
import { notificationTargets, sendDataChangedNotifications } from "./notify";
import { publishChangedReadmes } from "./readme";
import { removeWithdrawnData } from "./removals";

const schedule = createDebouncedTask(async (task) => {
  if (task === "readmes") {
    await removeWithdrawnData();
    await publishChangedReadmes();
  } else {
    await sendDataChangedNotifications(notificationTargets());
  }
}, 10_000);

/** Call after saving a change to anything that gets published. */
export function publishedDataChanged(): void {
  const { website, docsRepository } = notificationTargets();
  if (website !== null || docsRepository !== null) {
    schedule("notifications");
  }
  if (isGithubConfigured()) {
    schedule("readmes");
  }
}
