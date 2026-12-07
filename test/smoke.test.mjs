// Teste local com a Twitch simulada: não usa rede externa nem credenciais reais.
import test from "node:test";
import assert from "node:assert/strict";
import { serveHttp } from "../dist/http.js";
import { buildServer } from "../dist/server.js";
import { TwitchClient } from "../dist/twitch.js";

const realFetch = globalThis.fetch;
const calls = [];
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  if (u.hostname !== "api.twitch.tv") return realFetch(url, init);
  calls.push({ method: init.method, path: u.pathname, query: Object.fromEntries(u.searchParams), body: init.body && JSON.parse(init.body) });
  if (u.pathname === "/helix/users") return Response.json({ data: [{ id: "42", login: "fulano" }] });
  if (u.pathname === "/helix/polls") return Response.json({ data: [{ id: "p", title: "t", status: "ACTIVE", choices: [{ title: "a", votes: 0 }] }] });
  return new Response(null, { status: 204 });
};

const twitch = new TwitchClient({ clientId: "x" }, { getAccessToken: async () => "falso" });
twitch.me = { id: "1", login: "dono", scopes: [] };
twitch.channel = { id: "1", login: "dono" };
const listener = { chat: [], events: [], status: { active: [], failed: [] } };
const TOKEN = "t".repeat(40);

test("MCP por HTTP", async (t) => {
  assert.throws(() => serveHttp(() => {}, 0, "curto"), /32/);
  const server = serveHttp(() => buildServer(twitch, listener), 0, TOKEN);
  t.after(() => server.close());
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const rpc = async (method, params, auth = `Bearer ${TOKEN}`) => {
    const res = await realFetch(`${base}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: auth },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text.match(/^data: (.*)$/m)?.[1] ?? text) : null };
  };
  const call = async (name, args) => (await rpc("tools/call", { name, arguments: args })).json;

  assert.equal((await rpc("tools/list", {}, "Bearer errado")).status, 401);
  assert.equal((await rpc("tools/list", {}, "")).status, 401);
  const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
  assert.equal(init.status, 200);
  const names = (await rpc("tools/list", {})).json.result.tools.map((x) => x.name);
  for (const n of ["read_chat", "unban_user", "add_vip", "pin_chat_message", "create_poll", "create_reward", "list_banned_users"]) assert.ok(names.includes(n), n);
  t.diagnostic(`${names.length} ferramentas`);

  // sem confirm, nada chega à Twitch
  for (const [name, args] of [["timeout_user", { user: "fulano" }], ["ban_user", { user: "fulano" }], ["delete_chat_message", { message_id: "m" }], ["remove_vip", { user: "fulano" }]]) {
    const before = calls.length;
    const res = await call(name, args);
    assert.ok(res.error || res.result.isError, name);
    assert.equal(calls.length, before, `${name} chamou a API sem confirm`);
  }

  await call("add_vip", { user: "Fulano" });
  assert.deepEqual(calls.at(-1), { method: "POST", path: "/helix/channels/vips", query: { broadcaster_id: "1", user_id: "42" }, body: undefined });
  await call("pin_chat_message", { message_id: "m" });
  assert.deepEqual([calls.at(-1).method, calls.at(-1).query], ["PUT", { broadcaster_id: "1", moderator_id: "1", message_id: "m" }]);
  await call("create_poll", { title: "Quem?", choices: ["a", "b"] });
  assert.deepEqual(calls.at(-1).body, { broadcaster_id: "1", title: "Quem?", choices: [{ title: "a" }, { title: "b" }], duration: 180 });
  await call("update_reward", { id: "r", is_enabled: false });
  assert.deepEqual([calls.at(-1).method, calls.at(-1).query.id, calls.at(-1).body], ["PATCH", "r", { is_enabled: false }]);
});

import { MOD_TOOLS } from "../dist/server.js";
import { createWatcher } from "../dist/watcher.js";

test("token do mod só enxerga e executa o que foi liberado", async (t) => {
  const MOD = "m".repeat(40);
  assert.throws(() => serveHttp(() => {}, 0, TOKEN, TOKEN), /diferente/);
  const server = serveHttp((limited) => buildServer(twitch, listener, limited ? MOD_TOOLS : undefined), 0, TOKEN, MOD);
  t.after(() => server.close());
  await new Promise((r) => server.once("listening", r));
  const rpc = async (token, method, params) => {
    const res = await realFetch(`http://127.0.0.1:${server.address().port}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const text = await res.text();
    return JSON.parse(text.match(/^data: (.*)$/m)?.[1] ?? text);
  };
  const names = (await rpc(MOD, "tools/list", {})).result.tools.map((x) => x.name).sort();
  assert.deepEqual(names, [...MOD_TOOLS].sort());
  assert.equal((await rpc(TOKEN, "tools/list", {})).result.tools.length, 31);
  for (const [name, args] of [["ban_user", { user: "fulano", confirm: true }], ["timeout_user", { user: "fulano", confirm: true }], ["delete_chat_message", { message_id: "m", confirm: true }], ["add_vip", { user: "fulano" }], ["create_reward", { title: "x", cost: 1 }]]) {
    const before = calls.length;
    const res = await rpc(MOD, "tools/call", { name, arguments: args });
    assert.ok(res.error || res.result.isError, name);
    assert.equal(calls.length, before, `${name} chegou à Twitch pelo token do mod`);
  }
});

test("vigia só chama o agente com live aberta e novidade", async () => {
  let online = false, fail = false;
  const sent = [];
  const mocked = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith("https://hook.test")) return mocked(url, init);
    sent.push(JSON.parse(init.body));
    return new Response(null, { status: fail ? 500 : 200 });
  };
  const fake = { channel: { id: "1" }, request: async () => ({ data: online ? [{ title: "t", game_name: "g", viewer_count: 2, started_at: "x" }] : [] }) };
  const chat = [], mine = new Set(["do-agente"]);
  const tick = createWatcher(fake, { chat }, mine, "https://hook.test/segredo", 5);
  const msg = (id, text, badges = [], user_login = id) => chat.push({ id, text, badges, user_login, at: new Date(now + chat.length + 1).toISOString() });
  let now = Date.now();
  const step = async (min) => tick((now += min * 60_000));

  assert.equal(await step(5), false); assert.equal(sent.length, 0); // offline
  online = true;
  assert.equal(await step(5), true); assert.equal(sent.at(-1).motivo, "live_comecou");
  assert.equal(await step(5), false); // nada novo
  msg("do-agente", "oi"); msg("bot", "link", [], "streamelements");
  assert.equal(await step(5), false); // próprias mensagens e bots não contam
  now = Date.now() + 60 * 60_000;
  assert.equal(await tick(now), false); // zera o relógio sem novidade
  msg("a", "!jogo Hades");
  assert.equal(await step(2), false); // viewer não antecipa
  msg("dono", "!jogo Hades", ["broadcaster"]);
  assert.equal(await step(0.1), true);
  assert.equal(sent.at(-1).motivo, "comando");
  assert.deepEqual(sent.at(-1).mensagens.map((m) => m.cargo), ["viewer", "dono"]);
  msg("b", "oi");
  fail = true;
  await assert.rejects(step(5), /500/);
  fail = false;
  assert.equal(await step(5), true); // a mensagem não se perde
  assert.deepEqual(sent.at(-1).mensagens.map((m) => m.texto), ["oi"]);
  globalThis.fetch = mocked;
});

