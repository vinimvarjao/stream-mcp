#!/usr/bin/env node
/** Autoriza o YouTube uma vez (loopback em http://localhost:<porta>) e grava o refresh token. */
import http from "node:http";
import crypto from "node:crypto";
import { exec } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { googleToken, loadYouTubeConfig, YT_SCOPE } from "./youtube.js";

const config = loadYouTubeConfig();
if (!config) throw new Error("Defina YOUTUBE_CLIENT_ID e YOUTUBE_CLIENT_SECRET (.env).");
const port = Number(process.env.YOUTUBE_AUTH_PORT ?? 3000);
const redirect = `http://localhost:${port}`;
const state = crypto.randomBytes(16).toString("hex");
const url = "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({
  client_id: config.clientId, redirect_uri: redirect, response_type: "code", scope: YT_SCOPE,
  access_type: "offline", prompt: "consent", state,
});

const server = http.createServer(async (req, res) => {
  const q = new URL(req.url ?? "/", redirect).searchParams;
  if (!q.get("code") && !q.get("error")) return void res.writeHead(404).end();
  const done = (status: number, text: string) => {
    res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" }).end(text);
    server.close();
  };
  // Aba velha (de outra execução) não encerra a espera: só esta execução vale.
  if (q.get("state") !== state) return void res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" }).end("State inválido: use o link mais recente do terminal.");
  try {
    if (!q.get("code")) throw new Error(`Autorização recusada: ${q.get("error")}`);
    const t = await googleToken({
      client_id: config.clientId, client_secret: config.clientSecret, code: q.get("code")!,
      grant_type: "authorization_code", redirect_uri: redirect,
    });
    if (!t.refresh_token) throw new Error("O Google não devolveu refresh token; revogue o acesso do app e tente de novo.");
    await fs.mkdir(path.dirname(config.tokenFile), { recursive: true });
    await fs.writeFile(config.tokenFile, JSON.stringify({ refresh_token: t.refresh_token }), { mode: 0o600 });
    console.log(`Autorizado. Refresh token em ${config.tokenFile}`);
    done(200, "Pronto! Pode fechar esta aba.");
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
    done(500, (err as Error).message);
  }
});
server.listen(port, () => {
  console.log(`Abra para autorizar:\n\n${url}\n`);
  exec(`xdg-open "${url}"`, () => {});
});
