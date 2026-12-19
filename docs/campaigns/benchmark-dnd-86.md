# DND-86 · Escolha do motor

## Editor integrado

`node dev/campaign-maps/editor.cjs` monta CampaignPage, preparação, biblioteca e GlassWindow com API, conta, presença e módulos vizinhos simulados, sem servidor de aplicação. Chromium, 1366 × 768, DPR 1, mapa PNG 4096², zoom contínuo por eventos de roda, 500 ms de aquecimento + 2 s de contagem em `drawImage` do canvas visível e rAF da página. Sem arte externa animada. Na variante combinada o script injeta 100 sprites com máscaras circulares e 50 animações GIF após o desenho da imagem. Uma janela curta por variante; a variação de carga impede interpretar a diferença como ganho causado pelas máscaras. [Dados](dnd-86/editor.json).

|Variante|Canvas|Desenhos/s|Página Hz|
|---|---|---:|---:|
|Normal|895 × 535|38,5|38,5|
|Movimento reduzido|895 × 535|43,5|43,5|
|Combinada|895 × 535|45|45|
|Janela sem canvas|nenhum|0|60,5|
|Minimizada|nenhum|0|60,5|

[Biblioteca](dnd-86/biblioteca.jpg) · [Editor](dnd-86/editor.jpg) · [Origem](dnd-86/origem.jpg) · [Trilho](dnd-86/trilho.jpg) · [Encaixe](dnd-86/encaixe.jpg) · [Troca](dnd-86/substituir.jpg) · [Conflito](dnd-86/conflito.jpg). Capturas `mapa-*.jpg` em cinco larguras. Pendente conferir em GPU física e com contas reais, proxy e storage da prévia.

## Laboratório isolado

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
