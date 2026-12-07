#!/usr/bin/env node
/**
 * Autoriza a Twitch uma vez (Authorization Code Flow): abre a página de autorização,
 * recebe o código em http://localhost:<porta> e grava os tokens em TWITCH_TOKEN_FILE.
 */
import http from "node:http";
import crypto from "node:crypto";
import { exec } from "node:child_process";
import fs from "node:fs";
import readline from "node:readline/promises";
import { loadConfig, SCOPES } from "./config.js";
import { exchangeCode, validate, writeTokens } from "./auth.js";

// Pede as credenciais que faltam e grava no .env, preservando o resto do arquivo.
const ask = readline.createInterface({ input: process.stdin, output: process.stdout });
const fields: [string, string][] = [
  ["TWITCH_CLIENT_ID", "Cole o Client ID do seu app da Twitch: "],
  ["TWITCH_CLIENT_SECRET", "Cole o Client Secret: "],
  ["TWITCH_CHANNEL", "Nome do seu canal na Twitch: "],
];
const asked: string[] = [];
for (const [name, question] of fields) {
  if (process.env[name]?.trim()) continue;
  process.env[name] = (await ask.question(question)).trim();
  asked.push(name);
}
ask.close();
if (asked.length) {
  const old = fs.existsSync(".env") ? fs.readFileSync(".env", "utf8").split("\n") : [];
  const kept = old.filter((line) => line && !asked.includes(line.split("=")[0]));
  const added = asked.map((n) => `${n}=${process.env[n]}`);
  fs.writeFileSync(".env", [...kept, ...added].join("\n") + "\n", { mode: 0o600 });
  console.log("Credenciais gravadas em .env");
}

const config = loadConfig();
const redirectUri = `http://localhost:${config.authPort}`;
const state = crypto.randomBytes(16).toString("hex");

const authorizeUrl =
  "https://id.twitch.tv/oauth2/authorize?" +
  new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: SCOPES.join(" "),
    state,
    force_verify: "true",
  });

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", redirectUri);
  const code = url.searchParams.get("code");
  if (!code && !url.searchParams.get("error")) {
    res.writeHead(404).end();
    return;
  }
  const finish = (status: number, text: string) => {
    res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" }).end(text);
    server.close();
  };
  if (url.searchParams.get("state") !== state) return finish(400, "State OAuth inválido.");
  if (!code) return finish(400, `Autorização recusada: ${url.searchParams.get("error_description")}`);
  try {
    const tokens = await exchangeCode(config, code, redirectUri);
    await writeTokens(config, tokens);
    const info = await validate(tokens.access_token);
    console.log(`Conectado como ${info?.login}. Tokens gravados em ${config.tokenFile}`);
    finish(200, "Pronto! Pode fechar esta aba.");
  } catch (err) {
    console.error((err as Error).message);
    finish(500, (err as Error).message);
    process.exitCode = 1;
  }
});

server.listen(config.authPort, () => {
  console.log(`Abra este endereço para autorizar o app:\n\n${authorizeUrl}\n`);
  const opener = process.platform === "win32" ? 'start ""' : process.platform === "darwin" ? "open" : "xdg-open";
  exec(`${opener} "${authorizeUrl}"`, () => {});
});
