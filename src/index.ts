#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "./config.js";
import { TokenManager } from "./auth.js";
import { TwitchClient } from "./twitch.js";
import { EventSubListener } from "./eventsub.js";
import { buildServer, MOD_TOOLS } from "./server.js";
import { serveHttp } from "./http.js";
import { startWatcher } from "./watcher.js";
import { YouTube, loadYouTubeConfig } from "./youtube.js";

const config = loadConfig();
const twitch = new TwitchClient(config, new TokenManager(config));
const listener = new EventSubListener(twitch);
const ytConfig = loadYouTubeConfig();
const yt = ytConfig ? new YouTube(ytConfig) : undefined;

async function main() {
  await twitch.init();
  listener.start();
  // Live da Twitch abriu: cria no YouTube as transmissões das chaves configuradas, com o mesmo título.
  if (yt) {
    listener.onOnline = () =>
      twitch.request("GET", "/channels", { broadcaster_id: twitch.channel.id })
        .then(({ data }) => yt.prepare(data[0]?.title || "Live"))
        .then((r) => console.error("[youtube]", JSON.stringify(r)))
        .catch((err) => console.error("[youtube]", (err as Error).message));
    // Título/categoria mudaram na Twitch: copia para as transmissões do YouTube no ar.
    // shortcut: categoria só distingue Just Chatting (22) do resto (20, Games); mapeamento completo se precisar.
    listener.onChannelUpdate = (e) =>
      yt.updateBroadcast({ title: e.title || undefined, categoryId: e.category_name === "Just Chatting" ? "22" : "20" })
        .catch((err) => console.error("[youtube]", (err as Error).message));
    // Live fechou: o YouTube leva um tempo para encerrar; tenta de novo se ainda não terminou.
    listener.onOffline = () => {
      for (const wait of [90_000, 300_000]) {
        setTimeout(() => yt.unlistEnded()
          .then((ids) => ids.length && console.error("[youtube] VOD não listado:", ids.join(",")))
          .catch((err) => console.error("[youtube]", (err as Error).message)), wait);
      }
    };
  }
  const port = process.env.MCP_HTTP_PORT;
  if (port) {
    // Mensagens enviadas pelo próprio agente não voltam para ele (evita conversa em laço).
    const sentByMod = new Set<string>();
    serveHttp(
      (limited) =>
        buildServer(twitch, listener, limited ? MOD_TOOLS : undefined, limited ? (id) => sentByMod.add(id) : undefined, limited ? undefined : yt),
      Number(port),
      process.env.MCP_AUTH_TOKEN ?? "",
      process.env.MCP_MOD_TOKEN ?? "",
    );
    const hook = process.env.AGENT_WEBHOOK_URL;
    if (hook) startWatcher(twitch, listener, sentByMod, hook, Number(process.env.AGENT_INTERVAL_MINUTES) || 5);
  } else {
    await buildServer(twitch, listener, undefined, undefined, yt).connect(new StdioServerTransport());
  }
  console.error(`[stream-mcp] conectado como ${twitch.me.login} no canal ${twitch.channel.login}`);
}

main().catch((err) => {
  console.error("[stream-mcp]", err.message ?? err);
  process.exit(1);
});
