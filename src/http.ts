import http from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

const digest = (value: string) => createHash("sha256").update(value).digest();

/** MCP por HTTP, sem sessão: um servidor por requisição, protegido por Bearer. */
export function serveHttp(
  build: (limited: boolean) => McpServer,
  port: number,
  token: string,
  modToken = "",
): http.Server {
  if (token.length < 32) throw new Error("MCP_AUTH_TOKEN precisa ter pelo menos 32 caracteres.");
  if (modToken && (modToken.length < 32 || modToken === token)) {
    throw new Error("MCP_MOD_TOKEN precisa ter 32+ caracteres e ser diferente do MCP_AUTH_TOKEN.");
  }
  const expected = digest(`Bearer ${token}`);
  const expectedMod = modToken ? digest(`Bearer ${modToken}`) : null;
  const server = http.createServer(async (req, res) => {
    if (req.url === "/health") return void res.writeHead(200).end("ok");
    if (req.url !== "/mcp") return void res.writeHead(404).end();
    const given = digest(req.headers.authorization ?? "");
    const limited = expectedMod !== null && timingSafeEqual(given, expectedMod);
    if (!limited && !timingSafeEqual(given, expected)) {
      return void res.writeHead(401, { "WWW-Authenticate": "Bearer" }).end();
    }
    if (req.method !== "POST") return void res.writeHead(405, { Allow: "POST" }).end();
    try {
      const mcp = build(limited);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on("close", () => void mcp.close());
      await mcp.connect(transport);
      await transport.handleRequest(req, res);
    } catch (err) {
      console.error("[http]", (err as Error).message);
      if (!res.headersSent) res.writeHead(500).end();
    }
  });
  server.listen(port, () => console.error(`[http] ouvindo na porta ${port}`));
  return server;
}
