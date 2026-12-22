import { type RouteBody, routes } from "@fdash-app/contracts";
import type { CallOptions, UploadFile } from "@fdash-app/web-core";
import type { RouteCaller } from "./route-caller.ts";

/**
 * The plugin routes of `CoreClient` over HTTP: the plugin list and its administration, commands,
 * forms, settings and column values. `HttpCoreClient` extends it.
 */
export class HttpPluginCalls {
  protected readonly caller: RouteCaller;

  constructor(caller: RouteCaller) {
    this.caller = caller;
  }

  listPlugins() {
    return this.caller.call(routes.listPlugins);
  }

  invokePluginCommand(
    pluginId: string,
    commandId: string,
    request: RouteBody<typeof routes.invokePluginCommand>,
    options: CallOptions = {},
  ) {
    return this.caller.call(routes.invokePluginCommand, {
      params: { id: pluginId, commandId },
      body: request,
      signal: options.signal,
    });
  }

  submitPluginForm(pluginId: string, formId: string, answer: RouteBody<typeof routes.submitPluginForm>) {
    return this.caller.call(routes.submitPluginForm, { params: { id: pluginId, formId }, body: answer });
  }

  computePluginColumn(
    pluginId: string,
    columnId: string,
    request: RouteBody<typeof routes.computePluginColumn>,
  ) {
    return this.caller.call(routes.computePluginColumn, {
      params: { id: pluginId, columnId },
      body: request,
    });
  }

  fileHints(request: RouteBody<typeof routes.fileHints>) {
    return this.caller.call(routes.fileHints, { body: request });
  }

  cancelPluginForm(pluginId: string, formId: string) {
    return this.caller.call(routes.cancelPluginForm, { params: { id: pluginId, formId } });
  }

  enablePlugin(id: string) {
    return this.caller.call(routes.enablePlugin, { params: { id } });
  }

  disablePlugin(id: string) {
    return this.caller.call(routes.disablePlugin, { params: { id } });
  }

  async installPlugin(file: UploadFile, options: CallOptions = {}) {
    if (!(file instanceof Blob)) {
      return { ok: false as const, error: { kind: "protocol" as const, message: "Not a browser file" } };
    }
    return this.caller.call(routes.installPlugin, {
      query: { name: file.name },
      raw: file,
      signal: options.signal,
    });
  }

  confirmPluginInstall(token: string) {
    return this.caller.call(routes.confirmPluginInstall, { params: { token } });
  }

  removePlugin(id: string, deleteData: boolean) {
    return this.caller.call(routes.removePlugin, {
      params: { id },
      query: { deleteData: deleteData ? "true" : "false" },
    });
  }

  cancelPluginChange(id: string) {
    return this.caller.call(routes.cancelPluginChange, { params: { id } });
  }

  getPluginSettings(id: string) {
    return this.caller.call(routes.getPluginSettings, { params: { id } });
  }

  updatePluginSettings(
    id: string,
    patch: RouteBody<typeof routes.updatePluginSettings>,
    baseRevision: number,
  ) {
    return this.caller.call(routes.updatePluginSettings, {
      params: { id },
      body: patch,
      revision: baseRevision,
    });
  }
}
