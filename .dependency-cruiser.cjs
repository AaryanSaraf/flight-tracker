/** Enforces docs/TDD.md, "Layers and modules". main.ts is exempt: wiring the layers is its job. */
const SRC = "(^|/)src";

/** @type {import("dependency-cruiser").IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "controller-only-calls-services",
      comment: "Controllers translate HTTP. They reach modules and data through business/service.",
      severity: "error",
      from: { path: `${SRC}/controller/` },
      to: { path: `${SRC}/(data|business/modules)/` },
    },
    {
      name: "business-ignores-http",
      severity: "error",
      from: { path: `${SRC}/business/` },
      to: { path: `${SRC}/controller/|node_modules/fastify/` },
    },
    {
      name: "data-is-the-bottom",
      severity: "error",
      from: { path: `${SRC}/data/` },
      to: { path: `${SRC}/(controller|business)/` },
    },
    {
      name: "modules-ignore-services",
      comment: "Services combine modules, never the other way round.",
      severity: "error",
      from: { path: `${SRC}/business/modules/` },
      to: { path: `${SRC}/business/service/` },
    },
    {
      name: "modules-use-the-front-door",
      comment: "Import another module's index.ts, not its internals.",
      severity: "error",
      from: { path: `${SRC}/business/modules/([^/]+)/` },
      to: {
        path: `${SRC}/business/modules/[^/]+/`,
        pathNot: [`${SRC}/business/modules/$2/`, "/index\\.ts$"],
      },
    },
    {
      name: "services-use-the-front-door",
      severity: "error",
      from: { path: `${SRC}/business/service/` },
      to: { path: `${SRC}/business/modules/[^/]+/`, pathNot: "/index\\.ts$" },
    },
    {
      name: "only-data-talks-to-postgres",
      severity: "error",
      from: { path: `${SRC}/`, pathNot: `${SRC}/data/` },
      to: { path: "node_modules/(@types/)?pg/" },
    },
    { name: "no-cycles", severity: "error", from: {}, to: { circular: true } },
    { name: "no-unresolvable", severity: "error", from: {}, to: { couldNotResolve: true } },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "node", "default", "types"],
    },
  },
};
