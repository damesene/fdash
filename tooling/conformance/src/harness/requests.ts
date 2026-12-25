import { type IncomingHttpHeaders, type OutgoingHttpHeaders, request } from "node:http";
import {
  ApiErrorSchema,
  CSRF_HEADER,
  CSRF_HEADER_VALUE,
  type JobDto,
  JobSchema,
  type PlanDto,
  PlanSchema,
  type VfsPathDto,
} from "@fdash-app/contracts";
import { expect } from "vitest";
import { answered } from "../api-coverage/record.ts";
import type { TestedCore } from "./core.ts";
import { until } from "./until.ts";

/** The header every request that changes something must carry. */
export const CSRF: Readonly<Record<string, string>> = { [CSRF_HEADER]: CSRF_HEADER_VALUE };

/** A path in the root `media` in its wire form. */
export const inMedia = (...segments: string[]): VfsPathDto => ({ rootId: "media", segments });

/** A request that changes something, as the web app sends it. */
export function change(
  core: TestedCore,
  method: string,
  path: string,
  body?: unknown,
  headers: Readonly<Record<string, string>> = {},
): Promise<Response> {
  if (body === undefined) return core.request(path, { method, headers: { ...CSRF, ...headers } });
  const json = { "content-type": "application/json" };
  return core.request(path, {
    method,
    headers: { ...CSRF, ...json, ...headers },
    body: JSON.stringify(body),
  });
}

/** Expects a refusal in the contract's error body and answers the error. */
export async function refusal(response: Response, status: number, code: string) {
  const text = await response.text();
  expect(response.status, text).toBe(status);
  const { error } = ApiErrorSchema.parse(JSON.parse(text));
  expect(error.code).toBe(code);
  return error;
}

export async function makePlan(core: TestedCore, kind: string, body: unknown): Promise<PlanDto> {
  const response = await change(core, "POST", `/plans/${kind}`, body);
  expect(response.status).toBe(200);
  return PlanSchema.parse(await response.json());
}

/** Submits the plan without the operations `excluded` and answers its job as it was accepted. */
export async function submit(
  core: TestedCore,
  planId: string,
  excluded: readonly number[] = [],
): Promise<JobDto> {
  const body = excluded.length === 0 ? { planId } : { planId, excludedOperations: excluded };
  const response = await change(core, "POST", "/jobs", body);
  expect(response.status).toBe(200);
  return JobSchema.parse(await response.json());
}

export async function getJob(core: TestedCore, id: string): Promise<JobDto> {
  const response = await core.request(`/jobs/${id}`);
  expect(response.status).toBe(200);
  return JobSchema.parse(await response.json());
}

/** The job once it is in one of `statuses`. */
export function jobIn(core: TestedCore, id: string, ...statuses: JobDto["status"][]): Promise<JobDto> {
  return until(
    () => getJob(core, id),
    ({ status }) => statuses.includes(status),
  );
}

export interface RawAnswer {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

/**
 * A request `fetch` cannot send: its target goes out exactly as given (with dot segments or a whole
 * address), and a header with several values as several lines.
 */
export function rawRequest(
  core: TestedCore,
  method: string,
  target: string,
  headers: OutgoingHttpHeaders = {},
  body = "",
): Promise<RawAnswer> {
  const { hostname, port } = new URL(core.origin);
  return new Promise((resolve, reject) => {
    const sent = request({ hostname, port, method, path: target, headers, agent: false }, (answer) => {
      const chunks: Buffer[] = [];
      answer.on("data", (chunk: Buffer) => chunks.push(chunk));
      answer.on("error", reject);
      answer.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        answered(method, target, answer.statusCode ?? 0);
        resolve({ status: answer.statusCode ?? 0, headers: answer.headers, body: text });
      });
    });
    sent.on("error", reject);
    sent.end(body);
  });
}

/** Runs a failed job's plan again and answers the new job. */
export const retry = (core: TestedCore, id: string) => goOn(core, id, "retry");

/** Lets a job go on that ended with its server. */
export const resume = (core: TestedCore, id: string) => goOn(core, id, "resume");

async function goOn(core: TestedCore, id: string, action: "retry" | "resume"): Promise<JobDto> {
  const response = await change(core, "POST", `/jobs/${id}/${action}`);
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return JobSchema.parse(JSON.parse(text));
}

/** The job once it goes no further on its own: it ended, or it asks. */
export const stopped = (core: TestedCore, id: string) =>
  jobIn(core, id, "succeeded", "failed", "cancelled", "waitingInput");

/** Answers the question the job waits with. */
export async function answer(core: TestedCore, job: JobDto, resolution: string): Promise<Response> {
  const { question } = job;
  if (question === undefined) throw new Error(`The job is '${job.status}' and asks nothing`);
  const body = { questionId: question.questionId, resolution, applyToAll: false };
  return change(core, "POST", `/jobs/${job.id}/answer`, body);
}

/**
 * Answers every conflict the job asks about with `resolution`, until it ended or `isOver`. Answers the job
 * and the names it asked about, in order.
 */
export async function answerAll(
  core: TestedCore,
  id: string,
  resolution: string,
  isOver: () => boolean = () => false,
): Promise<{ readonly job: JobDto; readonly asked: readonly string[] }> {
  const asked: string[] = [];
  let answered: string | undefined;
  for (;;) {
    const job = await until(
      () => getJob(core, id),
      ({ status, question }) =>
        isOver() ||
        HAS_ENDED.includes(status) ||
        (question !== undefined && question.questionId !== answered),
    );
    const { question } = job;
    if (isOver() || question === undefined) return { job, asked };
    if (question.kind !== "conflict")
      throw new Error(`The job asks a question of the kind '${question.kind}'`);
    asked.push(nameIn(question.target));
    answered = question.questionId;
    expect((await answer(core, job, resolution)).status).toBe(200);
  }
}

const HAS_ENDED: readonly JobDto["status"][] = ["succeeded", "failed", "cancelled"];

function nameIn({ segments }: VfsPathDto): string {
  const name = segments.at(-1);
  return typeof name === "string" ? name : JSON.stringify(name);
}

/** Expects that the job ended well. */
export function succeeded(job: JobDto): void {
  expect([job.status, job.error]).toEqual(["succeeded", undefined]);
}
