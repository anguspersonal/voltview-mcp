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
  /**
   * Browser origins allowed to call the server. Requests that carry an
   * `Origin` header not on this list are rejected (DNS-rebinding and
   * drive-by protection). Requests with no `Origin` (Claude's connector
   * backend, curl, server-side clients) are unaffected. Use `["*"]` to
   * allow any origin. Default: none.
   */
  allowedOrigins?: string[];
  /**
   * Let callers supply their own VoltView API key in `x-api-key` and have
   * this server forward it upstream. Off by default: a hosted demo should
   * not invite people to send real credentials through a third party.
   */
  allowKeyPassthrough?: boolean;
  /** Maximum accepted request body in bytes (default 1 MiB). */
  maxBodyBytes?: number;
  /** Requests allowed per client IP per minute; 0 disables (default 120). */
  rateLimitPerMinute?: number;
}

export const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;
export const DEFAULT_RATE_LIMIT_PER_MINUTE = 120;

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

function sendJsonRpcError(
  res: ServerResponse,
  status: number,
  code: number,
  message: string,
  extraHeaders: Record<string, string> = {},
): void {
  if (res.headersSent) return;
  res.writeHead(status, {
    "Content-Type": "application/json",
    ...extraHeaders,
  });
  res.end(JSON.stringify({ jsonrpc: "2.0", error: { code, message }, id: null }));
}

/**
 * Returns false (after answering 403) when the request carries an Origin
 * that is not allowed. Sets CORS headers only for allowed origins.
 */
function checkOrigin(
  req: IncomingMessage,
  res: ServerResponse,
  allowedOrigins: string[],
): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;

  const allowAny = allowedOrigins.includes("*");
  if (!allowAny && !allowedOrigins.includes(origin)) {
    sendJsonRpcError(res, 403, -32000, `Origin not allowed: ${origin}`);
    return false;
  }

  res.setHeader("Access-Control-Allow-Origin", allowAny ? "*" : origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "POST, GET, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, x-api-key",
  );
  return true;
}

/** Fixed-window, in-memory, per-IP limiter. Good enough for one instance. */
function createRateLimiter(limitPerMinute: number) {
  const windows = new Map<string, { count: number; resetAt: number }>();
  return (key: string, now: number = Date.now()): boolean => {
    if (limitPerMinute <= 0) return true;
    if (windows.size > 10_000) {
      for (const [k, w] of windows) if (w.resetAt <= now) windows.delete(k);
    }
    const current = windows.get(key);
    if (!current || current.resetAt <= now) {
      windows.set(key, { count: 1, resetAt: now + 60_000 });
      return true;
    }
    current.count += 1;
    return current.count <= limitPerMinute;
  };
}

function clientIp(req: IncomingMessage): string {
  // Behind a platform proxy the right-most X-Forwarded-For entry is the one
  // the proxy appended; earlier entries are caller-supplied and spoofable.
  const forwarded = req.headers["x-forwarded-for"];
  const raw = Array.isArray(forwarded) ? forwarded.join(",") : forwarded;
  const last = raw?.split(",").pop()?.trim();
  return last || req.socket.remoteAddress || "unknown";
}

function readRequestBody(
  req: IncomingMessage,
  maxBytes: number,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let received = 0;
    let tooLarge = false;
    req.on("data", (chunk: Buffer) => {
      if (tooLarge) return;
      received += chunk.length;
      if (received > maxBytes) {
        tooLarge = true;
        chunks.length = 0;
        reject(
          new HttpError(413, -32600, `Request body exceeds ${maxBytes} bytes`),
        );
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (tooLarge) return;
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve(undefined);
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new HttpError(400, -32700, "Parse error: invalid JSON body"));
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
    if (!options.allowKeyPassthrough) {
      throw new HttpError(
        403,
        -32000,
        "x-api-key pass-through is disabled on this server. It serves " +
          (options.mode === "mock" ? "mock data only" : "its configured account only") +
          "; run voltview-mcp locally to use your own key.",
      );
    }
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
  const allowedOrigins = options.allowedOrigins ?? [];
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const withinRateLimit = createRateLimiter(
    options.rateLimitPerMinute ?? DEFAULT_RATE_LIMIT_PER_MINUTE,
  );

  return createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");

    const url = new URL(
      req.url ?? "/",
      `http://${req.headers.host ?? "localhost"}`,
    );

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

    if (!checkOrigin(req, res, allowedOrigins)) return;

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    if (url.pathname === "/mcp") {
      if (req.method !== "POST") {
        sendJsonRpcError(
          res,
          405,
          -32000,
          "Method not allowed. Use POST /mcp (stateless Streamable HTTP).",
          { Allow: "POST, OPTIONS" },
        );
        return;
      }

      if (!withinRateLimit(clientIp(req))) {
        sendJsonRpcError(res, 429, -32000, "Rate limit exceeded. Retry in a minute.", {
          "Retry-After": "60",
        });
        return;
      }

      try {
        const client = resolveClientForRequest(req, options);
        const parsedBody = await readRequestBody(req, maxBodyBytes);
        const mcpServer = createVoltViewServer(client);
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
        });

        res.on("close", () => {
          void transport.close();
          void mcpServer.close();
        });

        await mcpServer.connect(transport);
        await transport.handleRequest(req, res, parsedBody);
      } catch (error) {
        if (error instanceof HttpError) {
          sendJsonRpcError(res, error.status, error.code, error.message, {
            Connection: "close",
          });
        } else {
          // Do not echo internal error text to remote callers.
          console.error("voltview-mcp request failed:", error);
          sendJsonRpcError(res, 500, -32603, "Internal server error");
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
