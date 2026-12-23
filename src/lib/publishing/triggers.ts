import { isGithubConfigured } from "@/lib/integrations/github";

import { createDebouncedTask } from "./debounce";
import { notificationTargets, sendDataChangedNotifications } from "./notify";
import { publishChangedReadmes } from "./readme";

const schedule = createDebouncedTask(async (task) => {
  await (task === "readmes"
    ? publishChangedReadmes()
    : sendDataChangedNotifications(notificationTargets()));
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
