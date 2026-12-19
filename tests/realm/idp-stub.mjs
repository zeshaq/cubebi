// The stand-in Cube upstream and the silent back channel of the second-provider proof (scripts/test-realm.sh --idp, plan
// 1.4 package 4). Run in a throwaway container on the test network from the pinned Node image, the source handed over
// in the environment variable STUB_SRC (no file is mounted):
//   - port 4000, the platform's CUBE_URL: answers every request 200 with {} and records its method, path and
//     Authorization header (the token the platform signed for Cube, which the proof verifies with its made-up secret);
//     GET /__records answers the records so far. Nothing else is kept, and nothing is written to disk or the log.
//   - port 8443: accepts a connection and never answers (not even a TLS handshake), as a back channel that hangs.
// Everything it sees is made up by the proof; it holds no secret of its own.
import http from "node:http";
import net from "node:net";

const records = [];
http
  .createServer((req, res) => {
    if (req.method === "GET" && req.url === "/__records") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(records));
      return;
    }
    records.push({ method: req.method, path: req.url, authorization: req.headers.authorization ?? null });
    req.resume();
    req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end("{}");
    });
  })
  .listen(4000);
// Held open, never answered; closed by the client's own time limit.
net.createServer(() => {}).listen(8443);
