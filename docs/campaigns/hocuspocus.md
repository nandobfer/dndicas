# Operação da colaboração na mesa

Use uma instância Node do D&Dicas e o serviço compartilhado Hocuspocus 4.11.0 (protocolo 1). Confirme `hocuspocus-network` no Compose efetivamente publicado. Mantenha a porta 3011 em loopback. O navegador acessa somente `/ws` no domínio público com TLS.

## Proxy WSS e recusa de origem

Instale os dois arquivos de `deploy/nginx/` em `/etc/nginx/snippets/`. Inclua `hocuspocus-http.conf` uma vez no contexto `http` e `hocuspocus-server.conf` no `server` TLS **dedicado ao D&Dicas** (o bloco padrão devolve 404). Preserve certificado, limites por IP e as demais políticas do host. Não aplique o bloco padrão a outros consumidores do serviço compartilhado.

```nginx
# Em http:
include /etc/nginx/snippets/hocuspocus-http.conf;
# Dentro do server TLS dedicado:
include /etc/nginx/snippets/hocuspocus-server.conf;
```

Crie `hocuspocus-origins.map` ao lado do `nginx.conf` principal. Para cada origem ativa, insira uma linha `https://dominio 0;` usando a origem exata da implantação. Inclua as duas origens HTTPS reservadas pelo Opex e remova cada entrada ao despublicar. Não use curingas. Valide com `nginx -t` antes da recarga autorizada.

Bloqueie `/internal` e `/health` no proxy público. Limite conexões e novas tentativas por IP na borda e verifique o upgrade 101. O controlador usa `/internal` sem Origin. O serviço limita cada participante a 120 mensagens/s e 64 KiB por mensagem.

O nginx recusa por padrão origens ausentes ou fora da lista e emite `X-WebSocket-Error: origin-rejected` no próprio 403. Preserve o cabeçalho na borda e desative o cache de `/ws`. O proxy oculta o mesmo cabeçalho vindo do upstream. A validação de origem por ingresso permanece no serviço compartilhado. Um 403 sem sinal ou uma recusa genérica do serviço continua inconclusivo.

Execute `python3 dev/campaign-maps/check-wss.py` para testar os arquivos em nginx temporário com TLS local e o Hocuspocus já ativo na porta 3011. Após a publicação, execute `python3 dev/campaign-maps/check-wss.py --public HOST_WSS ORIGEM_A ORIGEM_B` com o domínio sem esquema e as duas origens HTTPS sem barra final. Exija 101 para ambas, 403 sinalizado para origens recusadas e 404 para as rotas privadas. O ensaio termina no upgrade. Para validar o card, retire temporariamente apenas a origem de uma prévia descartável da lista, confirme “Origem recusada” e restaure a entrada antes de testar ingresso, presença e gestos nas duas prévias.

## Configuração administrativa

Em **Integrações → Hocuspocus**, configure `http://hocuspocus:1234`, a URL pública `wss://…/ws`, o namespace e a chave pelo cofre. Em desenvolvimento local use `http://127.0.0.1:3011`. Confira a origem de `NEXT_PUBLIC_APP_URL`. Use `dndicas` em produção e `dndicaspreview` nos demais ambientes. A prévia exige `OPEX_PREVIEW=1`, `OPEX_PREVIEW_URL` HTTPS e projeto Compose exclusivo. Provisione base MongoDB e canais independentes por implantação; um documento distinto não separa campanhas gravadas no mesmo banco.

Em produção, confira **dentro do container** `COMPOSE_PROJECT_NAME=dndicas` e `NEXT_PUBLIC_APP_URL=https://dndicas.com.br`. O CI atualiza a imagem e executa o Compose da pasta de deploy (`/home/dndicas/docker-compose.yaml` por padrão). Alterações no YAML do repositório precisam ser aplicadas também nessa pasta. O serviço deve repassar `COMPOSE_PROJECT_NAME` em `environment` e participar da rede externa `hocuspocus-network`. Sem identidade confirmada, a lista continua acessível e o Hocuspocus fica sem configuração ou status visíveis até corrigir a implantação.

Salve e faça o teste interno e o teste público no card. Se só o segundo falhar, confira certificado, proxy e origem. Para rotacionar, substitua a chave na central e confira a reconexão dos participantes. Não registre tickets, cookies ou valores do cofre. O ingresso vence em 30 s e é consumido uma vez.

**Reversão:** limpe a chave para interromper admissões e encerrar controladores. Confirme o estado oficial por HTTP. Restaure a versão anterior se necessário, preservando as coleções de campanhas, histórico, tokens e desenhos. O documento Yjs será reconstruído na próxima abertura.
