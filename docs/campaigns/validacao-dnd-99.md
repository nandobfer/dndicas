# DND-99 · Validação de battlemaps

## Laboratório com provedor simulado

Execute `node dev/campaign-maps/table.cjs --battlemaps --no-video` com Playwright/Chromium, bibliotecas de sistema e `s3rver` no `NODE_PATH`. Nesta execução: `LD_LIBRARY_PATH=/tmp/opencode/d91-lab/usr/lib/x86_64-linux-gnu` e `NODE_PATH=/tmp/opencode/node_modules`. O laboratório usa loopback, MongoMemoryReplSet, S3rver, contas de teste e contextos independentes. O provedor de texto devolve uma planta fixa; o de imagem devolve a referência. A leitura visual simulada informa deliberadamente uma única parede deslocada. As outras paredes aparecem como ocorrências sem correspondência.

| Ensaio | Resultado |
| --- | --- |
| [Referência sem grade](dnd-99/original.jpg) e [sobreposição](dnd-99/revisao.jpg) | 40 × 30, 70 px/célula, 1,5 m, salão, três câmaras, duas entradas, 21 paredes e três portas. |
| [Desvio](dnd-99/desvio.jpg) | Parede em x = 1.400 px; sugestão em 1.428 px, diferença de 28 px (0,40 célula). O roteiro aceita e desfaz uma correção e mantém as 21 paredes da referência. |
| [Fechada](dnd-99/bloqueio.jpg) e [aberta](dnd-99/passagem.jpg) | Movimento local de (17,5) até (23,5) em células. A porta 1 bloqueia fechada e permite a travessia aberta. |
| [Aplicação privada](dnd-99/aplicacao.jpg) | O jogador continua recebendo Entrada. Rascunho e arquivo privado devolvem 403. Só a ativação explícita muda a leitura da mesa para Cripta. |
| [Upload](dnd-99/upload.jpg) | A versão calibrada da Fortaleza recebe uma sugestão sobreposta após recarregar o navegador. |

## Ensaios automatizados

`pnpm exec vitest run tests/backend/campaigns/battlemap*.test.ts tests/frontend/campaigns/battlemap-window.test.tsx tests/backend/ai/battlemap-settings.test.ts`.

O ensaio 3:2 usa 1536 × 1024, área útil 1360 × 1020 em (88, 2) e saída 2800 × 2100. A passagem de duas células aceita tokens centralizados de uma ou duas células e rejeita o de três. O teste com upload preserva a grade de 60,3 px, origem (92,45), rotação de 1°. O servidor é exercitado com integrações simuladas, incluindo reserva, repetição, falhas, revogação e histórico da preparação.

## Limites da evidência

O worktree não tinha configuração de IA real. Não houve despacho pago. As capturas validam o editor, a projeção e o comportamento local. Ainda é preciso medir a fidelidade de arte real, falsos positivos e quantidade de correções por modelo. O reforço recompõe traços sobre o fundo e pode deixar detalhes incompatíveis fora das máscaras. Confirme visualmente os vãos e o disfarce das passagens secretas antes de publicar. A verificação do jogador neste laboratório usa as respostas HTTP; o movimento de um jogador real na mesa publicada permanece para validação em prévia conectada.
