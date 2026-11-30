import assert from "node:assert/strict";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const binary = resolve(process.argv[2] ?? "dist/cli.js");
for (const mode of ["session", "browser"]) {
  const client = new Client({ name: "gtc-fx-mcp-smoke", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [binary],
    env: { GTC_AUTH_MODE: mode, GTC_GO_ACCESS_TOKEN: "" },
  });
  try {
    await client.connect(transport);
    assert.equal(client.getServerVersion()?.name, "gtc-fx-mcp");
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);
    assert.ok(names.includes("gtc_list_accounts"));
    assert.ok(names.includes("gtc_get_wallet"));
    if (mode === "session") {
      assert.equal(names.length, 2);
      const result = await client.callTool({ name: "gtc_get_wallet", arguments: {} });
      assert.equal(result.isError, true);
      assert.equal(result.structuredContent?.error?.code, "AUTH_REQUIRED");
    } else {
      for (const tool of ["gtc_prepare_funding", "gtc_prepare_trade", "gtc_fill_pending_action", "gtc_action_status", "gtc_release_action", "gtc_list_pamm_signals"]) {
        assert.ok(names.includes(tool), tool);
      }
      const result = await client.callTool({ name: "gtc_action_status", arguments: { actionId: "317b0b7f-5eab-4bea-a073-e522a3b44be0" } });
      assert.equal(result.isError, true);
      assert.equal(result.structuredContent?.error?.code, "ACTION_NOT_FOUND");
    }
    console.log("MCP stdio smoke passed in " + mode + " mode (" + names.length + " tools)");
  } finally {
    await client.close();
  }
}
