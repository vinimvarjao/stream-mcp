/** Lives do YouTube: cria a transmissão pública ligada a cada chave e a coloca no ar quando o vídeo chega. */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const API = "https://www.googleapis.com/youtube/v3";
export const YT_SCOPE = "https://www.googleapis.com/auth/youtube";

export interface YouTubeConfig {
  clientId: string;
  clientSecret: string;
  tokenFile: string;
  /** Títulos das chaves de transmissão (no Studio) que ganham uma live criada junto com a da Twitch. */
  streams: string[];
}

export function loadYouTubeConfig(env = process.env): YouTubeConfig | null {
  if (!env.YOUTUBE_CLIENT_ID || !env.YOUTUBE_CLIENT_SECRET) return null;
  return {
    clientId: env.YOUTUBE_CLIENT_ID,
    clientSecret: env.YOUTUBE_CLIENT_SECRET,
    tokenFile: env.YOUTUBE_TOKEN_FILE ?? path.join(os.homedir(), ".twitch-mcp", "youtube-tokens.json"),
    streams: (env.YOUTUBE_STREAMS ?? "Vertical").split(",").map((s) => s.trim()).filter(Boolean),
  };
}

export async function googleToken(params: Record<string, string>): Promise<{ access_token: string; refresh_token?: string; expires_in: number }> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    signal: AbortSignal.timeout(15_000),
    body: new URLSearchParams(params),
  });
  if (!res.ok) throw new Error(`OAuth Google (${res.status}): ${await res.text()}`);
  return res.json() as any;
}

export class YouTube {
  private access = "";
  private expires = 0;
  private refreshToken = "";

  constructor(readonly config: YouTubeConfig) {}

  private async accessToken(): Promise<string> {
    if (this.access && Date.now() < this.expires - 60_000) return this.access;
    if (!this.refreshToken) {
      try {
        this.refreshToken = JSON.parse(await fs.readFile(this.config.tokenFile, "utf8")).refresh_token;
      } catch {
        this.refreshToken = process.env.YOUTUBE_REFRESH_TOKEN ?? "";
      }
    }
    if (!this.refreshToken) throw new Error("YouTube sem autorização. Rode `npm run auth:youtube` ou defina YOUTUBE_REFRESH_TOKEN.");
    const t = await googleToken({
      client_id: this.config.clientId,
      client_secret: this.config.clientSecret,
      grant_type: "refresh_token",
      refresh_token: this.refreshToken,
    });
    this.access = t.access_token;
    this.expires = Date.now() + t.expires_in * 1000;
    return this.access;
  }

