import type { DatabaseExecutor } from "@/db";
import { accessEvent } from "@/db/schema/access";

/**
 * Records a configuration or account change (rules, exceptions, delegation,
 * links) in the access history. Executed operations log themselves.
 */
export async function recordAccessEvent(
  executor: DatabaseExecutor,
  event: Omit<typeof accessEvent.$inferInsert, "id" | "createdAt" | "result"> &
    Partial<Pick<typeof accessEvent.$inferInsert, "result">>,
): Promise<void> {
  await executor.insert(accessEvent).values({ result: "ok", ...event });
}
