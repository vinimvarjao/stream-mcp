# stream-mcp

**Servidor MCP para o seu agente de IA cuidar da live.** Peça ao Claude (ou a outro cliente MCP)
para mudar o título, trocar as tags, dar timeout em alguém, abrir uma enquete ou criar as transmissões
no YouTube, em português e sem sair do que você está fazendo.

[![CI](https://github.com/vinimvarjao/stream-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/vinimvarjao/stream-mcp/actions/workflows/ci.yml)
[![Licença: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)

[English](README.md) · Português (Brasil)

[Por que eu fiz isso](https://vinimvarjao.forjacorp.com/pt/blog/stream-mcp) ·
[Instalar](#instalar-no-seu-computador) · [YouTube](#youtube-opcional) · [Servidor 24 h](#rodar-num-servidor) ·
[Segurança](SECURITY.md) · [Perguntas](#perguntas-frequentes)

## O que dá para pedir

- "Muda o título da live, agora estou jogando Split Fiction."
- "Troca as tags para `coop`, `ptbr`."
- "Dá timeout de 10 minutos nesse perfil que está mandando spam."
- "O que o chat falou nos últimos 5 minutos?"
- "Abre uma enquete: qual jogo vem depois?"

## O que ele faz

| Área | Ferramentas |
| --- | --- |
| Chat | ler, enviar, anunciar, fixar, apagar, ajustar modos (lento, seguidores, inscritos) |
| Moderação | timeout, ban, desban, lista de banidos, VIPs |
| Canal | título, categoria, tags, enquetes, recompensas de pontos, clipes, shoutout |
| Consulta | estado da live, seguidores, quem está no chat, eventos recentes (follow, sub, bits, raid) |
| YouTube | listar chaves e transmissões, criar e editar transmissões |

São 31 ferramentas da Twitch e 4 do YouTube. Ban, timeout, apagar mensagem e tirar VIP exigem `confirm: true`.

## Instalar no seu computador

Precisa de [Node.js 22+](https://nodejs.org), Git e um cliente MCP, como o [Claude Code](https://claude.com/claude-code).

**1. Crie o app na Twitch.** Em [dev.twitch.tv/console/apps](https://dev.twitch.tv/console/apps)
(a conta precisa de verificação em duas etapas), registre um app do tipo **Confidential** com a URL de
redirecionamento `http://localhost:3000`. Copie o Client ID e gere um Client Secret.

**2. Baixe e autorize.** O último comando pergunta as credenciais, grava o `.env` e abre a Twitch no navegador.
Entre com a conta do canal.

```bash
git clone https://github.com/vinimvarjao/stream-mcp.git
cd stream-mcp
npm ci --ignore-scripts
npm run build
npm run auth
```

**3. Ligue no seu agente.** No Claude Code, dentro da pasta do projeto:

```bash
claude mcp add stream -- node --env-file="$PWD/.env" "$PWD/dist/index.js"
```

Em outros clientes, use o comando `node` com os argumentos `--env-file=/caminho/stream-mcp/.env` e
`/caminho/stream-mcp/dist/index.js`.

**4. Teste.** Peça: "qual é o estado da minha live?".

Neste modo o servidor só roda enquanto o cliente está aberto, e o `read_chat` só vê o que chegou desde então.

## YouTube (opcional)

1. No [Google Cloud Console](https://console.cloud.google.com), crie um projeto, ative a **YouTube Data API v3**
   e crie um cliente OAuth do tipo **App para computador**.
2. **Publique o app** na tela de consentimento. Em modo "teste", o Google expira a autorização em 7 dias.
3. O canal precisa estar com as transmissões ao vivo ativadas no YouTube Studio.
4. Coloque no `.env` e autorize:

```
YOUTUBE_CLIENT_ID=...
YOUTUBE_CLIENT_SECRET=...
YOUTUBE_STREAMS=Default stream key
```

```bash
npm run auth:youtube
```

Com o servidor ligado, quando a live da Twitch abre ele:

- cria uma transmissão **pública** no YouTube, com o mesmo título, para cada chave de `YOUTUBE_STREAMS`
  (para horizontal e vertical juntas, liste as duas: `Vertical,Default stream key`);
- copia mudanças de título para o YouTube (categoria: Just Chatting vira "Pessoas e blogs", o resto vira "Jogos");
- depois que a live fecha, deixa a gravação como **não listada**.

O servidor não envia vídeo: quem transmite é o OBS (ou o programa que você usa).

## Rodar num servidor

Para o chat ficar sendo lido o tempo todo e o YouTube ser criado sozinho, rode o contêiner num servidor com
HTTPS (Coolify, VPS com Caddy etc.). Defina no `.env`:

- `MCP_AUTH_TOKEN`: gere com `openssl rand -hex 32`;
- `TWITCH_REFRESH_TOKEN`: campo `refresh_token` de `~/.twitch-mcp/tokens.json`;
- `YOUTUBE_REFRESH_TOKEN`, se usar YouTube: de `~/.twitch-mcp/youtube-tokens.json`.

```bash
docker build -t stream-mcp .
```

```bash
docker run -d --env-file .env -p 127.0.0.1:8080:8080 -v stream-mcp-data:/data stream-mcp
```

Aponte seu proxy HTTPS para a porta 8080 (`GET /health` responde `ok`) e conecte:

```bash
claude mcp add --transport http stream https://seu-dominio/mcp --header "Authorization: Bearer SEU_TOKEN"
```

Rode **uma única instância**: o token e o buffer do chat não são compartilhados.

## Agente mod (opcional)

Para um agente agir sozinho durante a live:

- `MCP_MOD_TOKEN`: segundo token, que só libera as ferramentas de `MOD_TOOLS` (`src/server.ts`), sem ban nem timeout.
- `AGENT_WEBHOOK_URL`: com a live aberta e novidade no chat, o servidor chama esse endereço a cada
  `AGENT_INTERVAL_MINUTES` (padrão 5). `!jogo` do dono ou de mod antecipa a chamada.

## Funciona bem com

O [Enquadraê](https://github.com/Pdroinho/enquadrae) é um app livre e gratuito que mostra o chat e os alertas por cima do jogo, no Windows e no Linux. Ele mostra o que acontece na live e o stream-mcp age sobre ela.

## Perguntas frequentes

**Substitui um mod humano?** Cobre o operacional e o mod que não pôde aparecer. Ele não fica de olho sozinho:
age quando você pede, ou pelo agente mod opcional, que não bane nem dá timeout.

**É de graça?** O código é livre (GPL-3.0). O agente de IA, o servidor e o domínio são por sua conta;
a API do YouTube tem cota diária.

**Funciona só com o Claude?** É MCP, então serve em clientes que falem MCP por stdio ou HTTP. Eu uso com o Claude.

**Meus dados passam por você?** Não. Você cria os seus apps e roda o seu servidor.

## Limites

- `read_chat` guarda até 500 mensagens, desde que o servidor subiu.
- `update_reward` só edita recompensas criadas por este app.
- Não há ferramenta para termos do AutoMod, anúncios pagos ou latência.

## Desenvolvimento

`npm test` compila e roda os testes com Twitch e YouTube simulados.

## Licença e créditos

[GPL-3.0-or-later](LICENSE). Começou como adaptação de
[twitch-mcp-server](https://github.com/herve80100-commits/twitch-mcp-server) (MIT); veja [NOTICE](NOTICE).
