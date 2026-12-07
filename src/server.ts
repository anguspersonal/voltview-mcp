import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { VoltViewClient } from "./client.js";
import { registerVoltViewTools } from "./tools.js";

export const SERVER_NAME = "voltview-mcp";
export const SERVER_VERSION = "0.1.0";

export function createVoltViewServer(client: VoltViewClient): McpServer {
  const server = new McpServer(
    {
      name: SERVER_NAME,
      version: SERVER_VERSION,
    },
    {
      capabilities: {
        tools: {},
      },
    },
  );

  registerVoltViewTools(server, client);
  return server;
}
