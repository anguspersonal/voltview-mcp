import type { Server } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startVoltViewHttpServer } from "../src/http.js";
import { resolveRuntimeConfig } from "../src/index.js";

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

  it("serves /health and handles all 14 tools over Streamable HTTP in mock mode", async () => {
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
    expect(tools).toHaveLength(14);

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
