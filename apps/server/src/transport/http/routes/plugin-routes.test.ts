import { AllowAllAccessPolicy, SingleUserIdentityProvider, SystemClock } from "@fdash-app/adapters-node";
import {
  discovered,
  FakePluginHostPool,
  InMemoryPluginDiscovery,
  InMemoryPluginStateRepository,
  InMemoryRootRegistry,
  InMemoryUserDataStore,
  InMemoryUserSettingsRepository,
  RecordingLogger,
  testPluginManifest,
} from "@fdash-app/application/testing";
import {
  CSRF_HEADER,
  JobReportSchema,
  ListPluginsResponseSchema,
  PluginCommandResultSchema,
  PluginSchema,
} from "@fdash-app/contracts";
import { type Core, createCore } from "@fdash-app/core-api";
import { createPluginTaskJob, domainError, type JobId, OWNER_IDENTITY, ok, unwrap } from "@fdash-app/domain";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { jobTestDeps } from "../../../test-support/job-test-deps.ts";
import { createHttpServer } from "../create-http-server.ts";

const SHA256 = {
  method: "commands.invoke",
  commandId: "checksum.sha256",
  context: { selection: [], layout: "dual", pointer: "fine" },
} as const;

describe("plugin routes", () => {
  let app: FastifyInstance;
  let core: Core;
  let deps: ReturnType<typeof jobTestDeps>;
  let hosts: FakePluginHostPool;
  let state: InMemoryPluginStateRepository;

  beforeEach(async () => {
    deps = jobTestDeps(new SystemClock());
    hosts = new FakePluginHostPool();
    state = new InMemoryPluginStateRepository();
    core = createCore({
      roots: new InMemoryRootRegistry([]),
      identity: new SingleUserIdentityProvider(),
      access: new AllowAllAccessPolicy(),
      logger: new RecordingLogger(),
      clock: new SystemClock(),
      settings: new InMemoryUserSettingsRepository(),
      userData: new InMemoryUserDataStore([]),
      ...deps,
      plugins: {
        ...deps.plugins,
        state,
        hosts,
        discovery: new InMemoryPluginDiscovery([
          discovered(
            testPluginManifest("checksum", {
              name: "Checksum",
              description: "Hashes files",
              permissions: { fs: "read", network: [] },
              contributes: {
                ...testPluginManifest("checksum").contributes,
                commands: [
                  {
                    id: "checksum.sha256",
                    title: "SHA-256",
                    placements: ["contextMenu", "palette"],
                    keys: [],
                    iconSvg: "<svg/>",
                    variants: [
                      {
                        when: "targetCount > 1",
                        title: "SHA-256 of all",
                        icon: "all.svg",
                        iconSvg: "<svg/>",
                      },
                    ],
                    category: "hashes",
                  },
                ],
                categories: [{ id: "hashes", title: "Hashes", icon: "hashes.svg", iconSvg: "<svg/>" }],
              },
            }),
          ),
          discovered(testPluginManifest("future", { sdk: "^9.0.0" }), "installed"),
        ]),
      },
    });
    unwrap(await core.plugins.load());
    app = await createHttpServer(core, { publicUrl: null, version: "test", osPaths: [] });
    await app.ready();
  });
  afterEach(async () => app.close());

  const post = (url: string, headers: Record<string, string> = { [CSRF_HEADER]: "1" }) =>
    app.inject({ method: "POST", url: `/api/v1${url}`, headers });

  it("lists every plugin with status, reason and permissions", async () => {
    const response = await app.inject({ method: "GET", url: "/api/v1/plugins" });
    expect(response.statusCode).toBe(200);
    expect(ListPluginsResponseSchema.parse(response.json())).toEqual({
      restartRequired: false,
      plugins: [
        {
          id: "checksum",
          name: "Checksum",
          description: "Hashes files",
          version: "1.0.0",
          source: "builtin",
          status: "enabled",
          permissions: { fs: "read", network: [] },
          commands: [
            {
              id: "checksum.sha256",
              title: "SHA-256",
              placements: ["contextMenu", "palette"],
              keys: [],
              iconSvg: "<svg/>",
              variants: [{ when: "targetCount > 1", title: "SHA-256 of all", iconSvg: "<svg/>" }],
              category: "hashes",
            },
          ],
          categories: [{ id: "hashes", title: "Hashes", iconSvg: "<svg/>" }],
        },
        {
          id: "future",
          name: "future",
          version: "1.0.0",
          source: "installed",
          status: "failed",
          reason: "requires SDK ^9.0.0; this fdash implements 0.1.0",
          permissions: { fs: "none", network: [] },
          commands: [],
        },
      ],
    });
  });

  it("disables without a restart (stopping the host), enables again, and announces each change", async () => {
    unwrap(await core.pluginHosts.call("checksum", SHA256, OWNER_IDENTITY));
    expect(hosts.isRunning("checksum")).toBe(true);
    const disabled = await post("/plugins/checksum/disable");
    expect(disabled.statusCode, disabled.body).toBe(200);
    expect(PluginSchema.parse(disabled.json())).toMatchObject({
      status: "disabled",
      reason: "Disabled by the owner",
    });
    expect(hosts.isRunning("checksum")).toBe(false);
    expect(state.records).toEqual([{ id: "checksum", enabled: false, disabledBy: "owner", crashCount: 0 }]);
    const enabled = await post("/plugins/checksum/enable");
    expect(PluginSchema.parse(enabled.json()).status).toBe("enabled");
    const changes = deps.events.ofType("plugins.changed");
    expect(changes).toHaveLength(2);
    // How plugins.changed reaches clients: core-api `event-routing.test.ts`.
  });

  it("is idempotent: repeating a change or its idempotency key changes nothing more", async () => {
    const headers = { [CSRF_HEADER]: "1", "idempotency-key": "disable-checksum-1" };
    expect((await post("/plugins/checksum/disable", headers)).statusCode).toBe(200);
    expect((await post("/plugins/checksum/disable", headers)).json()).toMatchObject({ status: "disabled" });
    expect((await post("/plugins/checksum/disable")).statusCode).toBe(200);
    expect(deps.events.ofType("plugins.changed")).toHaveLength(1);
  });

  it("refuses to enable a failed plugin, unknown ids and requests without the CSRF header", async () => {
    const failed = await post("/plugins/future/enable");
    expect(failed.statusCode).toBe(409);
    expect(failed.json()).toMatchObject({ error: { code: "CONFLICT" } });
    expect((await post("/plugins/nope/disable")).statusCode).toBe(404);
    expect((await post("/plugins/Not.An.Id/disable")).statusCode).toBe(400);
    expect((await post("/plugins/checksum/disable", {})).statusCode).toBe(403);
    expect(unwrap(await core.plugins.get("checksum")).status).toBe("enabled");
  });

  const invoke = (body: unknown, command = "checksum.sha256", headers: Record<string, string> = {}) =>
    app.inject({
      method: "POST",
      url: `/api/v1/plugins/checksum/commands/${command}`,
      headers: { [CSRF_HEADER]: "1", ...headers },
      payload: body as object,
    });
  const selection = {
    selection: [{ rootId: "media", segments: ["a.txt"] }],
    layout: "dual",
    pointer: "fine",
  };

  it("runs a declared command: a task becomes a plugin task job with the plugin version", async () => {
    hosts.behaviour = (request) =>
      ok(
        request.call.method === "commands.invoke"
          ? { type: "startTask", taskId: "hash", input: { n: 1 }, label: "Hash 1 file" }
          : undefined,
      );
    const response = await invoke(selection);
    expect(response.statusCode, response.body).toBe(200);
    const result = PluginCommandResultSchema.parse(response.json());
    expect(result).toMatchObject({
      type: "task",
      job: {
        kind: "pluginTask",
        label: { kind: "plugin", pluginId: "checksum", commandId: "checksum.sha256", title: "Hash 1 file" },
        task: { pluginId: "checksum", taskName: "hash", pluginVersion: "1.0.0" },
      },
    });
    const call = hosts.calls.find((request) => request.call.method === "commands.invoke")?.call;
    expect(call).toMatchObject({
      commandId: "checksum.sha256",
      context: { layout: "dual", pointer: "fine" },
    });
  });

  it("answers a message, refuses undeclared commands and invalid selections", async () => {
    hosts.behaviour = () => ok({ type: "showMessage", level: "warning", text: "Nothing to do" });
    expect((await invoke(selection)).json()).toEqual({
      type: "message",
      level: "warning",
      text: "Nothing to do",
    });
    expect((await invoke(selection, "checksum.other")).statusCode).toBe(404);
    expect(
      (await invoke({ ...selection, selection: [{ rootId: "media", segments: [".."] }] })).statusCode,
    ).toBe(400);
    expect((await invoke(selection, "checksum.sha256", { [CSRF_HEADER]: "" })).statusCode).toBe(403);
  });

  it("shows a plugin's form and runs its command with the checked answer (brief 8.6)", async () => {
    const schema = {
      type: "object",
      properties: { name: { type: "string", minLength: 1 } },
      required: ["name"],
    };
    hosts.behaviour = (request) =>
      request.call.method === "commands.invoke" && request.call.context.formValues !== undefined
        ? ok({
            type: "showMessage",
            level: "info",
            text: `Named ${String(request.call.context.formValues.name)}`,
          })
        : ok({
            type: "openForm",
            form: {
              title: "Name",
              schema,
              initialValues: { name: "a" },
              submitCommand: "checksum.sha256",
              context: 7,
            },
          });
    const opened = PluginCommandResultSchema.parse((await invoke(selection)).json());
    if (opened.type !== "form") throw new Error(`Expected a form, got ${opened.type}`);
    expect(opened.form).toMatchObject({ title: "Name", values: { name: "a" } });
    const answer = (values: object) =>
      app.inject({
        method: "POST",
        url: `/api/v1/plugins/checksum/forms/${opened.form.id}`,
        headers: { [CSRF_HEADER]: "1" },
        payload: { values },
      });
    const refused = await answer({ name: "" });
    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
    expect((await answer({ name: "b" })).json()).toEqual({ type: "message", level: "info", text: "Named b" });
    expect(hosts.calls.at(-1)?.call).toMatchObject({
      context: { formValues: { name: "b" }, formContext: 7 },
    });
    expect((await answer({ name: "c" })).statusCode).toBe(404);
    const closed = await app.inject({
      method: "DELETE",
      url: `/api/v1/plugins/checksum/forms/${opened.form.id}`,
      headers: { [CSRF_HEADER]: "1" },
    });
    expect(closed.statusCode).toBe(204);
  });

  it("fetches a plugin task's report; a job without one is not found", async () => {
    const job = createPluginTaskJob({
      id: "job-report" as JobId,
      ownerId: OWNER_IDENTITY.id,
      task: { pluginId: "checksum", taskName: "hash", input: null, pluginVersion: "1.0.0" },
      label: { kind: "plugin", pluginId: "checksum", title: "Hash" },
      now: 1,
    });
    unwrap(await deps.jobs.save(job));
    const missing = await app.inject({ method: "GET", url: "/api/v1/jobs/job-report/report" });
    expect(missing.statusCode).toBe(404);
    unwrap(
      await deps.jobs.saveReport(job.id, {
        title: "SHA-256",
        columns: [{ id: "name", title: "Name", kind: "text" }],
        rows: [{ name: "a.txt" }],
      }),
    );
    const found = await app.inject({ method: "GET", url: "/api/v1/jobs/job-report/report" });
    expect(found.statusCode).toBe(200);
    expect(JobReportSchema.parse(found.json())).toEqual({
      title: "SHA-256",
      columns: [{ id: "name", title: "Name", kind: "text" }],
      rows: [{ name: "a.txt" }],
    });
  });

  it("answers a plugin call that failed as PLUGIN_ERROR without affecting the routes", async () => {
    hosts.behaviour = () => ({ ok: false, error: domainError("PLUGIN_ERROR", "boom") });
    expect((await core.pluginHosts.call("checksum", SHA256, OWNER_IDENTITY)).ok).toBe(false);
    expect((await app.inject({ method: "GET", url: "/api/v1/plugins" })).statusCode).toBe(200);
  });
});
