import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { runBench } from "./bench.ts";
import { runMatrix } from "./matrix.ts";
import { parseCommand, USAGE } from "./options.ts";
import { renderComparison } from "./report.ts";
import { BenchResultSchema } from "./result-schema.ts";

/**
 * `pnpm bench:core` (docs/benchmarks.md): the black-box core benchmark. Drives a core only through
 * its HTTP and WebSocket API and the contracts, so the same suite runs against any core that
 * implements them. Not part of `pnpm check`; its smoke mode runs in the process test suite.
 */
const repo = fileURLToPath(new URL("../../../", import.meta.url));

let command: ReturnType<typeof parseCommand>;
try {
  command = parseCommand(process.argv.slice(2), repo);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  console.error(USAGE);
  process.exit(2);
}

if (command.kind === "compare") {
  const [a, b] = await Promise.all(
    command.files.map(async (file) => BenchResultSchema.parse(JSON.parse(await readFile(file, "utf8")))),
  );
  if (a === undefined || b === undefined) process.exit(2);
  console.log(renderComparison(a, b));
} else if (command.kind === "matrix") {
  const { problems, markdownPath, jsonPath } = await runMatrix(command.options, repo);
  console.log(`\n${await readFile(markdownPath, "utf8")}`);
  console.log(`Result: ${jsonPath}\nTable: ${markdownPath}`);
  for (const problem of problems) console.error(`FAILED ${problem}`);
  process.exit(problems.length > 0 ? 1 : 0);
} else {
  const output = await runBench(command.options, repo);
  console.log(`\n${await readFile(output.markdownPath, "utf8")}`);
  console.log(`Result: ${output.jsonPath}\nSummary: ${output.markdownPath}`);
  const failed = output.result.scenarios.filter((scenario) => scenario.status === "failed");
  for (const scenario of failed) console.error(`FAILED ${scenario.id}: ${scenario.reason ?? ""}`);
  process.exit(failed.length > 0 ? 1 : 0);
}
