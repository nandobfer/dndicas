# Operação da colaboração na mesa

Use uma instância Node do D&Dicas e o serviço compartilhado Hocuspocus 4.11.0 (protocolo 1). Confirme `hocuspocus-network` no Compose efetivamente publicado. Mantenha a porta 3011 em loopback. O navegador acessa somente `/ws` no domínio público com TLS. Exemplo de proxy:

```nginx
location = /ws {
    proxy_pass http://127.0.0.1:3011/ws;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Origin $http_origin;
    proxy_set_header Host $host;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
    proxy_buffering off;
}
```

Bloqueie `/internal` e `/health` no proxy público. Limite conexões e novas tentativas por IP na borda e verifique o upgrade 101. O controlador usa `/internal` sem Origin. O serviço limita cada participante a 120 mensagens/s e 64 KiB por mensagem.

Se o proxy filtrar origens, devolva `X-WebSocket-Error: origin-rejected` apenas no 403 gerado pela regra de origem. O diagnóstico trata 403 sem esse sinal como inconclusivo. A autenticação do serviço compartilhado também pode recusar o ingresso sem indicar o motivo específico.

Em **Integrações → Hocuspocus**, configure `http://hocuspocus:1234`, a URL pública `wss://…/ws`, o namespace e a chave pelo cofre. Em desenvolvimento local use `http://127.0.0.1:3011`. Confira a origem de `NEXT_PUBLIC_APP_URL`. Use `dndicas` em produção e `dndicaspreview` nos demais ambientes. A prévia exige `OPEX_PREVIEW=1`, `OPEX_PREVIEW_URL` HTTPS e projeto Compose exclusivo. Provisione base MongoDB e canais independentes por implantação; um documento distinto não separa campanhas gravadas no mesmo banco.

Em produção, confira o projeto Compose `dndicas` e a origem `https://dndicas.com.br`. Sem os marcadores da prévia, qualquer outra combinação na imagem de produção bloqueia o acesso à configuração.

Salve e faça o teste interno e o teste público no card. Se só o segundo falhar, confira certificado, proxy e origem. Para rotacionar, substitua a chave na central e confira a reconexão dos participantes. Não registre tickets, cookies ou valores do cofre. O ingresso vence em 30 s e é consumido uma vez.

**Reversão:** limpe a chave para interromper admissões e encerrar controladores. Confirme o estado oficial por HTTP. Restaure a versão anterior se necessário, preservando as coleções de campanhas, histórico, tokens e desenhos. O documento Yjs será reconstruído na próxima abertura.
