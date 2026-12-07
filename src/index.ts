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
  allowedOrigins: string[];
  allowKeyPassthrough: boolean;
  rateLimitPerMinute?: number;
}

function isTruthy(value: string | undefined): boolean {
  return value === "1" || value?.toLowerCase() === "true";
}

export function resolveRuntimeConfig(
  argv: string[],
  env: NodeJS.ProcessEnv,
): RuntimeConfig {
  const hasMockFlag = argv.includes("--mock");
  const hasMockEnv = isTruthy(env.VOLTVIEW_MOCK);
  const hasHttpFlag = argv.includes("--http");
  const hasHttpEnv = env.MCP_TRANSPORT?.toLowerCase() === "http";
  const transport: "stdio" | "http" =
    hasHttpFlag || hasHttpEnv ? "http" : "stdio";

  const baseUrl = env.VOLTVIEW_BASE_URL?.trim() || DEFAULT_BASE_URL;
  const isMock = hasMockFlag || hasMockEnv;
  // Mock data is safe to serve publicly. A live server holds a real account
  // key and has no caller authentication, so it stays on loopback unless
  // HOST is set explicitly.
  const host = env.HOST?.trim() || (isMock ? "0.0.0.0" : "127.0.0.1");
  const parsedPort = Number.parseInt(env.PORT ?? "3000", 10);
  const port = Number.isFinite(parsedPort) && parsedPort >= 0 ? parsedPort : 3000;

  const allowedOrigins = (env.MCP_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  const allowKeyPassthrough =
    argv.includes("--allow-key-passthrough") ||
    isTruthy(env.VOLTVIEW_ALLOW_KEY_PASSTHROUGH);
  const parsedRate = Number.parseInt(env.MCP_RATE_LIMIT_PER_MINUTE ?? "", 10);
  const rateLimitPerMinute =
    Number.isFinite(parsedRate) && parsedRate >= 0 ? parsedRate : undefined;
  const http = { allowedOrigins, allowKeyPassthrough, rateLimitPerMinute };

  if (isMock) {
    return { mode: "mock", transport, baseUrl, host, port, ...http };
  }

  const apiKey = env.VOLTVIEW_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "Missing VOLTVIEW_API_KEY. Set VOLTVIEW_API_KEY in the environment for live mode, or pass --mock to run with local UK portfolio fixtures.",
    );
  }

  return { mode: "live", transport, apiKey, baseUrl, host, port, ...http };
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
      allowedOrigins: config.allowedOrigins,
      allowKeyPassthrough: config.allowKeyPassthrough,
      rateLimitPerMinute: config.rateLimitPerMinute,
    });
    const passthrough = config.allowKeyPassthrough
      ? "x-api-key pass-through ON"
      : "x-api-key pass-through off";
    console.error(
      config.mode === "mock"
        ? `voltview-mcp listening on ${url} (Streamable HTTP, mock mode; ${passthrough})`
        : `voltview-mcp listening on ${url} (Streamable HTTP, live mode: ${config.baseUrl}; ${passthrough})`,
    );
    if (config.mode === "live" && config.host !== "127.0.0.1" && config.host !== "localhost") {
      console.error(
        "WARNING: live mode is bound to a non-loopback host. This server does not authenticate callers, so anyone who can reach it can read the configured VoltView account. Put it behind your own auth.",
      );
    }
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
