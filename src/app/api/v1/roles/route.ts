import { listReadOnly } from "@/lib/api/read-only";
import { roleApiConfig } from "@/lib/api/resources";

export async function GET(request: Request) {
  return listReadOnly(request, roleApiConfig);
}
