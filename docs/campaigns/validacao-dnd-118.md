# Validação · DND-118 · Fluidez do jogador na mesa

> Histórico. Desde a DND-152 a luz do jogador é calculada no navegador, e o pool, os workers e a prévia de luz não existem mais. Use o [protocolo da DND-152](validacao-dnd-152.md).

Protocolo para medir o antes e o depois do arraste do jogador (token otimista, caminho incremental e luz fora do processo da sala). A instrumentação entrou no primeiro commit da tarefa, sobre o caminho antigo, para que o "antes" seja medido com os mesmos campos.

## Cenário

Anote para cada medição:

- mapa publicado (largura × altura em pixels) e tamanho da grade;
- número de luzes ativas e de observadores do jogador;
- paredes na região do arraste (sim/não);
- largura, altura e densidade de pixels da janela do jogador e número de canvas da mesa;
- servidor: núcleos disponíveis e `VISION_POOL_SIZE`, se definido.

Use o mesmo cenário nas duas medições. Um número vale só para o cenário anotado.

## Servidor (logs estruturados)

Filtre as linhas `module: "campaign-vision"` da campanha medida:

- `campaign.vision.light`: uma por prévia de luz entregue. Campos: `rasterMs`, `encodeMs`, `queueMs`, `sendMs`, `tiles`, `bytes`, `step`, `pixels`, `mode`.
- `campaign.vision.rebuild`: uma por reconstrução de visão. Campos: `totalMs`, `perspectiveMs`, `objects`, `rasterMs`, `encodeMs`, `queueMs`, `sendMs`, `tiles`, `rendered`, `cached`, `bytes`, `mode`.

Durante um arraste de 5 s com tocha, registre mediana e p95 de `rasterMs + encodeMs`, `bytes` e a quantidade de linhas `light` por segundo. Depois, confira `mode: "worker"`. `mode: "process"` com a linha `campaign.vision.worker-unavailable` indica que o worker não subiu no build e a sala está na reserva no processo.

## Cliente (quadros do canvas)

Meça os quadros que o canvas desenha, não o `requestAnimationFrame` da página:

1. No console da aba do jogador, envolva `CanvasRenderingContext2D.prototype.drawImage` e `clearRect` do canvas da mesa e conte os quadros com intervalo entre chamadas.
2. Meça no mesmo intervalo os quadros da página (`requestAnimationFrame`).
3. Arraste o token com tocha por 5 s, com a aba visível, e registre quadros por segundo do canvas e da página.
4. Registre também o atraso percebido entre o cursor e o token (deve ser zero com o arraste otimista) e se o token para no ponto da parede ao bater nela.

Variantes de controle, na mesma tela: sem tocha (sem prévia de luz), mestre arrastando o mesmo token e jogador sem paredes na região.

## Tabela

| Cenário | Variante | Canvas (qps) | Página (qps) | `light` p95 (ms) | `bytes` mediana | `mode` |
| ------- | -------- | ------------ | ------------ | ---------------- | --------------- | ------ |
| antes   | jogador com tocha | | | | | process |
| depois  | jogador com tocha | | | | | |
| depois  | sem tocha | | | — | — | |
| depois  | mestre | | | — | — | |

## Pendências

- Medição em hardware real com GPU, na prévia do Opex: pendente. Ambiente sem GPU não substitui essa conferência.
- Confirmar no build (Turbopack) que o worker carrega (`mode: "worker"`); a forma `new Worker(new URL("./vision-worker.ts", import.meta.url))` depende da correção posterior à 16.2 (vercel/next.js#93427). Sem o worker, a mesa segue funcionando no processo.
