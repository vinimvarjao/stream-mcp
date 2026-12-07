/** Ferramentas MCP do YouTube. Só entram quando YOUTUBE_CLIENT_ID e YOUTUBE_CLIENT_SECRET existem. */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { YouTube } from "./youtube.js";
import { ok, safe, read, write } from "./server.js";

export function registerYouTubeTools(server: McpServer, yt: YouTube): void {
  server.registerTool("youtube_list_streams", {
    description: "Chaves de transmissão do YouTube (título, estado). Não mostra a chave.",
    inputSchema: {}, annotations: read,
  }, safe(async () => ok(await yt.streams())));

  server.registerTool("youtube_list_broadcasts", {
    description: "Transmissões do YouTube no ar ou programadas, e a chave a que cada uma está ligada.",
    inputSchema: {}, annotations: read,
  }, safe(async () => ok(await yt.broadcasts())));

  server.registerTool("youtube_create_broadcast", {
    description: "Cria a transmissão do YouTube ligada a uma chave e a põe no ar quando o vídeo chegar. Se a chave já tem transmissão, devolve a existente.",
    inputSchema: {
      title: z.string().min(1).max(100),
      stream: z.string().describe("Título da chave de transmissão no Studio, ex. Vertical"),
      privacy: z.enum(["public", "unlisted", "private"]).optional().describe("Padrão: public"),
    },
    annotations: write,
  }, safe(async (a: any) => ok(await yt.createBroadcast(a.title, a.stream, a.privacy))));

  server.registerTool("youtube_update_broadcast", {
    description: "Edita título, descrição, tags, categoria (id numérico do YouTube, ex. 20 = Games) e privacidade de transmissões do YouTube. Sem ids, vale para as que estão no ar ou prontas.",
    inputSchema: {
      ids: z.array(z.string()).optional().describe("Ids das transmissões; padrão: as no ar ou prontas"),
      title: z.string().min(1).max(100).optional(),
      description: z.string().max(5000).optional(),
      tags: z.array(z.string()).optional(),
      category_id: z.string().optional(),
      privacy: z.enum(["public", "unlisted", "private"]).optional(),
    },
    annotations: write,
  }, safe(async (a: any) => {
    if (a.title === undefined && a.description === undefined && !a.tags && !a.category_id && !a.privacy) throw new Error("Informe ao menos um campo para alterar.");
    return ok({ alteradas: await yt.updateBroadcast({ ...a, categoryId: a.category_id }) });
  }));
}
