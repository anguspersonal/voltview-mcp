import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { MockVoltViewClient } from "../src/mock-data.js";
import { createVoltViewServer } from "../src/server.js";
import { TOOL_NAMES } from "../src/tools.js";

describe("VoltView MCP server", () => {
  let mcpClient: Client | undefined;

  afterEach(async () => {
    if (mcpClient) {
      await mcpClient.close();
      mcpClient = undefined;
    }
  });

  async function setupConnectedClient() {
    const server = createVoltViewServer(
      new MockVoltViewClient(new Date("2026-12-07T12:00:00.000Z")),
    );
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();

    await server.connect(serverTransport);

    mcpClient = new Client({
      name: "voltview-test-client",
      version: "0.1.0",
    });
    await mcpClient.connect(clientTransport);
    return mcpClient;
  }

  it("registers all 16 read-only tools with readOnlyHint=true", async () => {
    const client = await setupConnectedClient();
    const { tools } = await client.listTools();

    expect(tools).toHaveLength(16);
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual([...TOOL_NAMES].sort());

    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
      expect(tool.annotations?.destructiveHint).toBe(false);
    }
  });

  it("invokes tools end-to-end over MCP transport and returns structured JSON", async () => {
    const client = await setupConnectedClient();

    const sitesResp = await client.callTool({
      name: "list_sites",
      arguments: {},
    });
    expect(sitesResp.isError).toBeFalsy();
    const sitesText = (sitesResp.content as Array<{ text: string }>)[0]!.text;
    const sites = JSON.parse(sitesText);
    expect(sites).toHaveLength(4);

    const tariffResp = await client.callTool({
      name: "get_tariffs",
      arguments: { siteId: "site-brs-ret", utility: "ELECTRICITY" },
    });
    expect(tariffResp.isError).toBeFalsy();
    const tariffs = JSON.parse(
      (tariffResp.content as Array<{ text: string }>)[0]!.text,
    );
    expect(tariffs).toHaveLength(1);
    expect(tariffs[0].utility).toBe("ELECTRICITY");

    const ddResp = await client.callTool({
      name: "get_degree_days",
      arguments: { siteId: "site-man-hub" },
    });
    expect(ddResp.isError).toBeFalsy();
    const dd = JSON.parse((ddResp.content as Array<{ text: string }>)[0]!.text);
    expect(dd.siteId).toBe("site-man-hub");
    expect(dd.heatingDegreeDays).toBeGreaterThan(0);

    const recResp = await client.callTool({
      name: "get_energy_recommendations",
      arguments: {},
    });
    expect(recResp.isError).toBeFalsy();
    const recs = JSON.parse(
      (recResp.content as Array<{ text: string }>)[0]!.text,
    );
    expect(recs.length).toBeGreaterThanOrEqual(4);
  });

  it("returns isError=true cleanly for unknown siteId", async () => {
    const client = await setupConnectedClient();

    const resp = await client.callTool({
      name: "get_site_meters",
      arguments: { siteId: "non-existent" },
    });
    expect(resp.isError).toBe(true);
    const text = (resp.content as Array<{ text: string }>)[0]!.text;
    expect(text).toContain("Available mock sites");
  });
});
