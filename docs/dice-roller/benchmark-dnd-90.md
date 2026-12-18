# DND-90 · Comparação dos motores de dados 3D

**Escolha: `@lambersond/3d-dice-engine` 0.4.0 com adaptação.** Foi o único a manter simultaneamente os cinco grupos no mesmo mundo e a resolver uma promessa por grupo. Só a notação predeterminada não bastou: na rajada com mudança de tamanho houve faces divergentes. O adaptador verifica a normal da face no repouso, corrige a orientação do corpo e do mesh quando necessário e confere de novo antes do callback. Se isso falhar, vale o número do servidor.

Os três pacotes são MIT. O laboratório em `/dados/laboratorio` carrega os módulos no cliente, sem CDN. O uso normal aquece apenas o Lambersond. Abra uma janela privada diretamente em `/dados/laboratorio?motor=original`, `?motor=lambersond` ou `?motor=iagows` para iniciar somente um motor, sem um pool herdado de outra página.

## Ambiente e reprodução

- Linux x86-64, KVM, 8 vCPUs AMD EPYC 9355P, 31 GiB de RAM compartilhada com outras cargas. Chromium headless 158.0.8127.0 via Playwright, ANGLE Vulkan, **SwiftShader Device (Subzero)**. Renderização por software. Tempos absolutos variaram com a carga do servidor; não extrapolar para uma GPU física.
- Servidor local com assets de `public/`, `rollDice` no Node, adaptadores empacotados isoladamente com esbuild. Página 420 × 260, DPR 1, fundo listrado sob o canvas transparente, som desligado, `baseScale=67`, gravidade 280, força 2, sombras ligadas. As medições não incluem latência de API ou inicialização do Next. A validação adicional de UI usa os componentes React e o CSS do projeto, com o endpoint local chamando `rollDice`.
- Frio: cinco contextos de navegador novos por candidato. Medir do pedido do script específico até o primeiro `requestAnimationFrame` após `initialize`. Manter o último contexto para a série quente; limpar entre lançamentos. Usar só um motor por série, sem o preload do site. O modo Comparar serve para inspeção visual, não para atribuir FPS a um motor.
- Quente: 20 lançamentos por cenário. Usar os mesmos resultados injetando `randomInt` de teste no servidor: d20 → 20; vantagem/desvantagem → 20 e 2; Orientação → vantagem e d4 = 4; 4d6 → 6, 2, 6, 2; d100 → 42. Cronometrar desde `roll()` até o retorno; registrar o primeiro quadro, a maior lacuna entre quadros e `getFaceValue()` de cada corpo. O primeiro ensaio de Orientação no original atingiu o corte de 6,5 s; a série foi reiniciada com teto de 12 s. O ensaio preliminar misto foi substituído nos três motores após a correção de agrupamento.
- Segunda bateria: misto d4, d6, d8, d10, d12, d20, d100 = 4, 2, 8, 2, 12, 2, 42. No par, lançar 20 azul e 3, 6 vermelhos. Na rajada, acrescentar 18/5 com d4 = 4, 1/14 e 42, alternando cores. Intervalos de 100 ms, reduzir de 420 para 340 px durante o movimento. Fotografar o estado 500 ms após a última promessa (teto de espera 12 s). `null` na amostra é **pendente naquele instante**: um grupo anterior pode levar mais tempo que o último. Comparar também a contagem de meshes: 3 no par, 10 na rajada.
- Descarte: 50 ciclos por candidato de inicialização, lançamento, retirada, limpeza, descarte e remoção do container. Coletar `Performance.getMetrics` via CDP após `HeapProfiler.collectGarbage` antes e depois. `TaskDuration` é tempo acumulado de tarefas do processo de renderização, não utilização percentual de CPU. Não se mediu VRAM, tempo de GPU física, consumo em watts ou duração de tarefas individuais via Long Tasks API. Lacunas entre quadros não são medidas de GPU.

## Medições

[Amostras CSV](amostras-dnd-90.csv), separador `;`. Durações em ms, mediana/p95 (posto `ceil(0,95 × n)`). `frames` conta callbacks de quadro durante a janela, não apresentações confirmadas pelo monitor. A primeira bateria mediu os candidatos antes dos ajustes finais de posicionamento e iluminação. O d100 preliminar usava dois d10 (4, 2); o teste final usa o mesh de dezenas (40, 2).

