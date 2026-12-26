import { spawnSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";

import { describe, expect, it } from "vite-plus/test";
import { parse } from "yaml";

interface WorkflowStep {
  name?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
}

interface Workflow {
  on: Record<string, { types?: string[] }>;
  concurrency?: {
    group?: string;
    "cancel-in-progress"?: boolean | string;
  };
  jobs: Record<
    string,
    {
      if?: string;
      permissions?: Record<string, string>;
      steps?: WorkflowStep[];
    }
  >;
}

const bot = "github-actions[bot]";
const repo = { owner: "slkiser", repo: "opencode-quota" };
const choose = "https://github.com/slkiser/opencode-quota/issues/new/choose";
const noForm = "<!-- no-form-issue-check -->";
const thin = "<!-- thin-issue-check -->";
const intake = "<!-- pr-intake-check -->";
const info = "needs info";
const title = "Sidebar shows a window twice";
const added = (name = info, by = bot, hours = 24) => ({
  event: "labeled",
  label: { name },
  actor: { login: by },
  created_at: new Date(Date.now() - hours * 3600000).toISOString(),
});
const removed = (by: string) => ({ ...added(info, by), event: "unlabeled" });
const comment = (body: string, by = bot) => ({ id: 42, body, user: { login: by } });
const labels = (names: string[]) => names.map((name) => ({ name }));

interface Fixture {
  title?: string;
  body?: string;
  labels?: string[];
  action?: string;
  draft?: boolean;
  pull_request?: object;
  state?: string;
  files?: (string | { filename: string; previous_filename: string })[];
  events?: ReturnType<typeof added>[];
  comments?: ReturnType<typeof comment>[];
  linked?: Record<number, { labels: string[]; pull_request?: object; repository_url?: string }>;
}
interface Call {
  method: string;
  body?: string;
  labels?: string[];
  name?: string;
  comment_id?: number;
  state?: string;
  state_reason?: string;
}

async function workflow(name: string): Promise<Workflow> {
  return parse(await readFile(`.github/workflows/${name}.yml`, "utf8")) as Workflow;
}

// Run the shipped github-script with stale event data and separate live API responses.
async function run(name: string, job: string, fixture: Fixture): Promise<Call[]> {
  const script = (await workflow(name)).jobs[job]?.steps?.[0]?.with?.script;
  if (typeof script !== "string") throw new Error(`no script in ${name}/${job}`);
  const live = {
    number: 1,
    title: fixture.title ?? title,
    body: fixture.body ?? "",
    labels: labels(fixture.labels ?? []),
    draft: fixture.draft ?? false,
    state: fixture.state ?? "open",
    pull_request: fixture.pull_request,
  };
  const calls: Call[] = [];
  const record =
    (method: string) =>
    async ({
      owner,
      repo: project,
      issue_number,
      ...params
    }: typeof repo & { issue_number?: number }) => {
      expect({ owner, repo: project }).toEqual(repo);
      if (method !== "updateComment") expect(issue_number).toBe(1);
      calls.push({ method, ...params });
    };
  let reads = 0;
  const github = {
    rest: {
      issues: {
        get: async (params: typeof repo & { issue_number: number }) => {
          expect(params).toMatchObject(repo);
          if (!name.startsWith("pr-")) {
            expect(params.issue_number).toBe(1);
            reads++;
            return { data: live };
          }
          const issue = fixture.linked?.[params.issue_number];
          if (!issue) throw Object.assign(new Error("not found"), { status: 404 });
          return {
            data: {
              repository_url: "https://api.github.com/repos/slkiser/opencode-quota",
              ...issue,
              labels: labels(issue.labels),
            },
          };
        },
        listComments: "comments",
        listEvents: "events",
        listForRepo: "issues",
        addLabels: record("addLabels"),
        removeLabel: record("removeLabel"),
        createComment: record("createComment"),
        updateComment: record("updateComment"),
        update: record("update"),
      },
      pulls: {
        get: async (params: unknown) => {
          expect(params).toMatchObject({ ...repo, pull_number: 1 });
          reads++;
          return { data: live };
        },
        listFiles: "files",
      },
    },
    paginate: async (method: string, params: unknown) => {
      if (method === "events") return fixture.events ?? [];
      if (method === "comments") return fixture.comments ?? [];
      if (method === "files")
        return (fixture.files ?? ["src/plugin.ts"]).map((file) =>
          typeof file === "string" ? { filename: file } : file,
        );
      if (method === "issues") {
        expect(params).toMatchObject({ ...repo, state: "open", labels: info });
        return [{ number: 1, labels: labels([info]) }];
      }
      throw new Error(method);
    },
  };
  const queued = { number: 1, title: "old", body: "old", labels: [] };
  const context = {
    repo,
    payload: { action: fixture.action ?? "edited", issue: queued, pull_request: queued },
  };
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  await new AsyncFunction("github", "context", script)(github, context);
  if (name !== "close-inactive-issues" || calls.length) expect(reads).toBe(1);
  return calls;
}
const checkIssue = (fixture: Fixture) => run("thin-issue-check", "check", fixture);
const checkPr = (fixture: Fixture) => run("pr-intake-check", "check", fixture);
const labelPr = (fixture: Fixture) => run("pr-labels", "label", fixture);
const add = (label: string) => ({ method: "addLabels", labels: [label] });
const remove = (name: string) => ({ method: "removeLabel", name });
const ask = { method: "createComment", body: expect.any(String) };

function formBody(answers: Array<[label: string, answer: string]>): string {
  return answers.map(([label, answer]) => `### ${label}\n\n${answer}`).join("\n\n");
}

const common: [string, string][] = [
  ["In one sentence, what do you see?", "Quota retries stop at the limit."],
  ["Which OpenCode do you use?", "OpenCode 2"],
  ["Your OpenCode version", "2.2.5"],
  ["Your plugin version", "6.1.1"],
];
const forms: Record<string, [string, string][]> = {
  bug: [
    ...common,
    ["What went wrong?", "Retrying never resumes."],
    ["How can we make it happen?", "Exhaust quota and wait."],
  ],
  feature: [
    ...common,
    ["What's the problem?", "I have to retry."],
    ["What would you like to happen?", "Wait for reset."],
  ],
  provider: [
    ["In one sentence, what should the plugin show for this provider?", "Show my weekly usage."],
    ["Provider name and website", "Acme https://acme.test"],
    ["Which plan do you pay for, and what's the limit?", "Starter with 50 credits."],
    ["Where does the provider show your usage?", "On the dashboard."],
    ["Can you try a test version before we release it?", "Yes, I have an account and can test"],
    ["Do you work for this provider?", "No"],
  ],
};
const bugBody = formBody(forms.bug!);
const proof = "OpenCode version tested: 2.2.5\npnpm verify: passed";
const linked = { 12: { labels: ["feature"] } };
const complete = { body: `Fixes #12\n${proof}`, linked };

describe("GitHub workflows", () => {
  it("limits scheduled cleanup to needs info with upstream and draft exemptions", async () => {
    const cleanup = await workflow("close-inactive-issues");
    expect(cleanup.on).toHaveProperty("schedule");
    expect(cleanup.on).toHaveProperty("workflow_dispatch");
    expect(cleanup.jobs.stale?.permissions).toEqual({ issues: "write", "pull-requests": "write" });
    const steps = cleanup.jobs.stale?.steps;
    expect(steps?.map((step) => step.uses)).toEqual([
      "actions/github-script@3a2844b7e9c422d3c10d287c895573f7108da1b3",
      "actions/stale@4391f3da665fdf50b6810c1a66712fb9ba21aa93",
    ]);
    expect(steps?.[1]?.with).toMatchObject({
      "only-issue-labels": info,
      "only-pr-labels": info,
      "exempt-issue-labels": "blocked: upstream",
      "exempt-pr-labels": "blocked: upstream",
      "days-before-issue-stale": 14,
      "days-before-issue-close": 7,
      "days-before-pr-stale": 14,
      "days-before-pr-close": 7,
      "exempt-draft-pr": true,
      "delete-branch": false,
      "remove-pr-stale-when-updated": true,
      "remove-issue-stale-when-updated": true,
      "stale-pr-label": "stale",
      "stale-issue-label": "stale",
      "stale-pr-message": expect.stringMatching(/14 days.*7 days/u),
      "close-pr-message": expect.stringContaining("PR"),
    });
  });

  it("closes only live, open, uncategorized issues after a bot warning and 24 hours of bot labeling", async () => {
    const cleanup = (fixture: Fixture) => run("close-inactive-issues", "stale", fixture);
    const candidate = { labels: [info], comments: [comment(noForm)], events: [added()] };
    expect(await cleanup(candidate)).toEqual(
      expect.arrayContaining([
        { method: "createComment", body: expect.stringContaining(choose) },
        { method: "update", state: "closed", state_reason: "not_planned" },
      ]),
    );
    for (const change of [
      { state: "closed" },
      { pull_request: {} },
      { labels: [] },
      ...["blocked: upstream", "bug", "feature", "provider"].map((label) => ({
        labels: [info, label],
      })),
      { events: [] },
      { events: [added(), added(info, bot, 23.99)] },
      { events: [added(), added(info, "maintainer")] },
      { events: [added(), removed(bot)] },
      { comments: [comment(noForm, "someone")] },
      { comments: [comment(thin)] },
    ])
      expect(await cleanup({ ...candidate, ...change })).toEqual([]);
  });

  it("checks external issues on open, edit and reopen with only issues write permission", async () => {
    const rules = await workflow("thin-issue-check");
    expect(rules.on).toEqual({ issues: { types: ["opened", "edited", "reopened"] } });
    expect(rules.jobs.check?.permissions).toEqual({ issues: "write" });
    for (const role of ["OWNER", "MEMBER", "COLLABORATOR"])
      expect(rules.jobs.check?.if).toContain(role);
  });

  it("adds v4 only for OpenCode 1 and removes only bot-owned v4 on correction", async () => {
    const version = (fixture: Fixture) => run("thin-issue-check", "version-labels", fixture);
    expect((await workflow("thin-issue-check")).jobs["version-labels"]?.permissions).toEqual({
      issues: "write",
    });
    for (const form of [forms.bug!, forms.feature!]) {
      const body = formBody(form).replace("OpenCode 2", "OpenCode 1");
      expect(await version({ body })).toEqual([add("v4")]);
      expect(await version({ body: body.replaceAll("\n", "\r\n") })).toEqual([add("v4")]);
      expect(await version({ body, labels: ["v4"] })).toEqual([]);
    }
    for (const body of ["", "### What went wrong?\n\nOpenCode 1", bugBody]) {
      expect(await version({ body })).toEqual([]);
      expect(await version({ body, labels: ["v4", "v6"] })).toEqual([]);
    }
    const corrected = { body: bugBody, labels: ["v4", "v6"], events: [added("v4")] };
    expect(await version(corrected)).toEqual([remove("v4")]);
    expect(await version({ ...corrected, body: "" })).toEqual([]);
    expect(
      await version({ ...corrected, events: [added("v4"), added("v4", "maintainer")] }),
    ).toEqual([]);
  });

  for (const [category, answers] of Object.entries(forms)) {
    it(`recognizes complete ${category} forms and checks each required answer against the template`, async () => {
      const file = category === "bug" ? "bug_report" : category + "_request";
      const form = parse(await readFile(`.github/ISSUE_TEMPLATE/${file}.yml`, "utf8")) as {
        body: {
          validations?: { required: boolean };
          attributes: { label: string; options?: string[]; placeholder?: string };
        }[];
      };
      const fields = form.body
        .filter((field) => field.validations?.required)
        .map((field) => field.attributes);
      expect(fields.map((field) => field.label)).toEqual(answers.map(([label]) => label));
      const body = formBody(answers);
      expect(await checkIssue({ body: body.replaceAll("\n", "\r\n") })).toEqual([add(category)]);
      expect(await checkIssue({ body, labels: [category] })).toEqual([]);
      for (const field of fields) {
        const replace = (value: string) =>
          formBody(
            answers.map(([label, answer]) => [label, label === field.label ? value : answer]),
          );
        for (const option of field.options ?? [])
          expect(await checkIssue({ body: replace(option) })).toEqual([add(category)]);
        const invalid = [
          "",
          "_No response_",
          "<!-- fill in -->",
          "```shell\n   \n```",
          "...",
          "TODO",
          "tbd",
          "N/A",
        ];
        if (field.options) invalid.push("Other");
        if (field.placeholder) invalid.push(field.placeholder);
        for (const value of invalid) {
          const incomplete = replace(value);
          expect(await checkIssue({ body: incomplete })).toEqual([
            add(info),
            { method: "createComment", body: expect.stringContaining(noForm) },
          ]);
          const calls = await checkIssue({ body: incomplete, labels: [category] });
          expect(calls).toEqual([add(info), ask]);
          expect(calls[1]?.body).toContain(field.label);
          expect(calls[1]?.body).toContain(thin);
          expect(calls[1]?.body).toMatch(/14 days.*21 days/u);
        }
      }
    });
  }

  it("uses the full title and typed body floors without counting dropdowns or checkbox lines", async () => {
    const short = bugBody
      .replace("Quota retries stop at the limit.", "Retries stop.")
      .replace("Retrying never resumes.", "Retry")
      .replace("Exhaust quota and wait.", "Wait");
    const labels = ["bug"];
    expect((await checkIssue({ body: bugBody, title: "[bug]: short", labels }))[1]?.body).toContain(
      "title",
    );
    expect(
      (await checkIssue({ body: short + "\n- [x] A long checkbox line", labels }))[1]?.body,
    ).toContain("40");
    expect(await checkIssue({ body: short + "\nOpenCode 1", labels })).toEqual([]);
  });

  it("checks title and typed length when inferring a category", async () => {
    const short = formBody(
      forms.bug!.map(([key, value]) => [key, value === "OpenCode 2" ? value : "x"]),
    );
    for (const fixture of [{ body: bugBody, title: "x" }, { body: short }]) {
      const calls = await checkIssue(fixture);
      expect(calls).toEqual([add("bug"), add(info), ask]);
      expect(calls[2]?.body).toContain(thin);
      expect(calls[2]?.body).toContain(fixture.title ? "title" : "40");
    }
  });

  it("ignores required headings inside fenced logs", async () => {
    for (const fence of ["```", "~~~"]) {
      const body = bugBody
        .replace("### What went wrong?", "### Logs\n" + fence + "text\n### What went wrong?")
        .replace("### How can", fence + "\n### How can");
      const calls = await checkIssue({ body, labels: ["bug"] });
      expect(calls[1]?.body).toContain("What went wrong?");
    }
  });

  it("clears bot labels even when the warning is missing", async () => {
    const fixture = {
      body: bugBody,
      labels: ["bug", info, "stale"],
      events: [added(), added("stale")],
    };
    expect(await checkIssue(fixture)).toEqual([remove(info), remove("stale")]);
    expect(await checkIssue({ ...fixture, events: [] })).toEqual([]);
  });

  it("asks once for a complete form on open, edit or reopen, including ambiguous or inexact headings", async () => {
    for (const action of ["opened", "edited", "reopened"]) {
      for (const body of [
        title,
        bugBody.replace("### What went wrong?", "### What went wrong"),
        bugBody + "\n" + formBody(forms.provider!),
      ]) {
        const calls = await checkIssue({ body, action });
        expect(calls).toEqual([add(info), ask]);
        const message = calls[1]!.body!;
        for (const part of [noForm, choose, "1 day", "edit"]) expect(message).toContain(part);
        expect(await checkIssue({ body, labels: [info], comments: [comment(message)] })).toEqual(
          [],
        );
        expect(await checkIssue({ body, labels: [info], comments: [comment(noForm)] })).toEqual([
          { method: "updateComment", comment_id: 42, body: message },
        ]);
      }
    }
  });

  it("updates the bot's missing fields and respects human label and comment ownership", async () => {
    for (const category of [[], ["bug"]]) {
      const marker = category.length ? thin : noForm;
      const fixture = { labels: category, comments: [comment(marker)] };
      expect(await checkIssue({ ...fixture, events: [added(), removed("maintainer")] })).toEqual([
        { method: "updateComment", comment_id: 42, body: expect.stringContaining(marker) },
      ]);
      expect(
        await checkIssue({
          ...fixture,
          events: [removed(bot)],
          comments: [comment(marker, "someone")],
        }),
      ).toEqual([add(info), ask]);
      const fixed = {
        ...fixture,
        body: bugBody,
        labels: [...category, info, "stale"],
        events: [added(), added("stale")],
      };
      const inferred = category.length ? [] : [add("bug")];
      expect(await checkIssue(fixed)).toEqual([...inferred, remove(info), remove("stale")]);
      expect(await checkIssue({ ...fixed, comments: [comment(marker, "someone")] })).toEqual([
        ...inferred,
        remove(info),
        remove("stale"),
      ]);
      expect(
        await checkIssue({ ...fixed, events: [...fixed.events, added(info, "maintainer")] }),
      ).toEqual([...inferred, remove("stale")]);
      expect(
        await checkIssue({ ...fixed, events: [added(), added("stale", "maintainer")] }),
      ).toEqual([...inferred, remove(info)]);
    }
  });

  it("asks what the reporter sees first, then which OpenCode", async () => {
    type Field = {
      type: string;
      id?: string;
      attributes: { label?: string; options?: unknown[] };
      validations?: { required?: boolean };
    };
    const readForm = async (file: string) =>
      parse(await readFile(`.github/ISSUE_TEMPLATE/${file}`, "utf8")) as { body: Field[] };
    const bug = await readForm("bug_report.yml");
    const feature = await readForm("feature_request.yml");
    const provider = await readForm("provider_request.yml");

    for (const form of [bug, feature, provider]) {
      expect(form.body[0]?.type).toBe("markdown");
      expect(form.body[0]?.attributes).toMatchObject({
        value: expect.stringContaining("Title: the problem you see, not the fix."),
      });
    }
    for (const form of [bug, feature]) {
      expect(form.body[1]).toMatchObject({
        type: "input",
        id: "what_you_see",
        attributes: { label: "In one sentence, what do you see?" },
        validations: { required: true },
      });
    }
    expect(provider.body[1]).toMatchObject({
      type: "input",
      id: "what_should_show",
      attributes: { label: "In one sentence, what should the plugin show for this provider?" },
      validations: { required: true },
    });

    expect(bug.body[2]).toMatchObject({
      type: "dropdown",
      id: "opencode_line",
      attributes: {
        label: "Which OpenCode do you use?",
        options: ["OpenCode 2", "OpenCode 1"],
      },
      validations: { required: true },
    });
    expect(feature.body[2]).toEqual(bug.body[2]);
  });

  it("keeps issue forms without title prefills and with their labels", async () => {
    const expectedLabels: Record<string, string[]> = {
      "bug_report.yml": ["bug"],
      "feature_request.yml": ["feature"],
      "provider_request.yml": ["provider"],
    };
    for (const [file, labels] of Object.entries(expectedLabels)) {
      const form = parse(await readFile(`.github/ISSUE_TEMPLATE/${file}`, "utf8")) as {
        title?: string;
        labels?: string[];
      };
      expect(form.title, file).toBeUndefined();
      expect(form.labels, file).toEqual(labels);
    }
  });

  it("skips bot authors in the thin issue check", async () => {
    const workflow = parse(
      await readFile(".github/workflows/thin-issue-check.yml", "utf8"),
    ) as Workflow & { jobs: Record<string, { if?: string }> };
    expect(workflow.jobs.check?.if).toContain("github.event.issue.user.type != 'Bot'");
    expect(workflow.jobs.check?.if).toContain("OWNER");
  });

  it("creates upstream update issues with the upstream update label", async () => {
    // Runs the script with a fake fetch: npm reports a far newer version for every plugin,
    // GitHub has no issues yet, and every request it sends is printed.
    const { UPSTREAM_PLUGIN_SPECS } =
      await import("../.github/scripts/lib/upstream-plugin-specs.mjs");
    const specs = UPSTREAM_PLUGIN_SPECS.map((spec: Record<string, unknown>) => ({
      packageName: spec.packageName,
      distTag: spec.distTag,
      repo: spec.repo,
    }));
    const preload = `
      const specs = ${JSON.stringify(specs)};
      globalThis.fetch = async (url, init = {}) => {
        const json = (data) => new Response(JSON.stringify(data), { status: 200 });
        const href = String(url);
        if (href.startsWith("https://registry.npmjs.org/")) {
          const spec = specs.find((s) => href === "https://registry.npmjs.org/" + encodeURIComponent(s.packageName));
          const version = "999.0.0";
          return json({
            "dist-tags": { [spec.distTag]: version },
            versions: { [version]: { dist: { tarball: "https://example.test/x.tgz" }, repository: "github:" + spec.repo } },
            time: { [version]: "2026-01-01T00:00:00.000Z" },
          });
        }
        if ((init.method ?? "GET") === "GET") return json([]);
        console.log("REQUEST " + JSON.stringify({ method: init.method, url: href, body: JSON.parse(init.body) }));
        return json({});
      };
    `;
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        `data:text/javascript,${encodeURIComponent(preload)}`,
        ".github/scripts/check-upstream-plugin-updates.mjs",
        "--write-issues",
      ],
      {
        encoding: "utf8",
        env: { ...process.env, GITHUB_REPOSITORY: "slkiser/opencode-quota", GITHUB_TOKEN: "test" },
      },
    );
    expect(result.status, result.stderr).toBe(0);
    const created = result.stdout
      .split("\n")
      .filter((line) => line.startsWith("REQUEST "))
      .map((line) => JSON.parse(line.slice("REQUEST ".length)))
      .filter((request) => request.method === "POST" && request.url.endsWith("/issues"));
    expect(created).toHaveLength(specs.length);
    for (const request of created) {
      expect(request.body.labels).toEqual(["upstream update"]);
    }
  });

  it("keeps both pull_request_target jobs metadata-only and limits intake to external authors", async () => {
    const check = await workflow("pr-intake-check");
    const label = await workflow("pr-labels");
    expect(check.on).toEqual({
      pull_request_target: {
        types: [
          "opened",
          "edited",
          "synchronize",
          "reopened",
          "ready_for_review",
          "converted_to_draft",
        ],
      },
    });
    expect(label.on).toEqual({
      pull_request_target: { types: ["opened", "reopened", "edited", "ready_for_review"] },
    });
    expect(check.jobs.check?.permissions).toEqual({ "pull-requests": "write", issues: "write" });
    expect(label.jobs.label?.permissions).toEqual({ "pull-requests": "write", issues: "read" });
    for (const exemption of [
      "github.event.pull_request.user.type != 'Bot'",
      "OWNER",
      "MEMBER",
      "COLLABORATOR",
    ])
      expect(check.jobs.check?.if).toContain(exemption);
    for (const rules of [check, label]) {
      const steps = Object.values(rules.jobs).flatMap((job) => job.steps ?? []);
      expect(steps.map((step) => step.uses)).toEqual([
        "actions/github-script@3a2844b7e9c422d3c10d287c895573f7108da1b3",
      ]);
      expect(steps.every((step) => step.run === undefined)).toBe(true);
      expect(steps[0]?.with?.script).not.toMatch(/\$\{\{|\brequire\(|\beval\(|\bexec\(/u);
    }
  });

  it("accepts only eligible local issues, skipping missing links and other repositories", async () => {
    for (const ref of [
      "Fixes #12",
      "Refs #12",
      "https://github.com/slkiser/opencode-quota/issues/12",
      "Fixes #99 and Refs #12",
    ]) {
      const fixture = { body: ref + "\n" + proof, linked };
      expect(await checkPr(fixture)).toEqual([]);
      expect(await labelPr(fixture)).toEqual([add("feature")]);
    }
    for (const ref of [
      "Fixes #<number>",
      "Refs #99",
      "Fixes owner/repo#12",
      "https://github.com/other/repo/issues/12",
      "https://example.com/page#12",
      "&#12;",
      "<!-- Fixes #12 -->",
      "https://github.com/slkiser/opencode-quota/pull/12",
    ]) {
      const fixture = { body: ref + "\n" + proof, linked };
      expect(await checkPr(fixture)).toEqual([add(info), ask]);
      expect(await labelPr(fixture)).toEqual([]);
    }
    for (const invalid of [
      { pull_request: {} },
      { repository_url: "https://api.github.com/repos/other/repo" },
      { labels: [info, "bug"] },
    ]) {
      const fixture = { ...complete, linked: { 12: { labels: ["feature"], ...invalid } } };
      expect(await checkPr(fixture)).toEqual([add(info), ask]);
      expect(await labelPr(fixture)).toEqual([]);
    }
  });

  it("ignores foreign Markdown captions and uses local destinations in both PR jobs", async () => {
    const foreign = {
      linked,
      body: "[Fixes #12](https://github.com/other/repo/issues/12)\n" + proof,
    };
    expect(await checkPr(foreign)).toEqual([add(info), ask]);
    expect(await labelPr(foreign)).toEqual([]);
    const local = {
      linked,
      body: "[issue](https://github.com/slkiser/opencode-quota/issues/12)\n" + proof,
    };
    expect(await checkPr(local)).toEqual([]);
    expect(await labelPr(local)).toEqual([add("feature")]);
  });

  it("rejects stale links and accepts closed upstream blockers in both PR jobs", async () => {
    const stale = { ...complete, linked: { 12: { labels: ["feature", "stale"] } } };
    expect(await checkPr(stale)).toEqual([add(info), ask]);
    expect(await labelPr(stale)).toEqual([]);
    const closed = {
      ...complete,
      linked: { 12: { state: "closed", labels: ["feature", "blocked: upstream"] } },
    };
    expect(await checkPr(closed)).toEqual([]);
    expect(await labelPr(closed)).toEqual([add("feature")]);
  });

  it("exempts only explained documentation changes and checks both sides of renames", async () => {
    const docs = {
      body: "Corrects the installation example.\n" + proof,
      files: ["README.md", "CHANGELOG.md", "docs/readme/help.md", ".github/CONTRIBUTING.md"],
    };
    expect(await checkPr(docs)).toEqual([]);
    expect(await checkPr({ ...docs, body: proof })).toEqual([add(info), ask]);
    for (const file of [
      "package.json",
      ".github/workflows/ci.yml",
      "docs/build.ts",
      "docs/config.json",
      "src/providers/mimo.ts",
      { filename: "README.md", previous_filename: "src/plugin.ts" },
    ]) {
      expect(await checkPr({ ...docs, files: ["README.md", file] })).toEqual([add(info), ask]);
    }
  });

  it("requires an explicit result and a released version even when an issue is linked", async () => {
    for (const result of ["passed", "failed — build error", "not run (no dependencies)"]) {
      expect(await checkPr({ ...complete, body: complete.body.replace("passed", result) })).toEqual(
        [],
      );
    }
    for (const value of ["", "latest", "x.y.z", "2.2.5-beta.1", "_No response_"]) {
      const calls = await checkPr({ ...complete, body: complete.body.replace("2.2.5", value) });
      expect(calls[1]?.body).toContain("OpenCode version tested");
      expect(calls[1]?.body).not.toContain("pnpm verify");
    }
    for (const value of [
      "",
      "passes",
      "passed / failed / not run",
      "passed, failed or not run",
      "[ ] passed",
    ]) {
      const calls = await checkPr({ ...complete, body: complete.body.replace("passed", value) });
      expect(calls[1]?.body).toContain("pnpm verify");
      expect(calls[1]?.body).not.toContain("OpenCode version tested");
    }
    const template = await readFile(".github/pull_request_template.md", "utf8");
    const calls = await checkPr({ body: template, files: ["README.md"] });
    expect(calls).toEqual([add(info), ask]);
    for (const part of ["explain", "OpenCode version tested", "pnpm verify"])
      expect(calls[1]?.body).toContain(part);
    const filled = template
      .replace("## Linked issue", "## Linked issue\n\nRefs #12")
      .replace("OpenCode version tested:", "OpenCode version tested: 2.2.5")
      .replace("pnpm verify:", "pnpm verify: not run — build unavailable");
    const files = ["src/rune/init.ts"];
    expect(await checkPr({ body: filled, files, linked })).toEqual([ask]);
    const evidence = filled.replace(
      "## Verification",
      "Not applicable — no visible change.\n\n## Verification",
    );
    expect(await checkPr({ body: evidence, files, linked })).toEqual([]);
  });

  it("reminds contributors about visible changes, including renamed UI files", async () => {
    for (const path of [
      "src/tui/sidebar.tsx",
      "src/gui/surfaces-model.ts",
      "src/rune/init.ts",
      "src/view/format.ts",
      "src/settings/display.ts",
      "src/settings/schema.ts",
      "src/settings/shared.ts",
    ]) {
      for (const file of [path, { filename: "README.md", previous_filename: path }]) {
        const calls = await checkPr({ files: [file] });
        expect(calls).toEqual([add(info), ask]);
        expect(calls[1]?.body).toContain("screenshots");
        expect(calls[1]?.body).toContain("surface output");
        expect(
          await checkPr({
            ...complete,
            files: [file],
            body:
              complete.body +
              "\n## Before and after screenshots or surface output\nBefore: blank. After: usage.",
          }),
        ).toEqual([]);
      }
    }
  });

  it("skips drafts and cleans up only bot labels for draft conversion and successful edits", async () => {
    const flagged = {
      labels: [info, "stale"],
      events: [added(), added("stale")],
      comments: [comment(intake)],
    };
    expect(await checkPr({ draft: true })).toEqual([]);
    for (const fixture of [{ draft: true }, complete]) {
      expect(await checkPr({ ...flagged, ...fixture })).toEqual([remove(info), remove("stale")]);
      expect(
        await checkPr({
          ...flagged,
          ...fixture,
          events: [added(info, "maintainer"), added("stale", "maintainer")],
        }),
      ).toEqual([]);
    }
  });

  it("edits one intake comment, ignores spoofed markers and preserves manual removals", async () => {
    const calls = await checkPr({});
    expect(calls).toEqual([add(info), ask]);
    const body = calls[1]!.body!;
    for (const part of [intake, "Fixes", "OpenCode version tested", "pnpm verify"])
      expect(body).toContain(part);
    const comments = [comment(body)];
    expect(await checkPr({ labels: [info], comments, events: [added()] })).toEqual([]);
    expect(await checkPr({ comments, events: [added(), removed(bot)] })).toEqual([add(info)]);
    expect(await checkPr({ comments, events: [added(), removed("maintainer")] })).toEqual([]);
    expect(await checkPr({ comments: [comment(body, "someone")] })).toEqual(calls);
    expect(await checkPr({ labels: [info], comments, body: proof })).toEqual([
      { method: "updateComment", comment_id: 42, body: expect.stringContaining("Fixes") },
    ]);
  });

  it("prefers an unambiguous issue category, otherwise uses the conventional title and preserves human choices", async () => {
    for (const category of ["provider", "bug", "feature"]) {
      expect(
        await labelPr({
          ...complete,
          title: "fix: dashboard",
          linked: { 12: { labels: [category, "other"] } },
        }),
      ).toEqual([add(category)]);
    }
    expect(await labelPr({ title: "feat(ui)!: more usage" })).toEqual([add("feature")]);
    expect(
      await labelPr({
        title: "fix: crash",
        body: "Refs #12 and Fixes #13",
        linked: { ...linked, 13: { labels: ["provider"] } },
      }),
    ).toEqual([add("bug")]);
    expect(await labelPr({ title: "docs: clarify" })).toEqual([]);
    for (const [from, to, prefix] of [
      ["bug", "feature", "feat"],
      ["feature", "bug", "fix"],
    ] as const) {
      const changed = { title: prefix + ": new", labels: [from] };
      expect(await labelPr({ ...changed, events: [added(from)] })).toEqual([remove(from), add(to)]);
      expect(await labelPr({ ...changed, events: [added(from, "maintainer")] })).toEqual([]);
      expect(await labelPr({ ...changed, labels: [to] })).toEqual([]);
    }
    expect(await labelPr({ ...complete, labels: ["bug"], events: [added("bug")] })).toEqual([
      remove("bug"),
      add("feature"),
    ]);
  });

  it("runs CI when a draft is marked ready and skips all jobs on drafts", async () => {
    const ci = await workflow("ci");
    expect(ci.on.pull_request?.types).toEqual([
      "opened",
      "synchronize",
      "reopened",
      "ready_for_review",
    ]);
    for (const job of Object.values(ci.jobs))
      expect(job.if).toBe(
        "github.event_name != 'pull_request' || !github.event.pull_request.draft",
      );
  });

  it("keeps upstream issue reconciliation on Node 22 with minimal permissions", async () => {
    const source = await readFile(".github/workflows/upstream-plugin-update-check.yml", "utf8");
    const workflow = parse(source) as Workflow;
    const checkJob = workflow.jobs.check;
    const setupNode = checkJob?.steps?.find((step) => step.name === "Setup Node.js");
    const reconcile = checkJob?.steps?.find(
      (step) => step.name === "Reconcile upstream plugin issues",
    );

    expect(workflow.concurrency?.["cancel-in-progress"]).toBe(false);
    expect(checkJob?.permissions).toEqual({
      contents: "read",
      issues: "write",
    });
    expect(checkJob?.steps?.find((step) => step.name === "Checkout repo")?.uses).toBe(
      "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1",
    );
    expect(setupNode?.uses).toBe("actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce");
    expect(setupNode?.with?.["node-version"]).toBe(22);
    expect(reconcile?.run).toBe(
      "node .github/scripts/check-upstream-plugin-updates.mjs --write-issues",
    );

    const workflowFiles = (await readdir(".github/workflows")).filter((file) =>
      /\.ya?ml$/u.test(file),
    );
    const writeIssueWorkflows: string[] = [];
    for (const file of workflowFiles) {
      const workflowSource = await readFile(`.github/workflows/${file}`, "utf8");
      if (workflowSource.includes("--write-issues")) {
        writeIssueWorkflows.push(file);
      }
    }
    expect(writeIssueWorkflows).toEqual(["upstream-plugin-update-check.yml"]);
  });

  it("cancels a stale pull request CI run but never a push to main", async () => {
    const workflow = parse(await readFile(".github/workflows/ci.yml", "utf8")) as Workflow;
    // A pull request run shares its number's group; every push to main gets a group of its own
    // (its commit), so no push to main cancels or replaces another.
    const group =
      "ci-${{ github.workflow }}-${{ github.event.pull_request.number || github.run_id }}";
    expect(workflow.concurrency).toEqual({
      group,
      "cancel-in-progress": "${{ github.event_name == 'pull_request' }}",
    });
  });
});
