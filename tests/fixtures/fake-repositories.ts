import { createHash } from "node:crypto";

import { createFakeGithub } from "./fake-github";
import type { FakeGithub, FakeResponse } from "./fake-github";

export interface FakeRepository {
  private?: boolean;
  /** Path to content, per branch; "main" is the default one. */
  files: Record<string, string>;
  /** The default branch takes changes only through pull requests. */
  protected?: boolean;
}

export interface FakePull {
  number: number;
  repository: string;
  head: string;
  state: "open" | "closed";
}

export interface FakeRepositories extends FakeGithub {
  repositories: Map<string, FakeRepository>;
  branches: Map<string, Record<string, string>>;
  pulls: FakePull[];
  /** Commits made through the contents API, newest last. */
  commits: { repository: string; branch: string; content: string }[];
  /** Answers the next write with this instead of performing it. */
  failNextWrite: FakeResponse[];
}

function blobSha(content: string): string {
  return createHash("sha1").update(content).digest("hex");
}

const notFound = { status: 404, body: { message: "Not Found" } };

/** The repository endpoints HRownik publishes through, kept in memory. */
export function createFakeRepositories(
  initial: Record<string, FakeRepository>,
): FakeRepositories {
  const repositories = new Map(Object.entries(initial));
  const branches = new Map<string, Record<string, string>>();
  const pulls: FakePull[] = [];
  const commits: FakeRepositories["commits"] = [];
  const failNextWrite: FakeResponse[] = [];

  const handler = (url: URL, init: RequestInit, body: unknown) => {
    const method = init.method ?? "GET";
    const match = /^\/repos\/([^/]+\/[^/]+)(?:\/(.*))?$/.exec(
      decodeURIComponent(url.pathname),
    );
    const [, name = "", rest = ""] = match ?? [];
    const repository = repositories.get(name);
    if (repository === undefined) {
      return notFound;
    }
    const data = (body ?? {}) as Partial<Record<string, string>>;
    const filesOf = (branch: string | null | undefined) =>
      branch == null || branch === "main"
        ? repository.files
        : branches.get(`${name}:${branch}`);

    if (rest === "") {
      return {
        body: {
          default_branch: "main",
          private: repository.private ?? false,
        },
      };
    }
    if (rest === "readme" || rest.startsWith("contents/")) {
      if (method === "PUT") {
        const failure = failNextWrite.shift();
        if (failure !== undefined) {
          return failure;
        }
        const path = rest.slice("contents/".length);
        const branch = data.branch ?? "main";
        if (branch === "main" && repository.protected === true) {
          return {
            status: 409,
            body: {
              message:
                "Repository rule violations found\n\nChanges must be made through a pull request.",
            },
          };
        }
        const files = filesOf(branch);
        if (files === undefined) {
          return notFound;
        }
        if (path in files && data.sha !== blobSha(files[path])) {
          return { status: 409, body: { message: "sha does not match" } };
        }
        files[path] = Buffer.from(data.content ?? "", "base64").toString(
          "utf8",
        );
        commits.push({ repository: name, branch, content: files[path] });
        const sha = `commit-${String(commits.length)}`;
        return {
          body: {
            commit: {
              sha,
              html_url: `https://github.com/${name}/commit/${sha}`,
            },
          },
        };
      }
      const path =
        rest === "readme" ? "README.md" : rest.slice("contents/".length);
      const files = filesOf(url.searchParams.get("ref"));
      if (files === undefined || !(path in files)) {
        return notFound;
      }
      return {
        body: {
          type: "file",
          path,
          sha: blobSha(files[path]),
          encoding: "base64",
          content: Buffer.from(files[path]).toString("base64"),
        },
      };
    }
    if (rest === "git/ref/heads/main") {
      return { body: { object: { sha: "head" } } };
    }
    if (rest === "git/refs" && method === "POST") {
      const branch = (data.ref ?? "").replace("refs/heads/", "");
      if (branches.has(`${name}:${branch}`)) {
        return { status: 422, body: { message: "Reference already exists" } };
      }
      branches.set(`${name}:${branch}`, { ...repository.files });
      return { status: 201, body: {} };
    }
    if (rest.startsWith("git/refs/heads/") && method === "PATCH") {
      const branch = rest.slice("git/refs/heads/".length);
      branches.set(`${name}:${branch}`, { ...repository.files });
      return { body: {} };
    }
    const pullView = (pull: FakePull) => ({
      number: pull.number,
      state: pull.state,
      html_url: `https://github.com/${name}/pull/${String(pull.number)}`,
    });
    if (rest === "pulls" && method === "GET") {
      return {
        body: pulls
          .filter((pull) => pull.repository === name && pull.state === "open")
          .map((pull) => pullView(pull)),
      };
    }
    if (rest === "pulls" && method === "POST") {
      const pull: FakePull = {
        number: pulls.length + 1,
        repository: name,
        head: data.head ?? "",
        state: "open",
      };
      pulls.push(pull);
      return { status: 201, body: pullView(pull) };
    }
    if (rest.startsWith("pulls/") && method === "PATCH") {
      const pull = pulls.find(
        (entry) => entry.number === Number(rest.slice("pulls/".length)),
      );
      if (pull === undefined) {
        return notFound;
      }
      pull.state = "closed";
      return { body: pullView(pull) };
    }
    return notFound;
  };

  return {
    ...createFakeGithub(handler),
    repositories,
    branches,
    pulls,
    commits,
    failNextWrite,
  };
}
