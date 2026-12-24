/**
 * Asks until the answer is accepted, and answers it. Unlike `expect.poll` it works in cases that run at the
 * same time, where Vitest does not know which one asks.
 */
export async function until<T>(
  ask: () => T | Promise<T>,
  accept: (answer: T) => boolean,
  { timeout = 20_000, interval = 50 }: { readonly timeout?: number; readonly interval?: number } = {},
): Promise<T> {
  const end = Date.now() + timeout;
  for (;;) {
    const answer = await ask();
    if (accept(answer)) return answer;
    if (Date.now() > end)
      throw new Error(`After ${timeout} ms the answer is still ${JSON.stringify(answer)?.slice(0, 2_000)}`);
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}
