# Validação · DND-152 · Luz e visão no navegador do jogador

## O que mudou

- O navegador do jogador calcula luz, sombra, visão e cobertura a cada quadro. A sala não gera nem envia mais máscaras.
- A visão acompanha o token durante o arraste. O terreno explorado só é gravado ao soltar.
- Paredes, portas secretas e luzes ocultas vão ao navegador do jogador. O dono aceitou essa exposição em 23/12/2026, e a proteção fica para outra tarefa. Tokens, desenhos, portas acionáveis e notas continuam filtrados no servidor.

O contrato está em [Iluminação e visão](../../aicontext/modules/campaign-vision.md).

## Custo do cálculo

Medido em 23/12/2026 no Node, com a máquina em uso, sem o tempo de desenho no Canvas. Área de 1920 × 1080 pixels do mapa, 60 posições seguidas de um token com luz e visão. Tempos em milissegundos, mediana e p95.

| Cena | Geometria | Um ponto a cada 2 px | Um ponto a cada 4 px |
|---|---|---|---|
| 20 paredes, 2 luzes, 1 observador | 0,1 / 0,4 | 30 / 45 | 7 / 17 |
| 200 paredes, 8 luzes, 1 observador | 0,2 / 2,8 | 48 / 201 | 15 / 103 |
| 600 paredes, 16 luzes, 4 observadores | 0,3 / 0,7 | 72 / 95 | 29 / 49 |

É o pior caso, com a tela inteira refeita a cada quadro. Na mesa, só os blocos alcançados pela fonte em movimento são refeitos. Quando um quadro passa de 8 ms, o seguinte calcula menos pontos, até um a cada 16 px. Em cenas pesadas, a sombra fica menos nítida durante o arraste e volta ao normal ao parar.

Estes números não medem fluidez no Canvas. Ela está nas medidas do navegador, abaixo.

## Conferência no navegador

Feita em 23/12/2026 com `dev/campaign-maps/table-player-light.cjs`: Chromium real, com mestre, Rui e Ada em navegadores separados, sala Hocuspocus própria e MongoDB descartável. O roteiro mede o próprio Canvas: rótulo do token e pixels iluminados do mapa.

```bash
node dev/campaign-maps/table.cjs --player-light --no-video            # normal
node dev/campaign-maps/table.cjs --player-light --rtt150 --no-video   # rede com 150 ms de ida e volta
node dev/campaign-maps/table.cjs --player-light --dense --no-video    # 200 paredes e 8 luzes com alcance
node dev/campaign-maps/table.cjs --player-light --phone --no-video    # Rui no celular, com toque e CPU 4× mais lenta
LAB_VIDEO_FILE=mapa.webm node dev/campaign-maps/table.cjs --player-light --map-video --no-video   # WebM de 1600 × 1000
```

| Cenário | Resultado | Variações |
|---|---|---|
| 1. Arrastar o próprio token com tocha | Luz e token juntos em todos os quadros; a mesa não é coberta | todas |
| 2. Rede lenta | Igual ao anterior; só portas e tokens revelados esperam a rede | 150 ms |
| 3. Cursor através da parede | O token para na parede nas duas telas, nada atrás dela é iluminado, e ele segue ao contorná-la | todas |
| 4. Entrar na área de um NPC e voltar sem soltar | O NPC aparece e some; posição e exploração gravadas não mudam | todas, menos celular |
| 5. Outra pessoa arrasta a tocha | Token e luz juntos em todos os quadros na tela de quem observa | todas |
| 6. Abrir uma porta durante o arraste | A mesa não é coberta, e o que já aparecia continua visível | todas, menos celular |
| 7. Grupo com tocha oculta | A luz acompanha o grupo; nome e id do token oculto não chegam aos jogadores | todas, menos celular |
| 8. Soltar e arrastar de novo | Nenhum quadro volta à posição antiga | todas, menos celular |
| Mestre solta só a tocha oculta fora do centro da casa | A luz assume a posição encaixada na grade até 350 ms depois da gravação | todas, menos celular |
| Fechar a porta com o token do outro lado | O token volta à posição gravada nas duas telas, e o NPC atrás da porta some | todas, menos celular |

Mudar uma parede ou porta encerra o arraste em curso, como antes desta tarefa.

### Fluidez

Intervalo entre quadros do Canvas durante o arraste, em milissegundos: mediana / p95. Mapa de 1600 × 1000, tela de 1920 × 1080.

| Variação | Quem arrasta | Quem observa |
|---|---|---|
| Normal | 33 / 67 | 24 / 100 |
| Rede com 150 ms | 25 / 39 | 20 / 74 |
| 200 paredes e 8 luzes | 43 / 109 | 29 / 87 |
| Mapa em vídeo | 26 / 39 | 20 / 103 |
| Celular simulado | 106 / 136 | 29 / 505 |

A máquina não tem GPU disponível para o Chromium e estava com carga acima da capacidade (16 em 8 núcleos), com três navegadores abertos. Os valores servem para comparar variações, não para prever um aparelho real.

No perfil do celular simulado, o cálculo da luz e a cópia dos pixels somaram cerca de 5 ms por quadro. 84% do tempo ficou em código nativo do navegador, que inclui o desenho sem GPU.

A distância entre o centro da luz e o token chegou a 11 px do mapa. Ela inclui o erro da medida: o centro é estimado pela borda da luz, que muda com as cores do mapa.

**Falta conferir a fluidez em um celular de verdade.** Os cenários 4, 6, 7 e 8 não foram repetidos no celular simulado.

Medidas completas e imagens: [dnd-152](./dnd-152/).
