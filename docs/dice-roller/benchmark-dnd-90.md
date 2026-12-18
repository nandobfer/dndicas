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
- O Chromium headless reportou falhas de áudio em parte dos MP3 locais. O som é opcional para a física. Volume percebido, sobreposição audível e políticas de reprodução em iframe precisam de validação com saída de áudio. Ficha, HP, Maddox e Owlbear foram cobertos por testes de componentes e contratos, sem sessão real de campanha ou sala Owlbear.
