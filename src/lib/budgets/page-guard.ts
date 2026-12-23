import { notFound } from "next/navigation";

import { OperationError } from "@/lib/operation-error";

/** Runs a read for a page: null when the member may not see it, a 404 when it isn't there. */
export async function readOrRefuse<T>(
  read: () => Promise<T>,
): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof OperationError) {
      if (error.code === "forbidden") {
        return null;
      }
      if (error.code === "not_found") {
        notFound();
      }
    }
    throw error;
  }
}
