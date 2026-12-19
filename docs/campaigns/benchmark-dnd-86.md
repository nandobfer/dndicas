# DND-86 · Escolha do motor

## Editor integrado

### Prévia local e persistência

Com Chromium e o binário do MongoDB disponíveis, instalar o emulador S3 fora da aplicação e executar a partir da raiz:

```sh
mkdir -p /tmp/opencode/d86-s3
pnpm --dir /tmp/opencode/d86-s3 add s3rver@3.7.1
NODE_PATH=/tmp/opencode/d86-s3/node_modules node dev/campaign-maps/editor.cjs
```

O roteiro monta CampaignPage, preparação, biblioteca e GlassWindow. O navegador envia o [PNG de 4096²](dnd-86/envio.jpg) pelo formulário. Um servidor HTTP em loopback chama a rota de mapas com NextRequest, o MongoMemoryReplSet grava as versões e o cliente S3 da aplicação envia original e miniatura ao S3rver. O roteiro exige 201 e confere o original byte a byte. Conta do mestre, serviços de presença, auditoria, Pusher e módulos vizinhos são simulados. Não havia prévia Opex publicada; autenticação real, limites do proxy externo e storage remoto continuam sem validação.

Com o mouse, posiciona a origem em (92, 45), ajusta a régua de quatro células de 70 para 61 px e, após informar 1° no painel, arrasta o trilho a 66 células para corrigir a escala até 60 px. Uma segunda requisição renomeia o mapa. O salvamento recebe 409, a recarga preserva o alinhamento e o reenvio grava v3. O roteiro fecha o editor, recarrega o lobby em 1280 × 860 e abre a versão persistida. Verifica igualdade da grade completa após reabrir, aplicar zoom e redimensionar. O maior erro geométrico nas quatro interseções extremas foi inferior a 0,000018 px da imagem. É uma comparação das coordenadas da grade recebida pela camada com as referências conhecidas, sem medição de antialiasing ou precisão manual humana. [Amostras](dnd-86/calibracao.json) · [Reabertura com zoom](dnd-86/reaberto.jpg).

### Fluidez

Chromium, 1366 × 768, DPR 1, zoom contínuo por eventos de roda, 500 ms de aquecimento + 2 s de contagem na camada `objects` do canvas visível e rAF da página. Sem arte externa animada. A camada combinada desenha 100 sprites com máscaras circulares e 50 animações GIF. O roteiro também verifica registro, invalidação e remoção sem mover a câmera. [Dados](dnd-86/editor.json). Em execução concorrente com Vitest, lint e TypeScript, o cenário combinado caiu a 17 desenhos/s e o controle sem canvas a 46 Hz. A tabela registra uma execução separada desses checks.

|Variante|Canvas|Desenhos/s|Página Hz|
|---|---|---:|---:|
|Normal|895 × 535|28,5|28,5|
|Movimento reduzido|895 × 535|37,5|37,5|
|Combinada|895 × 535|46|46|
|Janela sem canvas|nenhum|0|60,5|
|Minimizada|nenhum|0|59,5|

A janela normal ficou abaixo de 30 desenhos/s nessa amostra. A variação entre janelas curtas não permite atribuir ganho de desempenho à adição de máscaras.

[Biblioteca](dnd-86/biblioteca.jpg) · [Editor](dnd-86/editor.jpg) · [Origem](dnd-86/origem.jpg) · [Trilho](dnd-86/trilho.jpg) · [Encaixe](dnd-86/encaixe.jpg) · [Troca](dnd-86/substituir.jpg) · [Conflito](dnd-86/conflito.jpg). Capturas `mapa-*.jpg` em cinco larguras. Pendente conferir em GPU física.

## Laboratório isolado

### Memória de processos no cenário F

