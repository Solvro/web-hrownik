import { RequestError } from "@octokit/request-error";
import { describe, expect, it } from "vitest";

import { describeGithubError } from "@/lib/publishing/github-files";

function forbidden(message: string) {
  return new RequestError(message, 403, {
    request: { method: "GET", url: "https://api.github.com/", headers: {} },
  });
}

describe("describeGithubError", () => {
  it("doesn't blame permissions for a file that is too large", () => {
    const tooLarge = forbidden(
      'This API returns blobs up to 1 MB in size: {"code":"too_large"}',
    );
    expect(describeGithubError(tooLarge)).toContain("za duży");
    expect(describeGithubError(forbidden("Forbidden"))).toContain("uprawnień");
  });
});