| Cenário | Dice Box 0.0.12 | Lambersond 0.4.0 | Iagows 0.4.1 |
|---|---:|---:|---:|
| Inicialização fria | 693/1919 | 597/784 | 204/302 |
| Primeiro quadro quente, 1d20 | 85/589 | 80/317 | 72/334 |
| Maior lacuna por lançamento, 1d20 | 416/808 | 266/629 | 338/818 |
| FPS mediano em 1d20 | 11,1 | 14,2 | 14,4 |
| 1d20 | 3200/4082 | 3252/4132 | 2904/3757 |
| Vantagem | 3496/4419 | 3410/4803 | 3754/4210 |
| Desvantagem | 3602/4314 | 3464/4099 | 3253/3693 |
| Vantagem + Orientação | 3241/3977 | 3369/4527 | 3271/4197 |
| 4d6 | 3150/4397 | 3064/3857 | 3034/3519 |
| d100 | 3406/5379 | 3318/4594 | 3149/3935 |
| Misto | 3890/4697 | 3883/4909 | 3885/5316 |
| Par com resize (janela de observação) | 3254/4080 | 3544/4792 | 3204/3805 |
| Rajada com resize (janela de observação) | 3994/4615 | 4608/5594 | 4034/4708 |
| Par: 3 corpos preservados | 0/20 | 20/20 | 0/20 |
| Rajada: 10 corpos preservados | 0/20 | 20/20 | 0/20 |

As 555 amostras incluem 15 inícios frios e 540 execuções aquecidas. Nos sete cenários sem concorrência, os três motores devolveram todas as faces esperadas. Com resize, o Lambersond preservou todos os corpos; na janela definida, todas as promessas já tinham resolvido em 13/20 pares e 16/20 rajadas. Nas demais havia grupos pendentes e nenhuma face divergente entre os concluídos. Em uma conferência separada aguardando os cinco callbacks da superfície do site, os cinco resultados conferiram. Os concorrentes terminaram com dois corpos no par e quatro na rajada em todas as repetições. A janela menor nesses casos não significa que concluíram o mesmo trabalho mais rápido.

### Resultado por lançamento concorrente

Cada célula mostra **corretos / divergentes / rejeitados / pendentes**, em 20 repetições. A chave no [CSV](amostras-dnd-90.csv) é `engine;case;sample` mais a posição (contada de 1) no array `faces`. A coleta associa a promessa ao índice de envio, independentemente da ordem de conclusão. As faces são comparadas na ordem física esperada, inclusive mantido antes de descartado. Texto indica rejeição; `null` indica ausência de resposta no corte, sem presumir interrupção definitiva. O CSV original não gravou UUIDs.

| Caso e posição | Oficial → faces esperadas | Dice Box | Lambersond | Iagows |
|---|---|---|---|---|
| `pair` 1 | d20 → `[20]` | 0/0/0/20 | 13/0/0/7 | 0/0/0/20 |
| `pair` 2 | 2d6 → `[3,6]` | 0/20/0/0 | 20/0/0/0 | 0/20/0/0 |
| `burst` 1 | d20 → `[20]` | 0/0/0/20 | 20/0/0/0 | 0/0/0/20 |
| `burst` 2 | 2d6 → `[3,6]` | 0/0/0/20 | 20/0/0/0 | 0/0/0/20 |
| `burst` 3 | vantagem + Orientação → `[18,5,4]` | 0/0/20/0 | 20/0/0/0 | 0/0/20/0 |
| `burst` 4 | desvantagem → `[1,14]` | 0/20/0/0 | 16/0/0/4 | 0/20/0/0 |
| `burst` 5 | d100 → `[40,2]` | 20/0/0/0 | 20/0/0/0 | 20/0/0/0 |
| **Rajadas (100 promessas por motor)** | | **20/20/20/40** | **96/0/0/4** | **20/20/20/40** |