`node dev/campaign-maps/bench.mjs --memory` lança um Chromium novo por motor em Linux. No mesmo documento, repete três vezes a carga, o movimento e o descarte. A cada ciclo, lê `/proc/<pid>/smaps_rollup` dos processos browser, renderer e GPU identificados por CDP antes da carga, no primeiro desenho depois de 500 ms de movimento e após descarte, GC via CDP e dois quadros da página. [RSS e PSS por processo em KiB](memoria-dnd-86.json). Série separada da de FPS para evitar interferência da coleta.

|Motor e ciclo|PSS total antes (MiB)|Durante|Após|Renderer durante|GPU durante|
|---|---:|---:|---:|---:|---:|
|Canvas 1|121,1|205,7|204,8|131,6|30,0|
|Canvas 2|204,9|282,2|212,4|204,8|33,4|
|Canvas 3|212,4|209,1|207,9|135,2|29,9|
|Pixi 1|143,0|432,4|180,9|187,2|203,4|
|Pixi 2|180,9|430,3|182,8|184,9|203,7|
|Pixi 3|182,8|431,5|183,3|184,4|205,5|

O RSS conta páginas residentes compartilhadas em cada processo. A soma usa PSS, que distribui essas páginas proporcionalmente. Inclui heap, código, alocações nativas, buffers e texturas residentes em RAM com SwiftShader. O processo GPU também atende à composição da página. A medição não isola VRAM, picos entre amostras ou a memória de cada textura. Os dois motores usam uma fonte 4096², dois quadros 32² e uma superfície 960 × 640; o Pixi cria três texturas de imagem compartilhadas pelos sprites. O Canvas usou menos memória durante o movimento nas três amostras e reteve mais memória após o descarte. Três ciclos não permitem concluir se há vazamento.

**Canvas 2D**: manteve mais de 30 quadros desenhados/s nas três repetições do cenário combinado, com recortes circulares e troca de quadro do GIF. PixiJS 8.23.0 com WebGL teve queda acentuada nas máscaras e no redimensionamento. A grade fina mostrou descontinuidades no Pixi na escala reduzida. Manter Pixi apenas no laboratório. A decisão vale para a carga medida; repetir em GPU física antes de extrapolar para iluminação.

Ubuntu 26.04, AMD EPYC 9355P, Chromium headless 161.0.8219.4, ANGLE Vulkan SwiftShader (software), máquina compartilhada. Houve checagem TypeScript concorrente em parte da série. `pnpm exec playwright install chromium --only-shell` e `node dev/campaign-maps/bench.mjs` com bibliotecas do Chromium disponíveis. Uma página visível por motor/cenário, 960 × 640, um canvas visível, DPR 1 salvo G. Três inicializações, aquecimento de 500 ms, 2 s de movimento por vez. Conta submissões de desenho completas do adaptador e mede rAF da página em paralelo; não mede apresentação no monitor.

|Cenário|Canvas FPS mediano|Pixi FPS mediano|
|---|---:|---:|
|A 2048|36,9|27,3|
|B 4096|39,1|27,5|
|C +100 sprites|38,7|36,2|
|D +50 animados entre os 100|39,8|39,8|
|E 100 máscaras|39,3|15,3|
|F máscaras e GIFs|39,8|5,2|
|G 800/960 × 640, DPR 2|33,8|3,8|
|H descarte e reabertura 4096|39,8|14,9|
|I 5120|41,1|13,7|

[Amostras](amostras-dnd-86.json) · [Canvas](dnd-86/canvas.png) · [Pixi](dnd-86/pixi.png). Mapa procedural RGBA quadrado, grade vetorial a cada 70 px, dois quadros de GIF 32 × 32 compartilhados. 4096² representa 64 MiB de pixels RGBA, além dos buffers de tela e cópias do motor. `before/heap/after`: heap JS em bytes antes, ao final e após descarte e GC via CDP. `first`: até submeter o primeiro desenho incluindo geração da imagem, sem download de biblioteca. `median/p95/max`: intervalos entre desenhos; `draw95`: custo síncrono de submissão, em ms. Sem medição direta de VRAM ou latência física. H repete a carga de B para observar liberação; sem simulação de falha de driver.
