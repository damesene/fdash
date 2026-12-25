// A command that asks for a plan in a form and proposes it as it is: the operations no route of the core
// makes, and several of them in one job.

const FORM = {
  title: "Which plan?",
  schema: {
    type: "object",
    properties: { plan: { type: "string", title: "The plan as JSON" } },
    required: ["plan"],
  },
  submitCommand: "plans.propose",
};

// biome-ignore lint/style/noDefaultExport: the plugin host loads the default export.
export default {
  create: () => ({
    lifecycle: {
      hello: () => ({ apiVersion: "0.6.0", requires: [], uses: ["forms"] }),
      activate: () => undefined,
      deactivate: () => undefined,
    },
    commands: {
      invoke: (_call, { formValues }) =>
        formValues === undefined
          ? { tag: "openForm", val: FORM }
          : { tag: "submitPlan", val: JSON.parse(formValues.plan) },
    },
  }),
};
