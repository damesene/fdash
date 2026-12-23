import { request } from "node:http";
import { CSRF_HEADER, CSRF_HEADER_VALUE } from "@fdash-app/contracts";
import { errorOf } from "./api-client.ts";

/** A streamed download: bytes counted, never kept. */
export interface DownloadTiming {
  readonly bytes: number;
  readonly firstByteMs: number;
  readonly totalMs: number;
}

/** GETs a raw-bytes route (`GET /fs/content`) and counts the body. */
export function streamDownload(url: string): Promise<DownloadTiming> {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const req = request(url, { method: "GET" }, (response) => {
      let bytes = 0;
      let firstByteMs = -1;
      const status = response.statusCode ?? 0;
      const errorChunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => {
        if (firstByteMs < 0) firstByteMs = performance.now() - started;
        bytes += chunk.length;
        if (status >= 400) errorChunks.push(chunk);
      });
      response.on("end", () => {
        if (status >= 400) {
          reject(errorOf(url, status, Buffer.concat(errorChunks).toString("utf8")));
          return;
        }
        resolve({ bytes, firstByteMs, totalMs: performance.now() - started });
      });
      response.on("error", reject);
    });
    req.on("error", reject);
    req.end();
  });
}

/**
 * PUTs `size` bytes to a raw-bytes route (`PUT /fs/upload`, `PUT /jobs/:id/files/:index`): the body
 * repeats `pattern` (incompressible data), written with back pressure. Answers the JSON response.
 */
export function streamUpload(url: string, size: number, pattern: Buffer): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: "PUT",
        headers: {
          [CSRF_HEADER]: CSRF_HEADER_VALUE,
          "content-type": "application/octet-stream",
          "content-length": String(size),
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          const status = response.statusCode ?? 0;
          if (status >= 400) reject(errorOf(url, status, text));
          else resolve(text === "" ? null : JSON.parse(text));
        });
        response.on("error", reject);
      },
    );
    req.on("error", reject);
    let sent = 0;
    const writeMore = (): void => {
      while (sent < size) {
        const piece = Math.min(pattern.length, size - sent);
        const chunk = piece === pattern.length ? pattern : pattern.subarray(0, piece);
        sent += piece;
        if (!req.write(chunk)) {
          req.once("drain", writeMore);
          return;
        }
      }
      req.end();
    };
    writeMore();
  });
}
