# Som da mesa · DND-105

Música, ambiente e efeitos compartilhados na mesa de campanhas humanas. O mestre comanda; cada participante carrega o arquivo por HTTP e toca no próprio aparelho.

## Fronteiras

- O áudio nunca passa por Yjs, Awareness, Pusher ou LiveKit. A sala WebSocket leva comandos e estado; o Pusher leva só um aviso com IDs. `SoundEngine` tem `AudioContext` próprio e não publica faixa na chamada, então as [gravações](campaign-recordings.md) não recebem a música. Caixas de som perto do microfone ainda podem ser captadas.
- Acesso: `campaigns.play` com vínculo ativo em campanha não arquivada. Comandar e administrar a biblioteca exige a propriedade da campanha, inclusive diante de `*`. A simulação de usuário escuta, mas não grava. Não há chave nova no [Perfix](perfix.md).
- O jogador não recebe o título de uma faixa enviada pelo mestre (`ChannelView` sem `title`, exibido como "Faixa escolhida pelo mestre") e só baixa o arquivo enquanto ele está num canal ou por 30 s após um efeito (`audible`). O acesso é conferido antes e depois de abrir o objeto.
- `sound-library/` e `campaigns/` são prefixos privados em `public-proxy.ts`.

## Acervo de fábrica

`sound/library.json` é o índice versionado: 52 faixas com ID estável, duração e SHA-256. O acervo **Sete Mundos** tem 40 músicas em Alta fantasia (8), Masmorras e dragões (6), Reinos, intrigas e guerras (4), Horror gótico (6), Contos de inverno (6), Piratas e grandes navegações (5) e Os horrores das profundezas (5). As 12 ambientações mantêm arquivos, IDs e categorias. As três dificuldades de batalha ficam em Masmorras e dragões; **Situação → Combate** reúne também os confrontos das outras coleções.

O mestre combina tipo, categoria, situação, emoção e intensidade. A busca ignora caixa e acentuação e cruza palavras dos campos e das tags (ex.: `combate gótico`, `exploração natal`). Os últimos três filtros se aplicam às músicas e são limpos ao escolher Ambiente ou uma categoria ambiental. As opções vêm do acervo em `sound/search.ts`; `categories` em `sound/schema.ts` continua sendo o conjunto aceito nos envios da campanha. Filtrar não comanda os canais.

Só os MP3 ficam no storage, em `sound-library/v1/<sha256>.mp3`, uma vez para todas as campanhas. O estado guarda o ID: **não renomeie IDs já publicados**. Os 15 IDs musicais anteriores identificam as substitutas por cenário ou dificuldade. `channelsOf` aplica a duração da gravação atual na leitura e nos comandos, respeitando o fim de uma execução antiga sem repetição. A leitura não grava no banco. Para trocar o arquivo de uma faixa, atualize duração, tamanho e SHA-256 e importe antes de publicar o índice; a versão no endereço invalida o cache.

```sh
pnpm sound:import --source <pasta com os MP3>           # simulação, só leitura
pnpm sound:import --source <pasta com os MP3> --apply   # envia o que falta e confere
```

O script confere todos os arquivos antes de enviar, pula os íntegros e pode ser repetido. Lê as variáveis `S3_*` e não conecta ao Mongo. Confira se o destino impresso é o mesmo da integração **Storage S3**: a configuração no banco vence o `.env`. A imagem de produção não contém `scripts/`, então a importação roda fora do container. Sem ela, o acervo aparece e cada faixa mostra falha ao tocar.

## Estado e comandos

- `campaign_sound_states` tem um documento por campanha. Fica fora de `Campaign` porque `campaign.revision` invalida a projeção da mesa. Cada canal guarda faixa, situação, posição, `startedAt`, repetição, volume e a própria `revision`. A posição sai do relógio do servidor (`positionAt`), sem tráfego periódico; o fim sem repetição é inferido pela duração (`settle`).
- O pedido leva o UUID da operação e a revisão do canal. UUID repetido devolve o estado atual sem aplicar de novo; o mesmo UUID com outro comando e a revisão antiga recebem 409.
- `useCampaignSound` envia pela sala (`sound` → `sound-ack`/`sound-refused`). Sem sala ou sem resposta, repete por HTTP com o **mesmo** UUID. Arrastar o volume mantém um pedido em curso e só o último valor pendente.
- `room.ts` atende o som em fila própria (`queueSound`): não espera nem atrasa luz e visão, e funciona em "Ver como". `announceSound` entrega às salas e avisa pelo Pusher (`campaigns.sound.changed`) todas as contas da campanha: uma conexão na sala não prova que os outros aparelhos da mesma conta receberam. O aviso leva as revisões dos canais, e o cliente só consulta o estado se estiver atrás delas; o efeito repetido é ignorado pelo ID.
- A cada assinatura do canal Pusher, a mesa aberta relê o estado, porque os avisos perdidos na queda não são reenviados.
- Efeitos são eventos com ID. Não entram no estado recuperado e são descartados se não começarem em 3 s.

