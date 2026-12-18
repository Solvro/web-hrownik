import { NextResponse } from "next/server";
import * as z from "zod";

import { authenticateApiKey } from "@/lib/api/authenticate";
import { WRITE_COMMANDS } from "@/lib/api/commands";
import { REST_ROUTES } from "@/lib/api/rest-routes";
import { confirmationSchema } from "@/lib/schemas/api-confirmation";

/** The request body of every write endpoint, exactly as REST accepts it. */
export async function GET(request: Request) {
  const auth = await authenticateApiKey(request, "commands");
  if (!auth.ok) {
    return auth.response;
  }
  return NextResponse.json({
    data: WRITE_COMMANDS.map((command) => {
      const { method, path, pathField } = REST_ROUTES[command.name];
      const bodySchema = z.strictObject({
        ...Object.fromEntries(
          Object.entries(command.input.shape).filter(
            ([name]) => name !== pathField,
          ),
        ),
        confirmation: confirmationSchema.optional(),
      });
      return {
        name: command.name,
        title: command.title,
        description: command.description,
        method,
        path,
        // The input field `:id` stands for.
        pathField,
        body: z.toJSONSchema(bodySchema, {
          io: "input",
          unrepresentable: "any",
        }),
      };
    }),
  });
}
