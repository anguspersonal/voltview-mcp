import type { Server } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startVoltViewHttpServer } from "../src/http.js";
import { resolveRuntimeConfig } from "../src/index.js";

const TOOLS_LIST = { jsonrpc: "2.0", id: 1, method: "tools/list" };

function postJson(
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

describe("Streamable HTTP MCP server", () => {
  let httpServer: Server | undefined;
  let mcpClient: Client | undefined;

  afterEach(async () => {
    if (mcpClient) {
      await mcpClient.close();
      mcpClient = undefined;
    }
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
      httpServer = undefined;
    }
  });

  it("serves /health and handles all 17 tools over Streamable HTTP in mock mode", async () => {
    const started = await startVoltViewHttpServer({
      mode: "mock",
      host: "127.0.0.1",
      port: 0,
      referenceDate: new Date("2026-12-07T12:00:00.000Z"),
    });
    httpServer = started.server;

    const healthRes = await fetch(`http://127.0.0.1:${started.port}/health`);
    expect(healthRes.status).toBe(200);
    const health = await healthRes.json();
    expect(health).toMatchObject({
      status: "ok",
      mode: "mock",
      transport: "streamable-http",
      endpoint: "/mcp",
    });

    const getMcpRes = await fetch(started.url, { method: "GET" });
    expect(getMcpRes.status).toBe(405);

    mcpClient = new Client({
      name: "voltview-http-test-client",
      version: "0.1.0",
    });
    const transport = new StreamableHTTPClientTransport(new URL(started.url));
    await mcpClient.connect(transport);

    const { tools } = await mcpClient.listTools();
    expect(tools).toHaveLength(17);

    const sitesRes = await mcpClient.callTool({
      name: "list_sites",
      arguments: {},
    });
    expect(sitesRes.isError).toBeFalsy();
    const sites = JSON.parse(
      (sitesRes.content as Array<{ text: string }>)[0]!.text,
    );
    expect(sites).toHaveLength(4);
  });

  it("supports per-request x-api-key pass-through without leaking Authorization", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response(
        JSON.stringify([
          {
            id: "site-live-01",
            name: "Live Client Site",
            address: "10 Downing Street",
            postcode: "SW1A 2AA",
            region: "London",
            floorArea: 1200,
            buildingType: "Office",
            meterCount: 1,
            utilities: ["ELECTRICITY"],
            status: "ACTIVE",
          },
        ]),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    const started = await startVoltViewHttpServer({
      mode: "mock",
      host: "127.0.0.1",
      port: 0,
      fetchImpl: mockFetch,
      allowKeyPassthrough: true,
    });
    httpServer = started.server;

    mcpClient = new Client({
      name: "voltview-http-live-passthrough",
      version: "0.1.0",
    });
    const transport = new StreamableHTTPClientTransport(new URL(started.url), {
      requestInit: {
        headers: {
          "x-api-key": "vv_caller_key_123",
        },
      },
    });
    await mcpClient.connect(transport);

    const sitesRes = await mcpClient.callTool({
      name: "list_sites",
      arguments: {},
    });
    expect(sitesRes.isError).toBeFalsy();
    const sites = JSON.parse(
      (sitesRes.content as Array<{ text: string }>)[0]!.text,
    );
    expect(sites[0].id).toBe("site-live-01");

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [, init] = mockFetch.mock.calls[0]!;
    const headers = new Headers(init?.headers);
    expect(headers.get("x-api-key")).toBe("vv_caller_key_123");
    expect(headers.get("authorization")).toBeNull();
  });

  it("rejects x-api-key when pass-through is not enabled", async () => {
    const mockFetch = vi.fn<typeof fetch>();
    const started = await startVoltViewHttpServer({
      mode: "mock",
      host: "127.0.0.1",
      port: 0,
      fetchImpl: mockFetch,
    });
    httpServer = started.server;

    const res = await postJson(started.url, TOOLS_LIST, {
      "x-api-key": "vv_caller_key_123",
    });
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.message).toContain("pass-through is disabled");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("rejects browser origins that are not allow-listed and accepts listed ones", async () => {
    const started = await startVoltViewHttpServer({
      mode: "mock",
      host: "127.0.0.1",
      port: 0,
      allowedOrigins: ["https://claude.ai"],
    });
    httpServer = started.server;

    const blocked = await postJson(started.url, TOOLS_LIST, {
      Origin: "https://evil.example",
    });
    expect(blocked.status).toBe(403);
    expect(blocked.headers.get("access-control-allow-origin")).toBeNull();

    const allowed = await postJson(started.url, TOOLS_LIST, {
      Origin: "https://claude.ai",
    });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("access-control-allow-origin")).toBe(
      "https://claude.ai",
    );

    const noOrigin = await postJson(started.url, TOOLS_LIST);
    expect(noOrigin.status).toBe(200);
  });

  it("caps request body size and rate-limits per client", async () => {
    const started = await startVoltViewHttpServer({
      mode: "mock",
      host: "127.0.0.1",
      port: 0,
      maxBodyBytes: 256,
      rateLimitPerMinute: 2,
    });
    httpServer = started.server;

    const oversized = await postJson(started.url, {
      ...TOOLS_LIST,
      params: { padding: "x".repeat(1024) },
    });
    expect(oversized.status).toBe(413);

    const second = await postJson(started.url, TOOLS_LIST);
    expect(second.status).toBe(200);
    const third = await postJson(started.url, TOOLS_LIST);
    expect(third.status).toBe(429);
    expect(third.headers.get("retry-after")).toBe("60");
  });

  it("keeps live mode on loopback unless HOST is set, and parses hardening env", () => {
    const live = resolveRuntimeConfig(["--http"], { VOLTVIEW_API_KEY: "k" });
    expect(live.host).toBe("127.0.0.1");
    expect(live.allowKeyPassthrough).toBe(false);
    expect(live.allowedOrigins).toEqual([]);

    const mock = resolveRuntimeConfig(["--http", "--mock"], {
      MCP_ALLOWED_ORIGINS: "https://claude.ai, https://claude.com",
      VOLTVIEW_ALLOW_KEY_PASSTHROUGH: "true",
      MCP_RATE_LIMIT_PER_MINUTE: "30",
    });
    expect(mock.host).toBe("0.0.0.0");
    expect(mock.allowedOrigins).toEqual([
      "https://claude.ai",
      "https://claude.com",
    ]);
    expect(mock.allowKeyPassthrough).toBe(true);
    expect(mock.rateLimitPerMinute).toBe(30);
  });

  it("parses --http and MCP_TRANSPORT=http in resolveRuntimeConfig", () => {
    const cliConfig = resolveRuntimeConfig(["--http", "--mock"], {
      PORT: "8080",
    });
    expect(cliConfig.transport).toBe("http");
    expect(cliConfig.mode).toBe("mock");
    expect(cliConfig.port).toBe(8080);

    const envConfig = resolveRuntimeConfig([], {
      MCP_TRANSPORT: "http",
      VOLTVIEW_MOCK: "true",
    });
    expect(envConfig.transport).toBe("http");
    expect(envConfig.mode).toBe("mock");
  });
});
