import { NextResponse } from "next/server";
import * as z from "zod";

import { authenticateApiKey } from "@/lib/api/authenticate";
import { WRITE_COMMANDS } from "@/lib/api/commands";
import { REST_ROUTES } from "@/lib/api/rest-routes";

/** The request body schema of every write endpoint, for REST clients. */
export async function GET(request: Request) {
  const auth = await authenticateApiKey(request, "commands");
  if (!auth.ok) {
    return auth.response;
  }
  return NextResponse.json({
    data: WRITE_COMMANDS.map((command) => ({
      name: command.name,
      title: command.title,
      description: command.description,
      ...REST_ROUTES[command.name],
      // The ID from the path is part of the schema; send it only there.
      idField: command.idField,
      body: z.toJSONSchema(command.input, {
        io: "input",
        unrepresentable: "any",
      }),
    })),
  });
}