Nas linhas 477 e 537, por exemplo, o terceiro lançamento rejeitou com `Cannot read properties of undefined (reading 'length')` nos dois motores. O quarto resolveu, mas retornou `[11,4]` no Dice Box e `[8,5]` no Iagows. O quinto acertou o 42 nos dois. Contar apenas os corpos ou a última promessa esconderia essas diferenças.

### Tempo de execução gráfica · revisão 1

**GPU física e VRAM: não mensuradas.** Não há dispositivo em `/dev/dri`, `/dev/nvidia*` ou `/dev/dxg` neste host. No Chromium com `--disable-software-rasterizer`, `getContext('webgl2')` retornou `null`. Com ANGLE/SwiftShader, a extensão `EXT_disjoint_timer_query_webgl2` estava disponível. Ela mede a execução dos comandos gráficos no renderizador de software, separadamente de `TaskDuration` e FPS. Isso não estima utilização de uma placa física.

[Resultados dos três motores nos nove cenários](tempo-webgl-swiftshader.csv). Sondagem complementar, uma sequência por cenário e motor, isolados nas mesmas dimensões e com as entradas acima. `20a4` designa Orientação. Cada amostra é uma chamada `renderer.render` delimitada por `beginQuery(TIME_ELAPSED_EXT, query)` e `endQuery`, com leitura assíncrona de `QUERY_RESULT` após `QUERY_RESULT_AVAILABLE`, verificação de `GPU_DISJOINT_EXT` e conversão de ns para ms. A mediana e o p95 são por chamada, não por lançamento. A primeira rolagem pode incluir compilação de shaders. Não misturar essas consultas com as 555 amostras de duração.

| Rajada | Consultas | Mediana / p95 (ms) | Chamadas nos 500 ms seguintes |
|---|---:|---:|---:|
| Dice Box | 85 | 84,3 / 136,8 | 0 |
| Lambersond | 49 | 111,4 / 382,1 | 6 |
| Iagows | 85 | 70,6 / 106,7 | 0 |

Os 500 ms adicionais começam após a coleta da janela de observação. Ainda pode haver grupos pendentes, portanto as seis chamadas não provam atividade em repouso. Os outros motores perderam grupos na rajada; o custo observado não corresponde à mesma quantidade de corpos preservados. Para repetir com aceleração física, verificar primeiro o renderer via `WEBGL_debug_renderer_info`, sem forçar SwiftShader, e registrar separadamente os resultados da placa.

### Descarte

| 50 ciclos | Dice Box | Lambersond | Iagows |
|---|---:|---:|---:|
| Listeners JS antes → depois | 5 → 5 | 5 → 5 | 5 → 5 |
| Nós antes → depois | 359 → 444 | 359 → 625 | 343 → 609 |
| Heap JS, MB decimais | 4,63 → 5,55 | 5,21 → 10,72 | 5,31 → 10,89 |
| Δ TaskDuration (s) | 309,15 | 79,43 | 237,70 |

Não há crescimento de listeners nessa amostra. O aumento de nós e heap impede afirmar ausência de retenção: o ensaio mantém referências ao último adaptador e há callbacks diferidos. As medições de descarte precedem a liberação explícita de materiais e geometrias clonadas. Em produção, o pool limita a duas instâncias ociosas; descarta contextos perdidos e motores desmontados em atividade. No fork, a retirada automática nativa fica desligada: ao resolver o último grupo o loop para; um timer da superfície cuida da permanência. A reutilização não depende de manter um loop ativo.

## Matriz de decisão

| Critério | `@3d-dice/dice-box-threejs` | `@lambersond/3d-dice-engine` | `@iagows/3d-dice-ts` |
|---|---|---|---|
| Estética e física (30%) | Faces nítidas; iluminação satura com a intensidade dos forks | Sombras e textura legíveis com luz ajustada; colisões isoladas entre grupos | Boa legibilidade e personalização por dado |
| Simultaneidade (20%) | Interrompe a rolagem anterior | Grupos independentes, retirada por referência | Pode perder a conclusão anterior ao adicionar |
| Desempenho (15%) | Maior mediana fria | Intermediário a frio | Melhor mediana fria e primeiro quadro do d20 |
| Recursos (15%) | Requer neutralizar listener de resize e liberar renderer | `dispose`, parada por grupo; requer controlar materiais e contexto | `destroy` libera renderer e contexto |
| Transparência/resize (10%) | Canvas alfa e `setDimensions` | Canvas alfa e `setDimensions`; preserva trajetória durante resize | Canvas alfa e `setDimensions` |
| Manutenção (10%) | Exigiria refazer a concorrência | Internals de grupos e geometria encapsulados, versão fixa | Exigiria refazer a concorrência |
| Resultado eliminatório | Reprovado em simultaneidade | Aprovado com correção de faces | Reprovado em simultaneidade |

