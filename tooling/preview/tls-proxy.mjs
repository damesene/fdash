// HTTPS in front of the preview container, for development only: service workers, installing the
// PWA and the share target need a secure origin. Runs in its own container on the preview network
// and forwards HTTP and WebSocket upgrades to the fdash server at <upstream host>:8080. The
// certificate is signed by a development CA (tooling/preview/make-dev-cert.sh) that the tester
// installs on the phone once; the CA certificate is served at /fdash-dev-ca.crt.
// Usage: node tls-proxy.mjs <tls dir> <listen port> <upstream host>
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:https";
import { connect } from "node:net";
import { join } from "node:path";

const [dir = "/tls", port = "8443", upstreamHost = "127.0.0.1"] = process.argv.slice(2);
const UPSTREAM = { host: upstreamHost, port: 8080 };
const ca = readFileSync(join(dir, "ca.crt"));

const server = createServer(
  { key: readFileSync(join(dir, "server.key")), cert: readFileSync(join(dir, "server.crt")) },
  (req, res) => {
    if (req.url === "/fdash-dev-ca.crt") {
      res.writeHead(200, {
        "content-type": "application/x-x509-ca-cert",
        "content-disposition": 'attachment; filename="fdash-dev-ca.crt"',
      });
      res.end(ca);
      return;
    }
    const upstream = request(
      { ...UPSTREAM, method: req.method, path: req.url, headers: req.headers },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      },
    );
    upstream.on("error", () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    req.pipe(upstream);
  },
);

server.on("upgrade", (req, socket, head) => {
  const upstream = connect(UPSTREAM, () => {
    const lines = [`${req.method} ${req.url} HTTP/1.1`];
    for (let i = 0; i < req.rawHeaders.length; i += 2)
      lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
    upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
    if (head.length > 0) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  const close = () => {
    upstream.destroy();
    socket.destroy();
  };
  upstream.on("error", close);
  socket.on("error", close);
});

server.listen(Number(port), "0.0.0.0", () => console.log(`fdash dev TLS proxy on ${port}`));
