import { createDebouncedTask } from "./debounce";
import { notificationTargets, sendDataChangedNotifications } from "./notify";

const scheduleNotifications = createDebouncedTask(async () => {
  await sendDataChangedNotifications(notificationTargets());
}, 10_000);

/** Call after saving a change to anything that gets published. */
export function publishedDataChanged(): void {
  const { website, docsRepository } = notificationTargets();
  if (website !== null || docsRepository !== null) {
    scheduleNotifications("notifications");
  }
}