## HTTP

`/api/campaigns/[id]/sound/[[...path]]` delega a `server/sound/route.ts`.

| Rota | Uso |
|---|---|
| `GET /` | estado conforme o papel |
| `POST /commands` | comando do mestre |
| `GET /files/[id]` | arquivo; acervo com cache privado imutável, campanha com `no-store` |
| `GET`, `POST /tracks` | biblioteca da campanha; envio binário com `?title=&kind=` e `X-Operation` |
| `PATCH`, `DELETE /tracks/[id]` | com `If-Match` |

Envio: MP3, M4A (AAC) ou WAV, conferidos por assinatura e `ffprobe`. OGG fica de fora pelo Safari. Música e ambiente até 30 MB e 15 min, efeito até 10 MB e 30 s, 500 MB e 500 faixas por campanha. `src/proxy.ts` exclui a rota do matcher para não duplicar o corpo. `campaign_sound_tracks` segue `pending → ready → cleanup`. Faixa tocando ou pausada não pode ser excluída nem mudar de tipo; tocar escreve `usedAt` para disputar a mesma escrita com a exclusão.

## Reprodução

- `SoundEngine` (`sound/engine.ts`) baixa a faixa inteira e toca um Blob. Ganho final = volume da mesa × ajuste pessoal × redução por fala. Há dois elementos por canal para a troca suave. A posição só é corrigida acima de 1,5 s de desvio.
- O motor vive em `CampaignTable`, fora da janela: filtrar, minimizar, fechar ou trocar de cena não interrompe. O lobby fica em silêncio e a volta à mesa retoma na posição atual.
- `SoundWindow` abre pelo botão **Som**, com três partes: volume da mesa, **Só para você** e as abas **Acervo**, **Da campanha** e **Efeitos** (só o mestre). Os canais do mestre ficam fixos no topo quando a tela tem altura; os ajustes "Só para você" dele começam recolhidos. O jogador vê apenas o estado dos canais e os próprios volumes, sem abas.
- Som, as janelas da preparação e o [Escudo do Mestre](campaign-shield.md) dividem a tela. `table/window-layer.ts` guarda a ordem dos três grupos: abrir, chamar de novo ou clicar traz a janela, sem fechar a outra. Não há botão solto sobre o mapa: a janela encoberta volta pelo cabeçalho da mesa, por clique na parte visível ou pelo ícone **Mostrar ·** na barra de título da janela da frente (`CoveredWindows`), e a minimizada, pela [barra de janelas](../use-componentes-ui.md) (DND-183). Com o som à frente, o rodapé da janela dele oferece **Mostrar ·** a janela da preparação aberta que está por cima, porque em tela estreita ele a encobre. O ícone da barra de título existe porque, encaixada ou maximizada, a janela cobre até o cabeçalho da mesa: ele traz a que está há mais tempo sem aparecer, e repetir passa por todas as abertas, inclusive as do mesmo grupo. Configurações da chamada e Gravação (`TableWindow` sem `front`) ficam no grupo da preparação e entram na mesma alternância. O atalho e a barra levam o foco ao título da janela (`reveal`), porque o botão some. Janela nova da preparação que não use `PreparationWindow`, como o editor de mapas, precisa de `useWindowLayer`, `showWindow("preparation")`, `useCoverable` e `CoveredWindows` nas ações, todos com o mesmo id, que também vai em `data-window-id`.
- Ajustes pessoais ficam em `localStorage`, por campanha e membro. "Abaixar o som quando alguém falar na chamada" vem ligado.
- `sound/tab.ts` usa Web Locks para uma aba só tocar; a outra oferece **Ouvir nesta aba**.
- Navegador que bloqueia o áudio mostra **Ativar som**; falha de arquivo mostra **Tentar novamente** só no canal afetado.

## Verificação

`sound-rules.test.ts`, `sound.test.ts`, `realtime-room.test.ts`, `sound-engine.test.ts` e `sound-panel.test.tsx`. Roteiro no navegador: `node dev/campaign-maps/table.cjs --sound --no-video`, com `LAB_SOUND_DIR`. Veja [validação e limites](../../docs/campaigns/validacao-dnd-105.md).

No roteiro, uma queda precisa fechar o WebSocket antes de `setOffline`, que sozinho não encerra conexões abertas.

Para medir bloqueio de áudio com Playwright, não use `evaluate` nem `locator` antes da medição: ambos contam como gesto do usuário e liberam o som.
