#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { DEFAULT_BASE_URL, LiveVoltViewClient, type VoltViewClient } from "./client.js";
import { MockVoltViewClient } from "./mock-data.js";
import { createVoltViewServer } from "./server.js";

export interface RuntimeConfig {
  mode: "mock" | "live";
  apiKey?: string;
  baseUrl: string;
}

export function resolveRuntimeConfig(
  argv: string[],
  env: NodeJS.ProcessEnv,
): RuntimeConfig {
  const hasMockFlag = argv.includes("--mock");
  const hasMockEnv =
    env.VOLTVIEW_MOCK === "1" ||
    env.VOLTVIEW_MOCK?.toLowerCase() === "true";
  const baseUrl = env.VOLTVIEW_BASE_URL?.trim() || DEFAULT_BASE_URL;

  if (hasMockFlag || hasMockEnv) {
    return { mode: "mock", baseUrl };
  }

  const apiKey = env.VOLTVIEW_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "Missing VOLTVIEW_API_KEY. Set VOLTVIEW_API_KEY in the environment for live mode, or pass --mock to run with local UK portfolio fixtures.",
    );
  }

  return { mode: "live", apiKey, baseUrl };
}

async function main(): Promise<void> {
  const config = resolveRuntimeConfig(process.argv.slice(2), process.env);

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
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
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