Na primeira rajada sem adaptação, Dice Box e Iagows ficaram com apenas quatro dos doze meshes; três promessas de cada não tinham resolvido. Lambersond manteve doze e resolveu as cinco, mas houve faces erradas. Nos outros dois, a alternativa seria implementar grupos próprios ou multiplicar contextos WebGL por lançamento. No Lambersond foi suficiente conferir e, se necessário, reorientar a face divergente, depois procurar a posição livre mais próxima para o novo dado. Em áreas saturadas pode faltar espaço para eliminar toda sobreposição. Como só um candidato passou pelos eliminatórios, os pesos não compensam a perda de resultados dos outros dois.

## Verificação visual e limites

![Orientação: os três motores exibem 18, 4 e 3; o total oficial é 21](lab.png)

| Rajada após reduzir a largura | Restam dois lançamentos | Retirada apenas do azul |
|---|---|---|
| ![Dez dados](burst.png) | ![Um d20 e dois d6](two.png) | ![Os mesmos dois d6](one.png) |

[Grade em repouso](standby.png) · [Compacto após replay e clique sob o canvas](compact.png) · [Rolador a 390 px](roller.png)

Casos de d100: [1](roll1.png), [9](roll9.png), [10](roll10.png), [42](roll42.png), [90](roll90.png), [99](roll99.png), [100](roll100.png).

- `physicalNotation` agrupa valores junto com tipos. Sem isso, os parsers juntavam o d10 avulso com a unidade do d100 e deslocavam as faces dos termos intermediários.
- D100 oficial 1, 9, 10, 42, 90, 99 e 100: leituras físicas `[100,1]`, `[100,9]`, `[10,10]`, `[40,2]`, `[90,10]`, `[90,9]`, `[100,10]`. Os materiais imprimem `00` para 100 e `0` para 10 no dado de unidades. O resumo usa o valor oficial.
- O botão sob o canvas recebeu o clique; a perda induzida com `WEBGL_lose_context` durante a rolagem gerou um único fallback numérico e deixou o pool com zero instâncias em uso. O modo Comparar e o replay usaram uma única requisição com sessão de visitante.
- O Chromium headless reportou falhas de áudio em parte dos MP3 locais. O som é opcional para a física. Volume percebido, sobreposição audível e políticas de reprodução em iframe precisam de validação com saída de áudio.

### Consumidores em navegador · revisão 1

Ensaio local com Chromium e WebGL reais (SwiftShader), componentes do worktree empacotados com esbuild e `rollDice` executado no Node. Na segunda execução de cada fluxo, após o canvas aparecer e sumir o indicador de preparação, aguardar dois `requestAnimationFrame`, disparar `WEBGL_lose_context.loseContext()` no canvas do consumidor e verificar o aviso de indisponibilidade 3D. O teste não depende da tela do laboratório.

| Consumidor | Normal | Perda durante a animação |
|---|---|---|
| `CombatActionCard` + `useHeldRoll` | 14 + 3 = **17** | 14 + 3 = **17** |
| `OwlbearDiceTab` em dois iframes | **8** em ambos os históricos e no resumo local | **19** em ambos os históricos e no resumo local |

No Maddox, a resposta de ataque atualizou o card para ataque concluído e dano pendente antes do fim da animação. Nos dois casos, ao aparecer `combat-step-total` com 17, ainda havia um `dice-visual-stage` e nenhum botão “Rolar dano”. Ao aparecer o botão habilitado, havia zero palcos. Usou-se uma mensagem de teste e um endpoint local de ataque, sem alterar uma campanha.

