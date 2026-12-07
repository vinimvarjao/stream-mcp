/** VIPs, bloqueios, mensagem fixada, enquetes e recompensas de pontos. */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { TwitchClient } from "./twitch.js";
import { ok, safe, read, write, destructive, confirm } from "./server.js";

const user = z.string().describe("Login do usuário");

export function registerChannelTools(server: McpServer, twitch: TwitchClient): void {
  const own = () => ({ broadcaster_id: twitch.channel.id });
  const mod = () => ({ ...own(), moderator_id: twitch.me.id });
  const tool = <S extends z.ZodRawShape>(
    name: string, description: string, inputSchema: S, annotations: typeof read | typeof write | typeof destructive,
    run: (args: any) => Promise<unknown>,
  ) => server.registerTool(name, { description, inputSchema: inputSchema as z.ZodRawShape, annotations },
    safe(async (args: any) => ok(await run(args))));

  tool("list_vips", "Lista os VIPs do canal.", {}, read,
    async () => (await twitch.request("GET", "/channels/vips", { ...own(), first: 100 })).data.map((v: any) => v.user_login));
  tool("add_vip", "Dá VIP a um usuário.", { user }, write, async (a) => {
    await twitch.request("POST", "/channels/vips", { ...own(), user_id: await twitch.resolveId(a.user) });
    return `${a.user} agora é VIP.`;
  });
  tool("remove_vip", "Remove o VIP de um usuário.", { user, confirm }, destructive, async (a) => {
    await twitch.request("DELETE", "/channels/vips", { ...own(), user_id: await twitch.resolveId(a.user) });
    return `VIP de ${a.user} removido.`;
  });

  tool("list_banned_users", "Banidos e em timeout (expires_at vazio = ban permanente).", {}, read,
    async () => (await twitch.request("GET", "/moderation/banned", { ...own(), first: 100 })).data.map((b: any) => ({
      user: b.user_login, expires_at: b.expires_at, reason: b.reason, by: b.moderator_login,
    })));

  tool("pin_chat_message", "Fixa uma mensagem (ID vem de read_chat ou send_chat_message).",
    { message_id: z.string(), duration_seconds: z.number().int().min(30).max(1800).optional().describe("Sem valor: até o fim da live") },
    write, async (a) => {
      await twitch.request("PUT", "/chat/pins", { ...mod(), message_id: a.message_id, duration_seconds: a.duration_seconds });
      return "Mensagem fixada.";
    });
  tool("unpin_chat_message", "Desafixa uma mensagem.", { message_id: z.string() }, write, async (a) => {
    await twitch.request("DELETE", "/chat/pins", { ...mod(), message_id: a.message_id });
    return "Mensagem desafixada.";
  });

  const poll = (p: any) => ({ id: p.id, title: p.title, status: p.status, choices: p.choices.map((c: any) => ({ title: c.title, votes: c.votes })) });
  tool("create_poll", "Cria uma enquete (só uma ativa por vez).", {
    title: z.string().min(1).max(60),
    choices: z.array(z.string().min(1).max(25)).min(2).max(5),
    duration_seconds: z.number().int().min(15).max(1800).default(180),
  }, write, async (a) => poll((await twitch.request("POST", "/polls", {}, {
    ...own(), title: a.title, choices: a.choices.map((title: string) => ({ title })), duration: a.duration_seconds,
  })).data[0]));
  tool("get_latest_poll", "Enquete mais recente, com votos.", {}, read, async () => {
    const [last] = (await twitch.request("GET", "/polls", { ...own(), first: 1 })).data;
    return last ? poll(last) : "Nenhuma enquete.";
  });
  tool("end_poll", "Encerra a enquete ativa, mantendo o resultado visível.", { id: z.string() }, write,
    async (a) => poll((await twitch.request("PATCH", "/polls", {}, { ...own(), id: a.id, status: "TERMINATED" })).data[0]));

  const reward = (r: any) => ({ id: r.id, title: r.title, cost: r.cost, enabled: r.is_enabled, needs_text: r.is_user_input_required });
  const rewardFields = {
    title: z.string().min(1).max(45).optional(),
    cost: z.number().int().min(1).optional(),
    prompt: z.string().max(200).optional(),
    is_enabled: z.boolean().optional(),
    is_user_input_required: z.boolean().optional(),
  };
  tool("list_rewards", "Recompensas personalizadas. manageable_only mostra as que este app pode editar.",
    { manageable_only: z.boolean().default(false) }, read,
    async (a) => (await twitch.request("GET", "/channel_points/custom_rewards", { ...own(), only_manageable_rewards: a.manageable_only })).data.map(reward));
  tool("create_reward", "Cria uma recompensa de pontos do canal.",
    { ...rewardFields, title: z.string().min(1).max(45), cost: z.number().int().min(1) }, write,
    async (a) => reward((await twitch.request("POST", "/channel_points/custom_rewards", own(), a)).data[0]));
  tool("update_reward", "Edita ou ativa/desativa uma recompensa CRIADA POR ESTE APP.",
    { id: z.string(), ...rewardFields }, write,
    async ({ id, ...body }) => reward((await twitch.request("PATCH", "/channel_points/custom_rewards", { ...own(), id }, body)).data[0]));
}