import { YouTube } from "../dist/youtube.js";

test("YouTube: cria, liga à chave certa e põe no ar; não duplica nem vaza a chave", async () => {
  process.env.YOUTUBE_REFRESH_TOKEN = "r";
  const log = [];
  let boundBroadcast = null, streamStatus = "inactive";
  const mocked = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "a", expires_in: 3600 });
    if (u.hostname !== "www.googleapis.com") return mocked(url, init);
    const p = u.pathname.replace("/youtube/v3", "");
    log.push([init.method, p, Object.fromEntries(u.searchParams), init.body && JSON.parse(init.body)]);
    if (p === "/liveStreams") return Response.json({ items: [
      { id: "s-h", snippet: { title: "Default stream key" }, status: { streamStatus: "active" }, cdn: { ingestionInfo: { streamName: "SEGREDO" } } },
      { id: "s-v", snippet: { title: "Vertical" }, status: { streamStatus } }] });
    if (p === "/liveBroadcasts" && init.method === "POST") return Response.json({ id: "b1", snippet: { title: "Jogo" } });
    if (p === "/liveBroadcasts") return Response.json({ items: u.searchParams.get("id")
      ? [{ status: { lifeCycleStatus: "ready" } }]
      : u.searchParams.get("broadcastStatus") === "upcoming" && boundBroadcast
        ? [{ id: "b1", snippet: { title: "Jogo" }, status: { privacyStatus: "public", lifeCycleStatus: "ready" }, contentDetails: { boundStreamId: boundBroadcast } }] : [] });
    if (p === "/liveBroadcasts/bind") { boundBroadcast = u.searchParams.get("streamId"); return Response.json({}); }
    return Response.json({});
  };
  const yt = new YouTube({ clientId: "c", clientSecret: "s", tokenFile: "/nao/existe", streams: ["Vertical"] });
  assert.ok(!JSON.stringify(await yt.streams()).includes("SEGREDO"));
  await assert.rejects(yt.createBroadcast("x", "Nao existe"), /não existe/);

  streamStatus = "active";
  const r = await yt.createBroadcast("Jogo", "Vertical");
  assert.equal(r.criada, true);
  const post = log.find((l) => l[0] === "POST" && l[1] === "/liveBroadcasts");
  assert.equal(post[3].status.privacyStatus, "public");
  assert.equal(log.find((l) => l[1] === "/liveBroadcasts/bind")[2].streamId, "s-v");
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(log.some((l) => l[1] === "/liveBroadcasts/transition" && l[2].broadcastStatus === "live"));
  assert.equal((await yt.createBroadcast("Jogo", "Vertical")).criada, false); // já existe: não duplica

  const server = serveHttp((limited) => buildServer(twitch, listener, limited ? MOD_TOOLS : undefined, undefined, limited ? undefined : yt), 0, TOKEN, "m".repeat(40));
  await new Promise((r) => server.once("listening", r));
  const list = async (tk) => {
    const res = await realFetch(`http://127.0.0.1:${server.address().port}/mcp`, { method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${tk}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) });
    const text = await res.text();
    return JSON.parse(text.match(/^data: (.*)$/m)?.[1] ?? text).result.tools.map((x) => x.name);
  };
  assert.ok((await list(TOKEN)).includes("youtube_create_broadcast"));
  assert.ok(!(await list("m".repeat(40))).some((n) => n.startsWith("youtube")));
  server.close();
  globalThis.fetch = mocked;
});

