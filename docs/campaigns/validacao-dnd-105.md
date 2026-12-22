# DND-105 · Validação do som da mesa

Em 22/12/2026, três contextos Chromium (mestre e jogadores A e B) abriram a mesma campanha sintética. O servidor usou MongoMemoryReplSet, S3rver com os 27 MP3 do acervo e um Hocuspocus descartável em loopback. Identidade, Perfix, auditoria e Pusher foram simulados. O nível de áudio foi medido na saída de cada `AudioContext`.

## Critérios conferidos

1. Busca "ruinas" sem acento, música e ambiente tocando juntos nos três navegadores.
2. B, sem gesto na página, teve o áudio bloqueado pelo navegador e ouviu depois de **Ativar som**.
3. Pausar, retomar e mudar o volume da música não interrompeu o ambiente.
4. Filtrar e fechar a janela não interrompeu o som.
5. A silenciou os canais só para si; B continuou ouvindo. O ajuste voltou após recarregar.
6. A faixa enviada pelo mestre tocou para os jogadores sem revelar o nome. O efeito disparou uma vez em cada navegador e não repetiu após recarregar.
7. Trocar a cena manteve o som, e o comando seguinte funcionou na sala nova.
8. Duas abas do mesmo jogador: uma toca, a outra assume com **Ouvir nesta aba** e devolve ao fechar.
9. O lobby ficou em silêncio e a volta à mesa abriu a janela em 390×844.
10. Queda da sala de B, com o WebSocket fechado de fato, sem rede e sem avisos: a música em repetição deu a volta e o ambiente ficou pausado. Enquanto isso, o mestre mudou o volume da música e disparou um efeito. B foi readmitido na sala sem recarregar, manteve a posição e o volume do ambiente, seguiu na posição certa da música, recebeu o volume novo e não tocou o efeito perdido.
11. A mesma conta em dois aparelhos, um na sala e outro só com o aviso (WebSocket recusado): os dois tocaram o efeito uma vez e receberam a pausa e a retomada.
12. Com Som e Preparação abertas, em 1366×768 e em 390×844, a Preparação encobriu os canais e o atalho **Mostrar · Som da mesa** os trouxe de volta. Em 390×844, o som encobriu a Preparação e o botão dela; **Mostrar · Preparação**, dentro da janela do som, a trouxe à frente, também quando minimizada e com a lista rolada até o fim. As trocas foram feitas com cliques reais nos dois sentidos, sem fechar a outra janela.
13. Com o editor de um mapa aberto sobre a Preparação, em 390×844, o atalho do som anunciou **Mostrar · Mapa** e foi o editor que veio à frente. Pelo teclado, com Tab e Enter, o foco foi do atalho para o título da Preparação, e o Tab seguinte continuou nela.

| Medida | Valor |
|---|---:|
| Entrada: diferença musica (ms) | 237 |
| Entrada: diferença ambiente (ms) | 225 |
| Retomada: diferença musica (ms) | 252 |
| Recarga: diferença musica (ms) | 348 |
| Queda da sala: tempo até a nova leitura (s) | 6 |
| Queda da sala: variação da posição pausada (ms) | 0 |
| Queda da sala: desvio da música em repetição (ms) | 7 |
| Queda da sala: volume da música antes e depois (%) | 5 → 10 |
| Queda da sala: volume do ambiente antes e depois (%) | 60 → 60 |
| Queda da sala: efeitos repetidos | 0 |
| Reconexão: diferença musica (ms) | 179 |
| Reconexão: diferença ambiente (ms) | 134 |
| Mensagens de som em 5 s tocando | 0 |
| Maior mensagem da sala (caracteres) | 763 |

As diferenças são entre os três navegadores na mesma máquina, com margem de medição das consultas do Playwright. O limite do roteiro é 1.500 ms.

| Tela | Captura |
|---|---|
| Mestre | [canais](dnd-105/mestre.jpg) · [busca](dnd-105/acervo-busca.jpg) · [lista rolada](dnd-105/acervo-rolado.jpg) · [campanha](dnd-105/campanha.jpg) · [efeitos](dnd-105/efeitos.jpg) · [som atrás da Preparação](dnd-105/som-atras-computador.jpg) · [som atrás, celular](dnd-105/som-atras-celular.jpg) · [som à frente](dnd-105/som-a-frente-computador.jpg) · [som à frente, celular](dnd-105/som-a-frente-celular.jpg) · [som à frente, lista rolada](dnd-105/som-a-frente-acervo.jpg) · [som à frente do mapa](dnd-105/som-a-frente-mapa.jpg) · [foco na Preparação](dnd-105/foco-na-preparacao.jpg) |
| Jogador | [janela](dnd-105/jogador.jpg) · [bloqueado](dnd-105/bloqueado.jpg) · [outra aba](dnd-105/outra-aba.jpg) · [celular](dnd-105/celular.jpg) |

## Importação

Em 22/12/2026, com autorização do dono, `pnpm sound:import --apply` enviou as 27 faixas ao bucket `dndicas`. Uma nova simulação releu os objetos: 27 íntegras, 0 ausentes, 0 divergentes.

- **Destino:** endpoint, bucket e região do `.env` do repositório são iguais aos da integração **Storage S3** no banco que ele usa e às variáveis do contêiner de produção. O banco de produção é outro e não foi consultado: se a integração tiver sido alterada nele, o acervo precisa ser importado também no destino dela.
- **Leitura pelo app:** num teste temporário, com a rota e o cliente de storage reais e um banco em memória, um jogador de uma campanha nova baixou as 27 faixas por `GET /sound/files/[id]` (86.693.719 bytes), todas com o SHA-256 do índice. Quem não é da campanha recebeu 404.

## Reprodução

```sh
LAB_SOUND_DIR=<pasta com os MP3> LAB_HOCUS_FILE=<arquivo privado> node dev/campaign-maps/table.cjs --sound --no-video
```

Requer `ffprobe` no PATH, além das dependências do [laboratório de mapas](benchmark-dnd-86.md). `LAB_HOCUS_PORT` aponta para um Hocuspocus próprio.

## Limites

- Nenhuma gravação real foi feita com LiveKit. A separação entre música e faixas de voz decorre do código: o motor não publica no LiveKit.
- A redução por fala foi coberta por teste automatizado, sem chamada real.
- O corte de rede do Playwright não encerra um WebSocket nem um SSE já abertos. O roteiro fecha a conexão antes do corte e descarta os avisos durante a queda. A volta da assinatura do Pusher foi coberta por teste automatizado.
- Safari, iOS, Firefox e aparelhos físicos não foram testados. O celular é um Chromium em tela estreita.
- A emenda da repetição em MP3 não foi avaliada de ouvido.
- Pusher e proxy de produção não foram exercitados. A reprodução no navegador usou os mesmos MP3 num storage local; no storage real, foi conferida a leitura pela rota.
