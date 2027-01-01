// Vercel connects a server only once its entry file has loaded. A file that waits for its server to listen
// then never finishes, and every request hangs without an error. Here the server never reports back at all.
import { Server } from "node:net";
import { pathToFileURL } from "node:url";

Server.prototype.listen = function () {
  return this;
};
process.exitCode = 1; // What Node ends with if the next line never finishes.
await import(pathToFileURL(process.argv[2]).href);
process.exit(0);
