# Segurança

O stream-mcp age no seu canal com as suas permissões. Antes de usar, saiba:

- **O chat é entrada não confiável.** Um espectador pode escrever algo que tente convencer o agente a agir.
  Revise as ações pelo seu cliente MCP e não libere aprovação automática para ban, timeout ou apagar mensagem.
- **`confirm: true` não é aprovação humana.** Quem preenche o campo é o agente; o servidor só exige que ele venha.
- **Agente automático usa o `MCP_MOD_TOKEN`**, que não enxerga ban, timeout, apagar mensagem, VIP, recompensas nem YouTube.
  Ele ainda pode enviar mensagens e mudar título, categoria e tags.
- **Modo remoto só com HTTPS.** Os tokens viajam no cabeçalho `Authorization`.
- Nunca publique `.env` nem os arquivos de token. Se vazar, revogue o app na Twitch e no Google.

## Relatar uma falha
Use **Security → Report a vulnerability** neste repositório. Não abra issue pública.
