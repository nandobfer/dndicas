# Sessões gravadas de campanhas humanas (DND-100)

O mestre inicia a gravação em **Voz e vídeo** no lobby ou pelo indicador da mesa. O aviso é comum a todos. Uma sessão pode começar sem microfone publicado, continuar sem o mestre conectado e atravessar mudanças de cena. A campanha só pode ser arquivada depois da finalização.

## Autoridade e acesso

`src/app/api/campaigns/[id]/recordings/[[...parts]]/route.ts` concentra as operações da coleção, `current`, detalhes, `pause`, `resume`, `markers`, `end`, `visibility`, exclusão de `audio` e `segments/[segmentId]/audio`. Usa `authorizeCall`, JWT de sessão, identidade efetiva e vínculo. Escritas exigem origem da implantação, propriedade da campanha e UUID de operação com revisão. A leitura aceita GET e HEAD sem Origin, como nas requisições de mídia do navegador. A campanha arquivada preserva leitura, restrição de visibilidade e exclusão.

O histórico começa em `owner`. `campaign` autoriza todos os membros ativos, inclusive quem entrar depois. `current` não envia títulos. Os avisos privados do Pusher carregam campanha e revisão; o histórico e a mídia sempre exigem nova autorização no servidor. Sem ferramentas no Agente Opex.

## Persistência, captura e reprodução

- `models/recordings.ts` define as coleções `campaign_recording_sessions`, `campaign_recording_participants`, `campaign_recording_segments` e `campaign_recording_events`. Índice parcial reserva a sessão aberta por implantação e campanha. A revisão, os comandos e o bloqueio do arquivamento usam transações no replica set.
- `server/recordings/reconciliation.ts` compara admissões, vínculo e publicações do SFU, mantendo um Egress por SID de microfone e intervalo. O silêncio não troca o SID. O destino identifica a intenção mesmo quando se perde a resposta. Nunca chamar a limpeza do diagnóstico para uma campanha.
- `server/recordings/recovery.ts` reivindica o trabalho no Mongo, renova a posse e repete operações pendentes. Entradas: recuperação LiveKit na subida e no cron, leitura de `current`, comandos, admissão, revogação, webhook autenticado e temporizador curto. Pausar e encerrar solicitam parada imediata dos Egress conhecidos. O limite de mídia é o horário do comando. Só confirme a pausa depois da parada remota, do corte e da limpeza do staging. Uma faixa inválida vira lacuna; outras falhas de conversão têm até quatro tentativas por faixa. Falhas de limpeza permanecem pendentes.
- Os webhooks de microfone autorizado preservam identidade, sala, SID e hora do provedor (precisão de segundos) para detectar lacunas entre leituras do SFU. A descoberta pelo SFU continua obrigatória para iniciar um Egress.
- O início usa também o lease global `shared:storage_s3`, exclusivo durante a troca de destino. A versão das admissões segue o cálculo da central anterior ao campo de retenção. A entrega revalida perfil, membro e gravação após HEAD e GET do storage; os avisos passam por `authorizedUsers`.
- `livekit/server/audio-processing.ts` valida a origem Ogg/Opus e recodifica o trecho autorizado em AAC/M4A com FFmpeg. O diretório temporário é exclusivo. A aplicação serve apenas segmentos prontos por HTTP privado com Range. A área `campaigns/recordings/` fica fora do proxy público.
- `startedAt`, `endedAt`, intervalos, presença, marcadores e segmentos usam milissegundos absolutos. A posição no player é `at - startedAt`; `duration` soma os intervalos autorizados, sem pausas. O tempo de chegada do cliente serve só à interpolação do contador. A página `/campanhas/[id]/sessoes/[recordingId]` compartilha o layout da campanha.
- Ao encerrar, grava-se `expiresAt = endedAt + days × 86400000`. O prazo bloqueia a leitura mesmo antes da limpeza. `deleting` bloqueia novos pedidos. A limpeza remove objetos temporários, finais e versões, preservando as coleções. Ver [validação e limites](../../docs/campaigns/validacao-dnd-100.md).
