# Névoa de guerra e exploração · DND-97, DND-201

`ambient.manualFog` e `ambient.persistent` são independentes e ausentes equivalem a desligados. A preparação usa a mesma edição e publicação de `ambient` das barreiras. O dono com `campaigns.play` edita a mesa publicada. O curinga do Perfix não concede propriedade. Em **Ver como**, os comandos ficam bloqueados.

## Estado e escrita

- `server/exploration.ts` usa `campaign_scene_explorations` por campanha, cena, asset e vínculo. O valor reservado `shared` representa o grupo. A troca de modo seleciona outro histórico. A publicação da mesma imagem conserva o anterior; uma cópia de cena ganha identidade própria. Saída, remoção e exclusão de cena limpam os documentos e seus fragmentos na transação.
- `campaign_scene_exploration_tiles` contém duas máscaras por origem de 256 × 256 pixels da imagem, compactadas com DEFLATE. A borda parcial mantém o passo de 256. Só a união que acrescenta pixels ou uma remoção efetiva grava a parte. O reinício elimina as partes e avança a geração.
- `explore` usa a percepção dos jogadores, inclusive desconectados, após alteração oficial. `exploreActive` atende publicação e mudanças de vínculo ou controle. Leituras, gestos, percepção provisória do arraste e observação do mestre nunca gravam. Não chame descoberta a partir da montagem de quadros.
- `exploration` aceita `reveal`, `hide` e `reset`. O navegador envia geometria em coordenadas de imagem. O servidor valida papel, versão da publicação e do acesso, carimbo de barreiras, revisão e alvo. O UUID identifica a operação na mesma transação da campanha. Ocultar remove ambas as máscaras da região; uma posição confirmada posterior pode redescobri-la. O reinício é irreversível e exige confirmação na interface.

As contas passam por `officialFog` ([motor](vtt-engine.md#névoa-de-guerra-dnd-201)): grava-se sempre a resposta do TypeScript, e o Rust é conferido com ela. Nunca grave a resposta do Rust direto: uma descoberta errada ficaria no histórico para sempre.

## Entrega privada

`vision.memory` traz escopo opaco, revisão e revisões das partes. `memoryDelta` só omite partes inalteradas no mesmo escopo. Remoções e reinícios trocam o escopo. Mantenha esses dados fora do documento comum, Awareness e Pusher. O escopo não substitui a autorização. No mesmo escopo, um lote de revisão anterior é descartado (`mergeMemory`).

O pedido das lembranças leva `X-Scene`, o andar aberto. O navegador separa dois problemas:

- **Rede, prazo, 408, 429 e 5xx**: a lembrança já autorizada fica na tela, e o pedido se repete.
- **Recusa (outros 4xx)**: o manifesto é conferido antes de pedir fragmentos de novo. As lembranças são cobertas já na primeira recusa, ou com o escopo vencido, e só voltam depois de uma leitura autorizada: se a conferência cair, nada fica à mostra. Uma recusa por mudança no meio da leitura pisca e volta sozinha. Na terceira seguida a mesa pede **uma** sincronização.

Uma resposta de outra apresentação da mesa (`room.presentation`) é descartada.

`GET /api/campaigns/[id]/table/exploration?version=…` devolve o manifesto. Para as máscaras das lembranças, inclua `scope`, `keys` (até 16 origens `x:y` separadas por vírgula) e `scale` (1, 2 ou 4). Apenas o dono informa `as` com um vínculo ativo de jogador. A autorização é revista após a composição. Desde a DND-107 a resposta traz só os pontos lembrados, no alfa do WebP; o navegador escurece e tira a cor da imagem estática do mapa nesses pontos (`remember` em `vision/light-mask.ts`). A lembrança de um mapa em vídeo também usa a imagem estática. Se o bloco foi feito com a miniatura do mapa (DND-192), ele é refeito quando o original chega, com a mesma máscara já autorizada e sem novo pedido, até quatro por quadro. Cada [andar](campaign-floors.md) tem a própria exploração. A camada do Canvas pinta sobre a cobertura opaca com `source-atop`, preservando a visão atual e ocultando entidades fora dela. `draw` devolve os blocos que mudaram, inclusive os que voltaram a ficar cobertos, para a [composição](vtt-engine.md#composição-da-mesa-dnd-203). Nenhuma decisão de acesso usa as lembranças.

Na névoa manual, o toque (DND-106) usa o arraste do dedo no pincel e no retângulo, e vértices com **Concluir** no polígono. O segundo dedo vira pinça: descarta o traço ou o retângulo sem enviar comando e guarda os vértices já postos.

O painel (DND-148) separa **Edição manual** de **Reiniciar exploração**, que é irreversível e pede confirmação.

Para validar, consulte o [laboratório](../../docs/campaigns/validacao-dnd-97.md) e os testes `exploration*` e `fog-tools` das campanhas. Use somente replica set descartável nos testes de escrita.
