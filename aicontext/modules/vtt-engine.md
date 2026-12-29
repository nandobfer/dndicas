# Motor da mesa: Meridiano (DND-190, DND-192)

Primeira entrega da migração do motor da mesa para Rust (épico DND-189): grade, encaixe, régua e trajetória. A DND-192 acrescentou o planejamento de regiões de mapas grandes. O TypeScript continua inteiro, como referência e como caminho de recuperação. O motor só calcula: autorização, persistência e resultados oficiais seguem no servidor, e nenhum comando ou gesto leva qual motor foi usado. Quem está no Rust e quem está no clássico jogam juntos.

## Onde fica

| Lugar | Papel |
|---|---|
| `engine/crates/meridiano-core` | Matemática em `f64`, compilável para nativo e WASM |
| `engine/crates/meridiano-wasm` | Interface numérica com o navegador, sem JSON |
| `src/features/vtt-engine` | Contrato, carregador, adaptador, escolha do motor, preferências e amostras. Não conhece Campanhas |
| `src/features/campaigns/engine` | `classic.ts` (as funções da mesa pelo mesmo contrato), `measurement.ts` (`TableEngine`, um por mesa), `map.ts` (`MapEngine`, abertura de mapas), `telemetry.ts` (contagem dos gestos) e `map-telemetry.ts` (contagem das aberturas) |
| `hooks/useTableEngine.ts` · `components/table/EngineDiagnostics.tsx` | Ciclo de vida na mesa e janela **Diagnóstico** |

## Capacidades e escolha

`grid`, `measurement` e `map` têm preferência, estado e falha independentes. A preferência (`dndicas:vtt-engine`) fica só no aparelho:

- **Automático** (padrão): Rust quando pronto, clássico enquanto carrega ou depois de falha.
- **Clássico**: nunca usa Rust. Com todos os recursos assim, nada é baixado.
- **Rust**: pede o carregamento ao ser escolhido.

Regras do `EngineRuntime`:

- O download começa na primeira medição, ao refinar um mapa grande ou pelo Diagnóstico. Fora isso, abrir a mesa, o lobby ou a Preparação não baixa nada, e medição recebida de outra pessoa também não. O marcador sob o ponteiro usa `engine.hover`, que aproveita o Rust pronto sem pedir carregamento.
- O motor da grade e da régua é fixado no início do gesto (`gestureCapabilities`). O mapa segue a câmera e fica de fora: medir não inicia trabalho de mapa, e a falha de um não mexe no outro. Troca de preferência e fim de carregamento valem no gesto seguinte.
- Falha durante o gesto refaz a mesma conta no clássico, na hora, com os mesmos pontos. O recurso fica em falha até **Tentar novamente**: não há nova tentativa automática.
- O clássico também guarda o acumulado por vértice: mover a ponta custa um trecho, e refazer depois de uma falha custa uma passagem.
- Sair da mesa solta o núcleo. Um carregamento que termine depois é ignorado.

Livre, Shift, mapa sem grade no encaixe e valor não finito vão direto à função clássica. Cone, raio, linha e quadrado usam só o encaixe do motor. A régua auxiliar do arraste de tokens e as demais ferramentas continuam em TypeScript.

## Mapas grandes (`map`)

O motor recebe tamanho do mapa, câmera, tela e densidade, e devolve o nível de resolução e as regiões, com as visíveis primeiro, do centro para fora. **Nenhum pixel entra no WASM**: baixar, decodificar e recortar continuam com o navegador. A referência é `maps/regions.ts`; o carregamento está em [Mapas](campaign-maps.md).

- **Automático**: por etapas a partir de `LARGE_MAP` (2 milhões de pixels), com o Rust se estiver pronto e o TypeScript enquanto não estiver. Abaixo disso, caminho direto.
- **Clássico**: sempre o caminho direto, com a imagem inteira.
- **Rust**: por etapas em qualquer tamanho. Vídeo fica sempre no fluxo próprio.

A preferência é lida ao abrir e vale até o mapa fechar (`runtime.use` e `runtime.kind` recebem a fixada). Se o Rust fica pronto durante o refinamento, o plano é refeito nele, mesmo com a câmera parada; as regiões prontas continuam valendo. Na mesa, `MapEngineContext` entrega o `MapEngine` do `TableEngine`, também para a Preparação aberta sobre ela. Fora da mesa vale `standaloneMaps`, que solta o núcleo quando o último mapa fecha.

## Equivalência

`tests/fixtures/vtt-engine/geometry.json` guarda as respostas do TypeScript e é conferido, com igualdade exata, em três lugares: TypeScript (`equivalence.test.ts`), Rust nativo (`meridiano-core/tests/vectors.rs`) e binário real (`wasm.test.ts`). O seno e o cosseno da rotação são calculados pelo chamador, para não depender da biblioteca matemática de cada alvo.