test("YouTube: depois da live, só as públicas e recentes viram não listadas", async () => {
  process.env.YOUTUBE_REFRESH_TOKEN = "r";
  const puts = [];
  const mocked = globalThis.fetch;
  const ago = (h) => new Date(Date.now() - h * 3600_000).toISOString();
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "a", expires_in: 3600 });
    if (u.hostname !== "www.googleapis.com") return mocked(url, init);
    if (init.method === "PUT") { puts.push(JSON.parse(init.body)); return Response.json({}); }
    return Response.json({ items: [
      { id: "novo", snippet: { actualEndTime: ago(0.1) }, status: { privacyStatus: "public" } },
      { id: "velho", snippet: { actualEndTime: ago(30) }, status: { privacyStatus: "public" } },
      { id: "ja", snippet: { actualEndTime: ago(0.1) }, status: { privacyStatus: "unlisted" } }] });
  };
  try {
    const yt = new YouTube({ clientId: "c", clientSecret: "s", tokenFile: "/nao/existe", streams: [] });
    assert.deepEqual(await yt.unlistEnded(), ["novo"]);
    assert.equal(puts[0].status.privacyStatus, "unlisted");
  } finally { globalThis.fetch = mocked; }
});

test("YouTube: edita título/descrição na transmissão e tags/categoria no vídeo, só nas que estão no ar", async () => {
  process.env.YOUTUBE_REFRESH_TOKEN = "r";
  const puts = [];
  const mocked = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "a", expires_in: 3600 });
    if (u.hostname !== "www.googleapis.com") return mocked(url, init);
    const p = u.pathname.replace("/youtube/v3", "");
    if (init.method === "PUT") { puts.push([p, JSON.parse(init.body)]); return Response.json({}); }
    if (p === "/videos") return Response.json({ items: [{ snippet: { title: "t", categoryId: "22", tags: ["a"] } }] });
    if (p === "/liveBroadcasts" && u.searchParams.get("id")) return Response.json({ items: [{ snippet: { title: "velho", description: "d", scheduledStartTime: "x" }, status: { privacyStatus: "public" } }] });
    if (p === "/liveBroadcasts") return Response.json({ items: u.searchParams.get("broadcastStatus") === "active"
      ? [{ id: "ao-vivo", snippet: { title: "t" }, status: { privacyStatus: "public", lifeCycleStatus: "live" }, contentDetails: { boundStreamId: "s" } }]
      : [{ id: "antiga", snippet: { title: "t" }, status: { privacyStatus: "public", lifeCycleStatus: "complete" }, contentDetails: { boundStreamId: "s" } }] });
    return Response.json({});
  };
  try {
    const yt = new YouTube({ clientId: "c", clientSecret: "s", tokenFile: "/nao/existe", streams: [] });
    assert.deepEqual(await yt.updateBroadcast({ title: "Novo", tags: ["x"], categoryId: "20" }), ["ao-vivo"]);
    const b = puts.find((x) => x[0] === "/liveBroadcasts")[1], v = puts.find((x) => x[0] === "/videos")[1];
    assert.equal(b.snippet.title, "Novo");
    assert.equal(b.snippet.description, "d"); // o que não mudou é preservado
    assert.deepEqual([v.snippet.tags, v.snippet.categoryId], [["x"], "20"]);
  } finally { globalThis.fetch = mocked; }
});
