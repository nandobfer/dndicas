# DND-99 · Validação de battlemaps

## Arte real e laboratório conectado

Execute `node dev/campaign-maps/table.cjs --battlemaps --no-video` com Playwright/Chromium, `LAB_HOCUS_FILE` apontando ao arquivo privado do namespace de prévia do Hocuspocus, `LD_LIBRARY_PATH=/tmp/opencode/d91-lab/usr/lib/x86_64-linux-gnu` e `NODE_PATH=/tmp/opencode/node_modules`. O laboratório usa loopback, MongoMemoryReplSet, S3rver, contas de teste e contextos independentes. A planta é fixa. O adaptador de imagem reproduz a [arte real](dnd-99/cripta-real.webp) gerada separadamente pela ferramenta nativa de imagem do Codex após indisponibilidade do Antigravity. Escolhemos esse nome e formato WebP (qualidade 96) para repetir o ensaio offline. Prompt enviado ao Codex com a referência de 1536 × 1024:

> Generate one bitmap image using native image generation only, no code. Retexture the input as an orthographic fantasy crypt battlemap. Preserve the exact framing, margins, walls and openings. Thin stone walls, pale worn stone floors, tomb slabs and golden braziers. Keep both west entrances and two central openings clear. Middle chamber has no visible entrance. No grid, text, creatures or perspective. 1536x1024 PNG. Report generated path.

Medição no WebP com `sharp().greyscale().raw()`: nas colunas x=89 e x=768, procurar intervalos contínuos de pelo menos 10 pixels com luminância acima de 125. Coordenadas finais exclusivas. A grade de referência começa em (88,2), com 34 px/célula. A leitura multimodal do laboratório é simulada com a medida do vão central norte; as demais paredes ficam sem correspondência para revisão manual.

| Vão | Planta (y) | Arte (y) | Maior desvio de extremidade |
| --- | --- | --- | --- |
| Oeste norte | 138–206 | 145–201 | 7 px (0,21 célula) |
| Oeste sul | 818–886 | 823–879 | 7 px (0,21 célula) |
| Central norte | 138–206 | 144–201 | 6 px (0,18 célula) |
| Central sul | 818–886 | 823–878 | 8 px (0,24 célula) |

A passagem secreta central ficou coberta. A parede central cruza y=290 na faixa escura x=762–773, próxima do eixo x=768. As divisórias em x=900 aparecem em torno de y=341 e 681, a cerca de 1 px dos eixos 342 e 682.

| Ensaio | Resultado |
| --- | --- |
| [Referência sem grade](dnd-99/original.jpg) e [sobreposição](dnd-99/revisao.jpg) | 40 × 30, 70 px/célula, 1,5 m, salão, três câmaras, duas entradas, 21 paredes e três portas. |
| [Desvio](dnd-99/desvio.jpg) e [correção](dnd-99/correcao.jpg) | O mestre aceita e salva uma correção: vão norte de 68 para 57 px, 1,68 célula. O roteiro relê o grafo aplicado e verifica a largura. A validação testa também a travessia entre linhas de centros de células usando a colisão da mesa. |
| [Fechada](dnd-99/bloqueio.jpg) e [aberta](dnd-99/passagem.jpg) | Movimento local de (17,5) até (23,5) em células. A porta 1 bloqueia fechada e permite a travessia aberta. |
| [Aplicação privada](dnd-99/aplicacao.jpg) | O jogador continua recebendo Entrada. Rascunho e arquivo privado devolvem 403. Só a ativação explícita muda a leitura da mesa para Cripta. |
| Jogador: [fechada](dnd-99/jogador-fechada.jpg) e [aberta](dnd-99/jogador-aberta.jpg) | Em Chromium via Hocuspocus, o jogador arrastou Lia de (1295,350) para (1575,350), usando Shift. A posição confirmada foi (1357,22; 350), antes da parede em x=1400. O jogador clicou na porta e repetiu o arrasto: (1575,00; 350). A projeção continha duas portas e nenhum identificador da terceira, secreta. |
| [Upload](dnd-99/upload.jpg) e [aplicação](dnd-99/upload-aplicado.jpg) | Fortaleza calibrada: parede manual em x=1480 e porta secreta trancada. A detecção simulada sugere uma parede horizontal em y=100 de x=120 a x=600. Após guardar, aprovar, salvar e aplicar à mesma cena, a API confirmou duas paredes, o mesmo ID da manual, a porta integralmente preservada e a mesma grade no rascunho. |