`map.json`, ao lado, faz o mesmo com as regiões (`map-equivalence.test.ts`, `meridiano-core/tests/map.rs` e `wasm.test.ts`).

Regrave com `pnpm engine:vectors` **só ao acrescentar casos**. Um valor existente que mude é regressão.

## Binário e distribuição

`pnpm engine:build` gera `public/engine/manifest.json` e `meridiano.<hash>.wasm`, fora do git. O manifesto é lido sem cache; o binário muda de nome com o conteúdo. O carregador usa `withBasePath`, confere versão do contrato, funções e uma conta curta de cada capacidade. No `Dockerfile`, um estágio Rust compila antes do `next build`; no CI, o job **Motor da mesa (Rust)** testa o núcleo, compila e confere o binário, e o deploy espera por ele.

Sem o binário (desenvolvimento local comum), a mesa funciona no clássico e o Diagnóstico informa que o motor não está disponível.

## Diagnóstico

Botão **Diagnóstico** no cabeçalho, ao lado de Qualidade, para mestre e jogador. Não exige permissão nova: mostra só dados técnicos do próprio aparelho.

- Os quadros vêm do `onDraw` do Canvas, que aceita vários ouvintes. O vídeo de fundo não conta.
- A amostra só corre enquanto a régua muda. Repouso e aba oculta a encerram, sem temporizador pendente.
- FPS vem do intervalo entre quadros desenhados; o tempo de desenho é outro valor. Pausa é intervalo acima de 100 ms com quadro pedido.
- Cada mudança da régua vale **um** quadro: o primeiro que pinta a prévia dela (`preview` liga a prévia à mudança, `paint` consome). Mudança é a ponta andar ou um vértice entrar ou sair (F, Backspace, Desfazer); sem mover a ponta, ela não herda o motor do encaixe anterior. Prévia republicada com os mesmos pontos e o ponteiro parado (pinça, soltar o dedo, trajetória cheia) não é mudança. Ping, cursor ou qualquer outro redesenho fica fora da amostra e do intervalo.
- O quadro entra no grupo do motor que **trabalhou** naquele movimento, e não do escolhido. Com Livre, Shift ou mapa sem grade, o encaixe não conta. Sem nenhuma conta de motor (área com encaixe Livre), vai para "Sem operação de motor".
- Percentis usam uma janela limitada de observações; o pior valor e as contagens cobrem a amostra toda.
- Os dois motores nunca rodam juntos. Para comparar, meça, troque o motor e repita.
- Memória: heap do JavaScript (só onde o navegador informa) e memória linear reservada pelo WASM. Nenhuma é a RAM do aparelho. A leitura é refeita quando o núcleo entra ou sai.

### Mapas

Uma linha por lugar (mesa ou Preparação) e por caminho (direto, TypeScript, Rust). Cada abertura conta uma vez, no motor que planejou por último; zoom e regiões novas não abrem outra. O tempo com a página oculta não entra. Falha do original com a miniatura na tela aparece em Falhas na hora, mas não encerra a abertura: se a nova tentativa der certo, ela conclui e guarda os tempos desde o início. Até lá, o painel mostra **Aguardando nova tentativa** no lugar de **Abrindo…**. O pico soma as regiões guardadas e reservadas pela mesa: a imagem decodificada pelo navegador e a placa de vídeo ficam fora. `mapUsage` é uma contagem por página e zera junto com **Zerar amostra**.

## Telemetria

**Nada de `engine.grid` nem de `engine.map` é publicado.** Com o transporte do navegador em uso, o processo já ocupa as 1.629 séries permitidas, como `budget.test.ts` confere. Tentativas, conclusões (`finished`), conclusões no clássico de gestos abertos no Rust (`recovered`), cancelamentos, falhas e voltas ao clássico são contados por gesto em `EngineUsage` e aparecem só no Diagnóstico. A conclusão é do motor que respondeu pelos **pontos finais**: se a ferramenta soltou antes de o Canvas medi-los, `end` faz essa conta. Por isso o Prognóstico ainda não tem dados desta entrega. Publicar exige abrir espaço na cota ([telemetry.md](telemetry.md)); os contadores saem dali.

## Como estender

1. Acrescente a capacidade em `contracts.ts`, no fim da lista: a ordem é o código no binário. Repita em `scripts/engine/build-wasm.mjs`.
2. Matemática em `meridiano-core`, exportação em `meridiano-wasm`, adaptador em `wasm-adapter.ts`, com a verificação curta.
3. Referência clássica e vetores novos antes de ligar na mesa.
4. Mudou a assinatura ou o sentido de uma função existente: suba a versão do contrato nos dois lados.

Validação e roteiro: [grade e régua](../../docs/campaigns/validacao-dnd-190.md) · [mapas](../../docs/campaigns/validacao-dnd-192.md)
