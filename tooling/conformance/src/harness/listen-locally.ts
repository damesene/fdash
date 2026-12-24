import type { Server } from "node:net";
import { freePort } from "@fdash-app/bench/free-port";

/** Lets a server of a case listen on the loopback address and answers its port, which `fetch` can reach. */
export async function listenLocally(server: Server): Promise<number> {
  const port = await freePort();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject).listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  return port;
}
