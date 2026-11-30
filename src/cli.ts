#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { createServer } from "./server.js";

try {
  const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
  if (process.argv.includes("--version")) {
    process.stdout.write(version + "\n");
  } else {
    const app = createServer(version);
    const transport = new StdioServerTransport();
    let closing = false;
    const shutdown = () => {
      if (closing) return;
      closing = true;
      void app.server.close().then(() => app.close()).catch(() => {
        process.exitCode = 1;
      });
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
    await app.server.connect(transport);
    process.stdin.once("end", shutdown);
  }
} catch (error) {
  process.stderr.write("gtc-fx-mcp: " + (error instanceof Error ? error.message : "Unable to start.") + "\n");
  process.exitCode = 1;
}
