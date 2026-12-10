import { afterEach, describe, expect, it, vi } from "vitest";

import { POST as scanRoute } from "@/app/api/v1/cron/access-scan/route";
import { POST as workerRoute } from "@/app/api/v1/cron/access-worker/route";
import {
  registerAccessProvider,
  unregisterAccessProvider,
} from "@/lib/access/providers/registry";

import { createFakeProvider } from "../fixtures/fake-access-provider";
import { resetAccessTables } from "./access-helpers";

const cron = vi.hoisted(() => ({ secret: undefined as string | undefined }));

vi.mock("@/env", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/env")>();
  return {
    env: new Proxy(original.env, {
      get: (target, key): unknown =>
        key === "CRON_SECRET" ? cron.secret : Reflect.get(target, key),
    }),
  };
});

function request(authorization?: string) {
  return new Request("http://localhost/api/v1/cron/access-worker", {
    method: "POST",
    headers: authorization === undefined ? {} : { authorization },
  });
}

describe("cron routes", () => {
  afterEach(() => {
    cron.secret = undefined;
    unregisterAccessProvider("discord");
  });

  it("are disabled while CRON_SECRET is unset", async () => {
    const response = await workerRoute(request("Bearer anything"));
    expect(response.status).toBe(503);
  });

  it.each([
    ["no header", undefined],
    ["wrong token", "Bearer wrong"],
    ["token prefix", "Bearer s3cre"],
    ["wrong scheme", "Basic s3cret"],
  ])("reject %s", async (_name, authorization) => {
    cron.secret = "s3cret";
    const workerResponse = await workerRoute(request(authorization));
    const scanResponse = await scanRoute(request(authorization));
    expect(workerResponse.status).toBe(401);
    expect(scanResponse.status).toBe(401);
  });

  it("run the worker with the right token", async () => {
    cron.secret = "s3cret";
    const response = await workerRoute(request("Bearer s3cret"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ batches: 0, operations: {} });
  });

  it("scan every configured platform with the right token", async () => {
    await resetAccessTables();
    cron.secret = "s3cret";
    registerAccessProvider(createFakeProvider("discord"));

    const response = await scanRoute(request("Bearer s3cret"));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      discord: { status: "succeeded", error: null },
    });
  });
});
