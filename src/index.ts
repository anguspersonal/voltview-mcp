#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  DEFAULT_BASE_URL,
  LiveVoltViewClient,
  type VoltViewClient,
} from "./client.js";
import { startVoltViewHttpServer } from "./http.js";
import { MockVoltViewClient } from "./mock-data.js";
import { createVoltViewServer } from "./server.js";

export interface RuntimeConfig {
  mode: "mock" | "live";
  transport: "stdio" | "http";
  apiKey?: string;
  baseUrl: string;
  host: string;
  port: number;
}

export function resolveRuntimeConfig(
  argv: string[],
  env: NodeJS.ProcessEnv,
): RuntimeConfig {
  const hasMockFlag = argv.includes("--mock");
  const hasMockEnv =
    env.VOLTVIEW_MOCK === "1" ||
    env.VOLTVIEW_MOCK?.toLowerCase() === "true";
  const hasHttpFlag = argv.includes("--http");
  const hasHttpEnv = env.MCP_TRANSPORT?.toLowerCase() === "http";
  const transport: "stdio" | "http" =
    hasHttpFlag || hasHttpEnv ? "http" : "stdio";

  const baseUrl = env.VOLTVIEW_BASE_URL?.trim() || DEFAULT_BASE_URL;
  const host = env.HOST?.trim() || "0.0.0.0";
  const parsedPort = Number.parseInt(env.PORT ?? "3000", 10);
  const port = Number.isFinite(parsedPort) && parsedPort >= 0 ? parsedPort : 3000;

  if (hasMockFlag || hasMockEnv) {
    return { mode: "mock", transport, baseUrl, host, port };
  }

  const apiKey = env.VOLTVIEW_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "Missing VOLTVIEW_API_KEY. Set VOLTVIEW_API_KEY in the environment for live mode, or pass --mock to run with local UK portfolio fixtures.",
    );
  }

  return { mode: "live", transport, apiKey, baseUrl, host, port };
}

async function main(): Promise<void> {
  const config = resolveRuntimeConfig(process.argv.slice(2), process.env);

  if (config.transport === "http") {
    const { url } = await startVoltViewHttpServer({
      mode: config.mode,
      apiKey: config.apiKey,
      baseUrl: config.baseUrl,
      host: config.host,
      port: config.port,
    });
    console.error(
      config.mode === "mock"
        ? `voltview-mcp listening on ${url} (Streamable HTTP, mock mode; optional x-api-key pass-through enabled)`
        : `voltview-mcp listening on ${url} (Streamable HTTP, live mode: ${config.baseUrl})`,
    );
    return;
  }

  const client: VoltViewClient =
    config.mode === "mock"
      ? new MockVoltViewClient()
      : new LiveVoltViewClient({
          apiKey: config.apiKey!,
          baseUrl: config.baseUrl,
        });

  const server = createVoltViewServer(client);
  const transport = new StdioServerTransport();
  await server.connect(transport);

  console.error(
    config.mode === "mock"
      ? "voltview-mcp connected over stdio (mock mode: 4 UK commercial sites)"
      : `voltview-mcp connected over stdio (live mode: ${config.baseUrl})`,
  );
}

function isDirectExecution(): boolean {
  if (!process.argv[1]) return false;
  try {
    return (
      realpathSync(process.argv[1]) ===
      realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

if (isDirectExecution()) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`voltview-mcp failed to start: ${message}`);
    process.exit(1);
  });
}
