# DND-91 · Dados multiplayer sobre o mapa

## Ensaio de 19/12/2026

Três contextos independentes de Chromium 161.0.8219.4 no Linux. Lia (mestre, 1366 × 768) e Rui (jogador, 1920 × 1080) usaram o motor da T07 com WebGL via ANGLE/Vulkan SwiftShader, em software. Ada entrou depois, em 460 × 550, com `getContext` de WebGL desabilitado. O laboratório usa MongoMemoryReplSet e S3rver descartáveis. Identidade, Perfix, auditoria e Pusher são simulados. O Hocuspocus compartilhado recebeu WebSockets reais em loopback no namespace de prévia.

O [registro do ensaio](dnd-91/resultados.json) inclui identificadores, horários, fórmulas e totais recuperados pela API. `stats` segue a ordem Lia, Rui e Ada. `events` conta frames recebidos contendo `dice-result`, inclusive o interceptado antes da entrega ao cliente. `assets` conta requisições de sons e texturas durante a execução, incluindo recargas. O laboratório captura em `faces` os valores lidos dos dados físicos pelo adaptador ao concluir o primeiro par de lançamentos. A instrumentação existe somente no bundle do ensaio.

| Cenário | Verificação |
| --- | --- |
| Composição | [Preparo](dnd-91/preparo.jpg) de 1d20, inclusão e remoção de d6, nova seleção de vantagem e parcelas Força +2 e Proficiência +3. O retorno a Normal também é verificado no teste de componente. |
| Dois autores e câmeras diferentes | Lia usa Jogar e Rui clica no percentil central. [Mestre](dnd-91/mestre.jpg) e [jogador](dnd-91/jogador.jpg) recebem os dois resultados. O roteiro compara os históricos HTTP e as faces físicas nos dois navegadores, incluindo o segundo d20 e o par de dezenas e unidades somado a um d10. O motor representa o zero da unidade por 10 e o 00 por 100. |
| Interação | Arraste da peça, medição e desenho com o mapa acessível. [Resultado](dnd-91/repouso.jpg) e [desenho](dnd-91/desenho.jpg). A movimentação e a medição são verificações visuais; o roteiro não compara as coordenadas finais no banco. |
| Reutilização e limite | Mais dois lançamentos de d8. O identificador do contêiner do motor do jogador se mantém. A seguir, as vinte faces físicas de 20d6 são comparadas com o histórico (`batch`). |
| Queda antes do processamento | O navegador de Rui fecha o primeiro socket sem enviar o d8. A consulta por UUID retorna `entry: null`. Após receber o `roster` no segundo socket, o cliente reenvia automaticamente a operação `f69a03e3-4941-49ab-8347-742e78e853d5`. O bloco `retry` registra as duas tentativas, uma chamada a `rollDice` e um início de animação por navegador. O roteiro confere uma ocorrência no histórico de cada participante. |
| Queda após a gravação | O navegador de Rui intercepta o frame de resultado do d12, fecha o socket e suprime o ack. O roteiro espera a consulta HTTP por operação, verifica uma única ocorrência do `rollId` indicado por `recovered` e confirma a reconexão sem reapresentação. |
| Entrada tardia | Ada abre o [histórico](dnd-91/historico.jpg) sem animações antigas e realiza uma [rolagem sem WebGL](dnd-91/sem-webgl.jpg). |
| Persistência e remoção | Os oito registros permanecem após recarregar, publicar Ponte e excluir a cena ativa. Rui abre o [histórico sem cena](dnd-91/sem-cena.jpg) em modo de leitura. Após remover Ada, o histórico dessa conta responde 404. |

Vídeos: [mestre](dnd-91/mesa-0.webm) · [jogador](dnd-91/mesa-1.webm).

## Reprodução e limites

Na rodada 1, os testes de componente cobrem as duas ordens de chegada de HTTP e `dice-result`, o corte por revisão na admissão, o reenvio automático após nova admissão e a consulta sem cena pelos dois papéis. O ensaio local registrou respostas 404 de tokens e desenhos após a exclusão da cena e de mesa e presença na remoção do participante.

Verificações da implementação inicial:

```sh
pnpm exec tsc --noEmit --pretty false
pnpm exec vitest run --maxWorkers=4 tests/backend/campaigns tests/frontend/campaigns tests/frontend/dice-roller tests/backend/dice tests/owlbear/frontend/owlbear-dice-tab.test.tsx
pnpm exec vitest related --run --maxWorkers=2 src/features/campaigns/server/dice-rolls.ts src/features/campaigns/hooks/useCampaignDice.ts src/features/campaigns/dice/schema.ts src/features/dice-roller/components/global-fab-group.tsx
```

A regressão executou 530 testes em 66 arquivos. A seleção adicional por dependências passou nos 13 arquivos relacionados, com sobreposição entre as duas seleções. Os testes de banco usam um replica set descartável, incluindo disputa de UUID e repetição de transação após o sorteio.

Com as dependências do projeto, Chromium e FFmpeg do Playwright, `s3rver` no `NODE_PATH` e as bibliotecas do Chromium disponíveis, configure `LAB_HOCUS_FILE` para apontar ao arquivo privado do namespace `dndicaspreview`. Execute `node dev/campaign-maps/table.cjs --dice` na raiz. O roteiro usa o serviço local em `127.0.0.1:3011` e substitui as evidências nesta pasta. Não registre credenciais nem frames brutos.

A consulta à mesa do Opex durante a implementação retornou `previa: null`. A configuração legível do nginx consultada não indicou uma rota de prévia para esse serviço. O caminho WSS público, GPU física e toque em aparelho real ficaram sem validação. O ensaio não mede latência de produção.
