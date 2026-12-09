# stream-mcp: let your AI agent run your stream

[![CI](https://github.com/vinimvarjao/stream-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/vinimvarjao/stream-mcp/actions/workflows/ci.yml)
[![Licence: GPL-3.0-or-later](https://img.shields.io/badge/licence-GPL--3.0--or--later-blue.svg)](LICENSE)

**stream-mcp is a free, open-source MCP server for Twitch and YouTube Live.** Ask Claude (or another MCP
client) to change your title and tags, time someone out, open a poll or create your YouTube broadcasts,
in plain language and without leaving your game. English · [Português (Brasil)](README.pt-BR.md)

[Why I built it](https://vinimvarjao.forjacorp.com/en/blog/stream-mcp) ·
[Install](#install-on-your-computer) · [YouTube](#youtube-optional) · [Server](#run-it-on-a-server) ·
[Security](SECURITY.md) · [FAQ](#faq)

> Tool descriptions and server messages are in Brazilian Portuguese. Agents handle that fine and answer
> in whatever language you use.

## What can you ask?

- "Change the stream title, I'm playing Split Fiction now."
- "Replace the tags with `coop` and `english`."
- "Give that spammer a 10 minute timeout."
- "What did chat say in the last 5 minutes?"
- "Start a poll: which game next?"

## What does it do?

| Area | Tools |
| --- | --- |
| Chat | read, send, announce, pin, delete, chat modes (slow, followers, subscribers) |
| Moderation | timeout, ban, unban, banned list, VIPs |
| Channel | title, category, tags, polls, channel point rewards, clips, shoutouts |
| Insight | live status, followers, chatters, recent events (follow, sub, bits, raid) |
| YouTube | list stream keys and broadcasts, create and edit broadcasts |

31 Twitch tools and 4 YouTube tools. Ban, timeout, delete message and remove VIP require `confirm: true`.

## Install on your computer

You need [Node.js 22+](https://nodejs.org), Git and an MCP client such as [Claude Code](https://claude.com/claude-code).

**1. Create a Twitch app.** At [dev.twitch.tv/console/apps](https://dev.twitch.tv/console/apps) (your account
needs two-factor authentication), register a **Confidential** app with the redirect URL `http://localhost:3000`.
Copy the Client ID and generate a Client Secret.

**2. Download and authorise.** The last command asks for the credentials, writes `.env` and opens Twitch in
your browser. Sign in with the channel's account.

```bash
git clone https://github.com/vinimvarjao/stream-mcp.git
cd stream-mcp
npm ci --ignore-scripts
npm run build
npm run auth
```

**3. Connect your agent.** With Claude Code, from the project folder:

```bash
claude mcp add stream -- node --env-file="$PWD/.env" "$PWD/dist/index.js"
```

In other clients, use the command `node` with the arguments `--env-file=/path/stream-mcp/.env` and
`/path/stream-mcp/dist/index.js`.

**4. Try it.** Ask: "what's the status of my stream?"

In this mode the server only runs while your client is open, and `read_chat` only sees messages since then.

## YouTube (optional)

1. In the [Google Cloud Console](https://console.cloud.google.com), create a project, enable the
   **YouTube Data API v3** and create an OAuth client of type **Desktop app**.
2. **Publish the app** on the consent screen. In "testing" mode Google expires the authorisation after 7 days.
3. Live streaming must be enabled for your channel in YouTube Studio.
4. Add to `.env`, then authorise:

```
YOUTUBE_CLIENT_ID=...
YOUTUBE_CLIENT_SECRET=...
YOUTUBE_STREAMS=Default stream key
```

```bash
npm run auth:youtube
```

While the server is running and your Twitch stream starts, it:

- creates a **public** YouTube broadcast with the same title for each key in `YOUTUBE_STREAMS`
  (for horizontal plus vertical, list both: `Vertical,Default stream key`);
- copies title changes to YouTube (Just Chatting maps to "People & Blogs", everything else to "Gaming");
- after the stream ends, sets the recording to **unlisted**.

The server sends no video: OBS (or your streaming software) does that.

## Run it on a server

To keep reading chat all the time and create YouTube broadcasts automatically, run the container on a server
with HTTPS (Coolify, a VPS with Caddy, and so on). Set in `.env`:

- `MCP_AUTH_TOKEN`: generate with `openssl rand -hex 32`;
- `TWITCH_REFRESH_TOKEN`: the `refresh_token` field of `~/.twitch-mcp/tokens.json`;
- `YOUTUBE_REFRESH_TOKEN`, if you use YouTube: from `~/.twitch-mcp/youtube-tokens.json`.

```bash
docker build -t stream-mcp .
```

```bash
docker run -d --env-file .env -p 127.0.0.1:8080:8080 -v stream-mcp-data:/data stream-mcp
```

Point your HTTPS proxy at port 8080 (`GET /health` answers `ok`) and connect:

```bash
claude mcp add --transport http stream https://your-domain/mcp --header "Authorization: Bearer YOUR_TOKEN"
```

Run **a single instance**: the token and the chat buffer are not shared.

## Mod agent (optional)

To let an agent act on its own during a stream:

- `MCP_MOD_TOKEN`: a second token that only unlocks the `MOD_TOOLS` list (`src/server.ts`), with no ban or timeout.
- `AGENT_WEBHOOK_URL`: while live and with new chat activity, the server calls this URL every
  `AGENT_INTERVAL_MINUTES` (default 5). `!jogo` from the owner or a mod triggers it early.

## Works well with

[Enquadraê](https://github.com/Pdroinho/enquadrae) is a free, open-source app that shows your chat and alerts over the game, on Windows and Linux. It shows what is happening on the stream and stream-mcp acts on it.

## FAQ

**Does it replace a human mod?** It covers the chores, and the day your mod can't make it. It doesn't watch on
its own: it acts when you ask, or through the optional mod agent, which cannot ban or time out.

**Is it free?** The code is free software (GPL-3.0). The AI agent, server and domain are on you, and the
YouTube API has a daily quota.

**Does it only work with Claude?** It speaks MCP over stdio or HTTP, so MCP clients can use it. I use Claude.

**Does my data go through you?** No. You create your own apps and run your own server.

## Limits

- `read_chat` keeps up to 500 messages since the server started.
- `update_reward` only edits rewards created by this app.
- No tools for AutoMod terms, paid ads or latency.

## Development

`npm test` builds and runs the tests against a mocked Twitch and YouTube.

## Licence and credits

[GPL-3.0-or-later](LICENSE). It started as an adaptation of
[twitch-mcp-server](https://github.com/herve80100-commits/twitch-mcp-server) (MIT); see [NOTICE](NOTICE).