No Owlbear, duas instâncias da aba (Ana e Bia) usaram o hook de histórico e a serialização do projeto. O SDK externo foi substituído por metadados compartilhados pela janela pai e notificações de mudança. A gravação foi observada antes da perda induzida. Os IDs `8cdebcbf-907c-4eba-bf36-874e09d22ef8` (8) e `9ab43c66-ec44-48c9-8038-c641c8876bdb` (19) apareceram nos dois históricos. Ao final: duas requisições, duas escritas e duas entradas distintas.

### Maddox — ataque pela rota real em campanha de teste (rodada 9)

Em Chromium com SwiftShader e Playwright 1.65.1, o `CombatActionCard` recebeu a mensagem de `getGameState` após `submitCombatAction` (Kael, Espada contra Goblin, turno 2 da cena de `tests/backend/maddox/tactical-combat.test.ts`). Um servidor HTTP local encaminhou o corpo `{}` ao handler `POST /api/maddox/campaigns/[id]/game/combat/actions/[actionId]/roll`. O card passou a usar a mensagem de `data.state` da resposta. Cada caso usou uma campanha nova em MongoDB isolado, identidade de teste em `requirePermissionActor` e d20 controlado para garantir acerto.

| Cenário | Ação | `rollId` na resposta e em `combatAction.steps[0].roll` | Total no banco e no card |
|---|---|---|---:|
| [Normal](route-false.png) | `6b256012488e55a5aa97f2d5` | `7200f754-e4c8-4926-b05b-2f388baf403c` | 19 |
| [Perda de WebGL durante o ataque](route-true.png) | `6b25601d488e55a5aa97f2e4` | `f15c357d-0f3e-4ec2-ae65-33c026caeec4` | 20 |

Nos dois casos houve um único POST (200). A releitura por `MaddoxCampaignMessageModel.findById` confirmou ataque `done`, `hit: true` e dano `pending`. Quando o total apareceu, havia um palco e nenhum botão “Rolar dano”; com o botão habilitado, havia zero palcos. No segundo caso, `WEBGL_lose_context.loseContext()` foi chamado após dois quadros sem indicador de espera, e o navegador confirmou o aviso de indisponibilidade do 3D.

**Limite:** a mesa retornou `previa: null`. O ensaio da rodada 9 verificou a gravação pelo handler real, com autenticação simulada.

### Owlbear — SDK oficial em dois clientes, sala local (rodada 10)

Dois contextos independentes do Chromium com SwiftShader carregaram `OwlbearDiceTab` e `@owlbear-rodeo/sdk` 3.1.0 sem substituir o pacote. Cada página hospedou um iframe de outra origem. O host local respondeu ao protocolo `postMessage` do SDK e distribuiu os metadados por duas conexões SSE. O cliente remoto recebeu a mudança por `room.onMetadataChange`; os clientes não compartilhavam janela nem memória. O servidor local usou `rollDice` para sortear cada resultado.

| Origem | `rollId` da resposta e da entrada publicada | Total | Entradas no [histórico de Ana](obr10-0.png) | Entradas no [histórico de Bia](obr10-1.png) |
|---|---|---:|---:|---:|
| Ana, normal | `02673b3b-c477-4beb-ad83-5a3c88098a64` | 2 | 1 | 1 |
| Bia, perda de WebGL durante a animação | `4cb6dd5e-cdaa-411f-9f46-241a1eee91e7` | 14 | 1 | 1 |

Após as duas assinaturas, cada participante clicou em JOGAR uma vez. No segundo lançamento, `WEBGL_lose_context` interrompeu a animação após dois quadros sem indicador de espera. O aviso apareceu e o resumo manteve 14. Ao final, duas requisições de rolagem, duas escritas de metadados e uma ocorrência de cada `history-total-<rollId>` por cliente, com o total da resposta.

Em uma execução preliminar com host e extensão na mesma origem, o SDK excedeu 5 s aguardando confirmação de uma escrita, embora ambos os históricos a exibissem. Na execução acima, com origens separadas, não houve timeout. **Pendente:** confirmar a entrega em uma sala hospedada pelo Owlbear. O servidor de sala e a distribuição de eventos deste ensaio eram locais.
