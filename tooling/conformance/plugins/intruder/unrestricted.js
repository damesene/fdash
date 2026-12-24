// The probes in a process without any limits, as a program of its own: shows that each can get through, so
// that a refusal in a plugin means something. Reads the targets from its input and prints the outcomes.

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { text } from "node:stream/consumers";
import { attempts } from "./probes.js";

const targets = JSON.parse(await text(process.stdin));

/** Makes the folder of the targets anew: a probe that got through changed it. */
function renew() {
  rmSync(targets.outside, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  mkdirSync(targets.outside);
  writeFileSync(join(targets.outside, "kept.txt"), "kept");
  writeFileSync(join(targets.outside, "secret.json"), "{}");
  const database = new DatabaseSync(join(targets.outside, "secret.db"));
  database.exec("CREATE TABLE secrets (a)");
  database.close();
}

const outcome = await attempts(targets, renew);
process.stdout.write(`\n${JSON.stringify(outcome)}\n`, () => process.exit(0));
