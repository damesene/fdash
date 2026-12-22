/** pdf.js's worker code, run in the page (a sandboxed page cannot start a worker). */
declare module "pdfjs-dist/build/pdf.worker.mjs" {
  export const WorkerMessageHandler: unknown;
}
