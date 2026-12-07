import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  DEFAULT_BASE_URL,
  LiveVoltViewClient,
  type VoltViewClient,
} from "./client.js";
import { MockVoltViewClient } from "./mock-data.js";
import {
  createVoltViewServer,
  SERVER_NAME,
  SERVER_VERSION,
} from "./server.js";

export interface HttpServerOptions {
  mode: "mock" | "live";
  apiKey?: string;
  baseUrl?: string;
  host?: string;
  port?: number;
  fetchImpl?: typeof fetch;
  referenceDate?: Date;
}

function setCorsHeaders(res: ServerResponse): void {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, GET, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Accept, Mcp-Session-Id, x-api-key",
  );
}

function readRequestBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve(undefined);
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function resolveClientForRequest(
  req: IncomingMessage,
  options: HttpServerOptions,
): VoltViewClient {
  const headerKey = req.headers["x-api-key"];
  const requestApiKey =
    typeof headerKey === "string" ? headerKey.trim() : undefined;

  if (requestApiKey) {
    return new LiveVoltViewClient({
      apiKey: requestApiKey,
      baseUrl: options.baseUrl ?? DEFAULT_BASE_URL,
      fetchImpl: options.fetchImpl,
    });
  }

  if (options.mode === "mock") {
    return new MockVoltViewClient(options.referenceDate);
  }

  return new LiveVoltViewClient({
    apiKey: options.apiKey ?? "",
    baseUrl: options.baseUrl ?? DEFAULT_BASE_URL,
    fetchImpl: options.fetchImpl,
  });
}

export function createVoltViewHttpServer(options: HttpServerOptions): Server {
  return createServer(async (req, res) => {
    setCorsHeaders(res);

    const url = new URL(
      req.url ?? "/",
      `http://${req.headers.host ?? "localhost"}`,
    );

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    if (url.pathname === "/health" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: "ok",
          server: SERVER_NAME,
          version: SERVER_VERSION,
          mode: options.mode,
          transport: "streamable-http",
          endpoint: "/mcp",
        }),
      );
      return;
    }

    if (url.pathname === "/mcp") {
      if (req.method !== "POST") {
        res.writeHead(405, {
          "Content-Type": "application/json",
          Allow: "POST, OPTIONS",
        });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            error: {
              code: -32000,
              message: "Method not allowed. Use POST /mcp (stateless Streamable HTTP).",
            },
            id: null,
          }),
        );
        return;
      }

      let parsedBody: unknown;
      try {
        parsedBody = await readRequestBody(req);
      } catch {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            error: { code: -32700, message: "Parse error: invalid JSON body" },
            id: null,
          }),
        );
        return;
      }

      const client = resolveClientForRequest(req, options);
      const mcpServer = createVoltViewServer(client);
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
      });

      res.on("close", () => {
        void transport.close();
        void mcpServer.close();
      });

      try {
        await mcpServer.connect(transport);
        await transport.handleRequest(req, res, parsedBody);
      } catch (error) {
        if (!res.headersSent) {
          const message =
            error instanceof Error ? error.message : "Internal server error";
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              error: { code: -32603, message },
              id: null,
            }),
          );
        }
      }
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        error: "Not found",
        endpoints: ["/mcp", "/health"],
      }),
    );
  });
}

export async function startVoltViewHttpServer(
  options: HttpServerOptions,
): Promise<{ server: Server; url: string; port: number }> {
  const host = options.host ?? "0.0.0.0";
  const port = options.port ?? 3000;
  const server = createVoltViewHttpServer(options);

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const addr = server.address();
  const actualPort =
    addr && typeof addr === "object" ? addr.port : port;
  const displayHost = host === "0.0.0.0" ? "127.0.0.1" : host;
  return {
    server,
    port: actualPort,
    url: `http://${displayHost}:${actualPort}/mcp`,
  };
}