  async api<T = any>(method: string, endpoint: string, query: Record<string, string> = {}, body?: unknown): Promise<T> {
    const res = await fetch(`${API}${endpoint}?${new URLSearchParams(query)}`, {
      method,
      signal: AbortSignal.timeout(20_000),
      headers: { Authorization: `Bearer ${await this.accessToken()}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`YouTube ${endpoint} (${res.status}): ${(await res.text()).slice(0, 300)}`);
    return (res.status === 204 ? null : await res.json()) as T;
  }

  /** Chaves de transmissão. Nunca devolve a chave em si (cdn.ingestionInfo). */
  async streams() {
    const { items } = await this.api("GET", "/liveStreams", { part: "id,snippet,status", mine: "true", maxResults: "50" });
    return (items ?? []).map((s: any) => ({ id: s.id, title: s.snippet.title, status: s.status.streamStatus }));
  }

  async broadcasts() {
    const out: any[] = [];
    for (const broadcastStatus of ["active", "upcoming"]) {
      const { items } = await this.api("GET", "/liveBroadcasts", { part: "id,snippet,status,contentDetails", broadcastStatus, maxResults: "20" });
      for (const b of items ?? []) {
        out.push({ id: b.id, title: b.snippet.title, privacy: b.status.privacyStatus, state: b.status.lifeCycleStatus, stream_id: b.contentDetails.boundStreamId });
      }
    }
    return out;
  }

  /** Cria a transmissão pública, liga à chave e a põe no ar assim que a chave estiver recebendo vídeo. */
  async createBroadcast(title: string, streamTitle: string, privacy = "public") {
    const stream = (await this.streams()).find((s: any) => s.title === streamTitle);
    if (!stream) throw new Error(`Chave de transmissão "${streamTitle}" não existe no YouTube.`);
    const existing = (await this.broadcasts()).find((b) => b.stream_id === stream.id);
    if (existing) return { ...existing, criada: false };
    const b = await this.api("POST", "/liveBroadcasts", { part: "snippet,status,contentDetails" }, {
      snippet: { title: title.slice(0, 100), scheduledStartTime: new Date().toISOString() },
      status: { privacyStatus: privacy, selfDeclaredMadeForKids: false },
      // Sem monitor, a transição para "live" é direta quando o vídeo chega.
      contentDetails: { enableAutoStart: true, enableAutoStop: true, monitorStream: { enableMonitorStream: false } },
    });
    await this.api("POST", "/liveBroadcasts/bind", { id: b.id, part: "id,contentDetails", streamId: stream.id });
    void this.goLive(b.id, stream.id);
    return { id: b.id, title: b.snippet.title, privacy, state: "ready", stream_id: stream.id, criada: true };
  }

  /** Reserva do enableAutoStart: espera até 3 min o vídeo chegar e passa a transmissão para "live". */
  async goLive(broadcastId: string, streamId: string, tries = 18, waitMs = 10_000): Promise<boolean> {
    for (let i = 0; i < tries; i++) {
      try {
        const { items } = await this.api("GET", "/liveStreams", { part: "status", id: streamId });
        if (items?.[0]?.status.streamStatus === "active") {
          const [b] = (await this.api("GET", "/liveBroadcasts", { part: "status", id: broadcastId })).items ?? [];
          if (b?.status.lifeCycleStatus === "live") return true;
          await this.api("POST", "/liveBroadcasts/transition", { broadcastStatus: "live", id: broadcastId, part: "status" });
          return true;
        }
      } catch (err) {
        console.error("[youtube]", (err as Error).message);
      }
      await new Promise((r) => setTimeout(r, waitMs));
    }
    return false;
  }

  /**
   * Edita título, descrição, privacidade (transmissão) e tags/categoria (vídeo, que tem o mesmo id).
   * Sem `ids`, vale para as transmissões no ar ou prontas; devolve os ids alterados.
   */
  async updateBroadcast(a: { ids?: string[]; title?: string; description?: string; tags?: string[]; categoryId?: string; privacy?: string }): Promise<string[]> {
    const ids = a.ids?.length ? a.ids
      : (await this.broadcasts()).filter((b) => ["live", "liveStarting", "testing", "ready"].includes(b.state) && b.stream_id).map((b) => b.id);
    for (const id of ids) {
      if (a.title !== undefined || a.description !== undefined || a.privacy) {
        const [b] = (await this.api("GET", "/liveBroadcasts", { part: "snippet,status", id })).items ?? [];
        if (!b) throw new Error(`Transmissão ${id} não encontrada.`);
        const snippet = { title: a.title?.slice(0, 100) ?? b.snippet.title, description: a.description ?? b.snippet.description, scheduledStartTime: b.snippet.scheduledStartTime };
        const status = { privacyStatus: a.privacy ?? b.status.privacyStatus, selfDeclaredMadeForKids: b.status.selfDeclaredMadeForKids ?? false };
        await this.api("PUT", "/liveBroadcasts", { part: "snippet,status" }, { id, snippet, status });
      }
      if (a.tags || a.categoryId) {
        const [v] = (await this.api("GET", "/videos", { part: "snippet", id })).items ?? [];
        if (!v) throw new Error(`Vídeo ${id} não encontrado.`);
        const snippet = { ...v.snippet, tags: a.tags ?? v.snippet.tags, categoryId: a.categoryId ?? v.snippet.categoryId };
        if (a.title !== undefined) snippet.title = a.title.slice(0, 100);
        if (a.description !== undefined) snippet.description = a.description;
        await this.api("PUT", "/videos", { part: "snippet" }, { id, snippet });
      }
    }
    return ids;
  }

  /** Depois da live, a gravação (VOD) fica "não listada": só a live é pública. */
  async unlistEnded(sinceMs = 3 * 3600_000): Promise<string[]> {
    const { items } = await this.api("GET", "/liveBroadcasts", { part: "id,snippet,status", broadcastStatus: "completed", maxResults: "10" });
    const out: string[] = [];
    for (const b of items ?? []) {
      const end = Date.parse(b.snippet.actualEndTime ?? "");
      if (b.status.privacyStatus !== "public" || !(Date.now() - end < sinceMs)) continue;
      await this.api("PUT", "/liveBroadcasts", { part: "id,status" }, { id: b.id, status: { privacyStatus: "unlisted", selfDeclaredMadeForKids: false } });
      out.push(b.id);
    }
    return out;
  }

  /** Cria uma live para cada chave configurada (chamado quando a live da Twitch abre). */
  async prepare(title: string) {
    const out: unknown[] = [];
    for (const name of this.config.streams) {
      try {
        out.push(await this.createBroadcast(title, name));
      } catch (err) {
        out.push({ stream: name, erro: (err as Error).message });
        console.error("[youtube]", (err as Error).message);
      }
    }
    return out;
  }
}