## Ensaios automatizados

`pnpm exec vitest run tests/backend/campaigns/battlemap*.test.ts tests/frontend/campaigns/battlemap-window.test.tsx tests/backend/ai/battlemap-settings.test.ts`.

O ensaio 3:2 usa 1536 × 1024, área útil 1360 × 1020 em (88, 2) e saída 2800 × 2100. A passagem de duas células aceita tokens centralizados de uma ou duas células e rejeita o de três. O teste com upload preserva a grade de 60,3 px, origem (92,45), rotação de 1°. O servidor é exercitado com integrações simuladas, incluindo reserva, repetição, falhas, revogação e histórico da preparação.

## Limites da evidência

Este ensaio mede uma geração real, sem reforço estrutural, com uma correção persistida. Os outros três vãos visíveis mantiveram a largura da planta. A amostra não estima taxas de erro por modelo. A chamada de geração ocorreu fora da central do aplicativo; a leitura multimodal e a planta continuam simuladas. A primeira tentativa de guardar o vão medido identificou que a validação considerava apenas trajetórias por centros de casas. Após incluir trajetórias intermediárias com `sweepToken`, a revisão foi salva e a travessia confirmada pelo jogador na mesa publicada.

## DND-115 · Aprovação manual, sem cotas internas e sem caixas nativas

- A aprovação da revisão não depende mais da conferência por IA: com **Detecção e conferência** desligada, um rascunho com arte pronta (como "Castelo de strahd · v9") pode ser aprovado manualmente, salvo e aplicado sem refazer planta ou arte e sem nova cobrança. A aprovação fica registrada como `manual` ou `ai` (auditoria de `approve`).
- As cotas internas de 24 h (`campaign`/`user`) saíram da configuração, da reserva e da interface; jobs de battlemap também deixaram de contar na cota de mídia. Configurações antigas com esses campos continuam lidas sem perder modelos e instruções.
- As confirmações do fluxo (inclusive "Descartar rascunho" em `BarrierTools`) usam o `ConfirmDialog` do sistema. Ensaios: `tests/backend/campaigns/battlemaps.test.ts`, `tests/backend/ai/battlemap-settings.test.ts`, `tests/frontend/campaigns/battlemap-flow.test.ts`, `tests/frontend/campaigns/battlemap-window.test.tsx`, `tests/frontend/ai/battlemap-tab.test.tsx`.
- Roteiro de Chromium (`dev/campaign-maps/table-battlemaps.cjs`, mesmo comando da seção acima) atualizado para o fluxo atual: "Solicitar planta" (cria e pede a planta), "Aprovar planta", "Gerar arte", "Conferir com IA", "Aprovar revisão", "Salvar mapa" e "Aplicar como preparação privada". Cada confirmação é aceita pelo próprio `alertdialog` Glass e é exigida nas ações que a têm ("Guardar ajustes" e o atalho "Aplicar à cena" não abrem diálogo); qualquer `alert`/`confirm`/`prompt` nativo é recusado e reprova a validação. A fixture ativa planta e conferência (`enabled: true`) e a retomada do upload localiza o card "Fortaleza" pelo nome do botão.
- "Aprovar revisão" e "Aprovar planta" só ficam habilitados depois de a candidata atual aparecer na prévia, com a camada Arte ligada (ou em "Só imagem"). Com a imagem carregada e a camada oculta, o rodapé diz "Ative Arte em Camadas ou selecione Só imagem para aprovar." em vez de pedir para aguardar. Se a leitura da imagem falhar, a prévia retida sai e o aviso "Falha ao abrir. Tentar novamente" fica visível. "Ver aceita" usa a revisão em que a versão aceita mudou.
- Uploads anteriores ao DND-115 editados manualmente (marcados `checked` apenas com a pendência "Confira a geometria editada manualmente") são aprovados e auditados como `manual`; só um resultado real de análise gera `ai`.
- Fora do escopo: `MediaShareDialog` e `CampaignMediaLibrary` ainda usam caixas nativas e não fazem parte do fluxo de Battlemaps.
