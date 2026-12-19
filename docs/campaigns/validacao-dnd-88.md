# DND-88 · Validação dos tokens da mesa

## Laboratório local

Em 19/12/2026, o roteiro `node dev/campaign-maps/table.cjs --tokens` executou o cliente da mesa e os handlers da aplicação em loopback. Requer Chromium do Playwright com FFmpeg e `s3rver` disponível no `NODE_PATH` do laboratório. O laboratório usa MongoMemoryReplSet descartável, S3rver local, usuários de teste, autorização Perfix simulada, canais individuais entregues via SSE e auditoria simulada. O mapa e os retratos são dados sintéticos.

| Perspectiva | Verificação |
| --- | --- |
| [Mestre, 1366 × 768](dnd-88/mestre.jpg) | Seis itens: herói de tamanho 2 × 2, pet delegado, dois goblins de instâncias distintas, GIF e marcador tracejado privado. |
| [Jogador A, 1920 × 1080](dnd-88/jogador.jpg) | Zoom independente, anel do responsável e movimento livre com Shift. |
| [Jogador B, 980 × 720](dnd-88/observador.jpg) | Cinco itens públicos. [Prévia antes da soltura](dnd-88/arrasto.jpg) e [gravação da mesa](dnd-88/movimento.webm). |
| [Biblioteca](dnd-88/biblioteca.jpg), [camadas](dnd-88/camadas.jpg) e [propriedades](dnd-88/editor.jpg) | Seleção de outra representação do pet por nome e número de instância, posicionamento pelo Canvas e seleção pela camada. |

O roteiro cria os elementos na preparação, verifica que o jogador ainda vê uma lista vazia e publica. O [resultado sanitizado](dnd-88/resultado.json) contém a posição inicial, a final confirmada após recarga e a contagem de prévias recebidas. O GIF alterna dois tons de cinza. O mestre revoga o movimento do pet durante o arrasto; o teste verifica a posição preservada e a resposta **403** ao repetir o comando. Após ocultar um goblin, a URL anterior da imagem retorna **404** e restam quatro itens públicos. A verificação dos eventos e da leitura pública exclui a nota privada, o nome e o ID do pseudo-token.

Capturas com zoom CSS em [80%](dnd-88/zoom-80.jpg), [100%](dnd-88/zoom-100.jpg), [125%](dnd-88/zoom-125.jpg), [150%](dnd-88/zoom-150.jpg) e [viewport 390 × 844](dnd-88/mobile.jpg). O zoom CSS simula variações de layout. Toque físico, zoom nativo do navegador e medições prolongadas de memória permanecem sem validação manual.

## Testes reproduzíveis

Resultado local: 180 testes passaram nos 28 arquivos selecionados. TypeScript sem erros. O arrasto gerou sete prévias no ensaio registrado, de (385; 455) até (500,98; 555,39) em coordenadas do mundo.

- `pnpm exec vitest run tests/backend/campaigns tests/frontend/campaigns tests/backend/integrations/channel-auth.test.ts --maxWorkers=2 --testTimeout=30000`
- `pnpm exec tsc --noEmit`

`token-geometry.test.ts` cobre `tokenBounds`, `hitTestToken`, `tokensInSelection`, `snapTokenPosition`, `translateTokenGroup`, `resizeToken`, `rotateToken`, `resolveTokenOrder` e `normalizeFraming`. A suíte de integração `tokens.test.ts` exercita comandos reais, revogação, isolamento, conflitos, imagens e histórico. O teste de interação acompanha Shift até a soltura e verifica cancelamento de grupo; os testes de tela e recursos usam happy-dom.

## Prévia integrada

A mesa do Opex informou `previa: null` nesta etapa. A entrega real pelo Pusher/Soketi, as contas reais e o proxy de upload da implantação ainda precisam ser validados nesse ambiente. O laboratório não mede latência de produção.
