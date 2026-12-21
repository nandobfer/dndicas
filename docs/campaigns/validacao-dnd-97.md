# DND-97 · Validação da névoa de guerra

Laboratório local em Linux, Chromium do Playwright, três contextos independentes, replica set descartável, S3 simulado e sala Hocuspocus de laboratório. O índice 0 identifica o mestre, 1 o jogador Rui (personagem Lia) e 2 a jogadora Ada. As imagens e gravações usam dados de teste.

## Evidência visual e de rede

- [Mesa do mestre](dnd-97/mesa-0.webm), [Rui](dnd-97/mesa-1.webm) e [Ada](dnd-97/mesa-2.webm). Compare [antes](dnd-97/individual-1.jpg), [após o movimento](dnd-97/movimento-1.jpg) e [Ver como Rui](dnd-97/ver-como.jpg). À esquerda, as áreas visitadas permanecem escuras e sem ocupantes.
- [Pincel do mestre](dnd-97/revelacao-0.jpg), [revelação para Rui](dnd-97/revelacao-1.jpg), [mesma região para Ada](dnd-97/revelacao-2.jpg), [ocultação parcial](dnd-97/ocultacao-1.jpg) e [reinício](dnd-97/reinicio-1.jpg). O manifesto de Ada permaneceu idêntico durante a edição. A consulta de Ada com o escopo de Rui recebeu HTTP 404. A inspeção dos lotes privados recusaria o marcador de luz `SEGREDO-LUZ` nas respostas aos jogadores.
- [Compartilhada](dnd-97/grupo-2.jpg) e [retorno à individual](dnd-97/retorno-2.jpg): Ada perdeu a visão de Lia, recuperando o manifesto anterior. [Recarga de Rui](dnd-97/reentrada-1.jpg): o manifesto permaneceu igual ao da sessão anterior à recarga. [Tráfego e confirmações](dnd-97/video-fog.json).
- [Continuidade com latência](dnd-97/drops.json): 20 solturas, 739 quadros amostrados, nenhum quadro de cobertura intermediária nos pontos verificados. O arraste que retornou à origem e a colisão recusada não alteraram a exploração. O ensaio sem latência não reproduziu a recusa no servidor. Com `--rtt150`, conforme o roteiro DND-113, a recusa e a posição anterior foram confirmadas.
- O teste `exploration-assets` falhou quando o filtro de pixels foi retirado temporariamente: encontrou canais com valores 52, 38 e 42 na região que deveria estar zerada. O filtro foi restaurado.

## Desempenho

Uma execução por combinação sem gravação de vídeo. Os números são amostras, sem estimativa de percentis. ACK mede o intervalo do envio do movimento até a confirmação no WebSocket. FPS mede callbacks de `requestAnimationFrame` durante o arraste. Os arquivos incluem bytes recebidos por conexão, tempos de reconstrução da sala, recortes e requisições HTTP observadas durante o gesto.

| Cena | ACK desligado → ligado | FPS desligado → ligado | Dados |
|---|---:|---:|---|
| 1600 × 1000 | 147 → 269 ms | 50,2 → 52,3 | [sem](dnd-97/common-fog-off.json) · [com](dnd-97/common-fog.json) |
| [Densa](dnd-97/dense-fog.jpg) | 402 → 390 ms | 52,0 → 48,7 | [sem](dnd-97/dense-fog-off.json) · [com](dnd-97/dense-fog.json) |
| [8000 × 4000](dnd-97/large-fog.jpg) | 619 → 490 ms | 43,0 → 33,9 | [sem](dnd-97/large-fog-off.json) · [com](dnd-97/large-fog.json) |

Nenhum arraste dessas seis execuções disparou HTTP de exploração. Cada cena com exploração terminou o primeiro movimento com 16 fragmentos no manifesto de Rui. A cena grande amplia a área da imagem mantendo os observadores concentrados. A queda de FPS no mapa grande e a maior latência da cena comum merecem acompanhamento em séries maiores.

Após a primeira comparação, a máscara passou a reutilizar os fragmentos já pintados até a troca da imagem ou a reconstrução da cobertura. Na [repetição com 8000 × 4000](dnd-97/large-incremental.json), o arraste atingiu 45,5 FPS e a confirmação levou 350 ms. Uma amostra isolada não permite atribuir toda a diferença à otimização.

## Reprodução

Use o ambiente da [DND-96](validacao-dnd-96.md), com `LAB_HOCUS_FILE`, `NODE_PATH` para o `s3rver` e `LD_LIBRARY_PATH` para o Chromium. Defina `DND96_OUT` para um diretório separado por execução.

```sh
node dev/campaign-maps/table.cjs --vision --fog --manual
node dev/campaign-maps/table.cjs --vision --fog --no-video
node dev/campaign-maps/table.cjs --vision --fog-off --no-video
node dev/campaign-maps/table.cjs --vision --fog --drops --rtt150 --no-video
```

Repita as duas execuções de comparação com `--dense` e depois com `--large`. Os testes automatizados ficam em `tests/{backend,frontend}/campaigns/` (`exploration*` e `fog-tools`).

## Rodada 1 · Troca de conta e revogação durante queda de rede

Reprodução: `node dev/campaign-maps/table.cjs --vision --fog --transition --no-video`. O laboratório troca o cookie de Rui pelo de Ada e recarrega a mesma aba, preservando o contexto do Chromium. Atrasa a decodificação em 150 ms e amostra dois pontos do Canvas a cada `requestAnimationFrame` quando a cobertura preta está ausente, ignorando o fundo branco de inicialização.

- [Primeiro quadro de Ada](dnd-97/primeiro.jpg): 1.903 ms desde a navegação até a primeira amostra com terreno na sala direita. A sala de Rui ficou coberta (RGB 6, 8, 17). O lote privado trouxe Ada e 16 recortes, nenhum igual aos recortes anteriores de Rui. O manifesto coincidiu com o da sessão independente de Ada. Uma consulta com o escopo de Rui recebeu 404.
- Com a rede de Ada desligada e o socket fechado, o mestre removeu Ada. Após restaurar a rede, a consulta ao escopo anterior e a recuperação da mesa receberam 404. Em 222 callbacks de animação, nenhum quadro do mapa ficou exposto e nenhum lote de perspectiva chegou. [Tela de acesso revogado](dnd-97/revogado.jpg) · [Tráfego e amostras](dnd-97/transition.json).

## Limites da validação

A gravação usa recarga e mudança de modo. As transições da rodada 1 têm capturas e amostras de tráfego. A medição do primeiro quadro cobre a troca de conta. O laboratório não mediu estabilidade de heap em sessão prolongada, custo separado de cada fase da persistência, bytes HTTP totais nem FPS específico de pan e zoom. A comparação cobre os recortes entregues e o quadro exibido; não foi realizada uma auditoria completa de caches do navegador.
