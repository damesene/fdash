import { servedBuildProblem } from "./served-build.ts";

/**
 * Fails unless the web app a running fdash serves was built as `<build>`:
 * `check-served-build.ts <address> <build>`. Plain Node with no dependencies.
 */
const [address, build] = process.argv.slice(2);
if (address === undefined || build === undefined) {
  console.error("Usage: check-served-build.ts <address> <build>");
  process.exit(2);
}

const problem = await servedBuildProblem(address, build, async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.text();
});
if (problem !== undefined) {
  console.error(problem);
  process.exit(1);
}
console.log(`${address} serves the web bundle of ${build}`);
