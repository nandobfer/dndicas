# DND-170 · Gerar personagens jogáveis e vinculados à aventura com IA

O funcionamento está em [Personagens preparados com IA](../../aicontext/modules/campaign-pregens-ai.md). Aqui fica o que foi ou não provado.

## O que é simulado e o que é real

| Evidência | Origem |
|---|---|
| Regras, privacidade, retomada, custo e coleta | **Simulada.** Vitest, MongoDB em memória. IA, imagens, armazenamento e Pusher substituídos |
| Telas | **Simulada.** happy-dom, com a API substituída |
| Catálogo | Uma amostra nos testes. O catálogo real só foi lido, para conferir formatos e quantidades |

Não houve chamada de IA, navegador real, teste de carga nem build.

## Critérios de aceite

Caminhos a partir de `tests/`.

| Critério | Evidência |
|---|---|
| 1. Grupo completo com o catálogo | `backend/campaigns/pregen-drafts/server.test.ts`: o grupo sai com entidades do catálogo e números calculados no servidor, fora da lista dos jogadores até a aprovação |
| 1. Ataques e magias na mesa | O mesmo arquivo: cinco personagens de nível 5 para uma investigação são aprovados, e dois são escolhidos por jogadores. Ataque, dano e magia saem do mesmo cálculo de rolagem da mesa |
| 1. Ficha pronta para lutar | Sem ataque com dano, a ficha volta à IA. Se o ataque sumir depois, a aprovação é recusada. Só com magia de cura, também é recusada; magia ofensiva com salvaguarda vale |
| 2. Referência inválida | A recusa volta à IA com o motivo. Se não houver acerto, só aquele personagem fica com pendência. Raça que sai do catálogo antes da ficha é trocada só nele, com aviso |
| 2. Falha em um retrato | Em um lote de três, só o retrato que falhou é refeito e pago. Os outros dois ficam idênticos |
| 2. Segredo de outra ficha | O jogador vê a ficha e a história; o guia só chega a quem escolhe, e o bloco do mestre não sai do banco. Nenhum pedido à IA que escreve texto público contém o segredo do capítulo, a ligação oculta nem as fichas de quem já está na mesa |

## Outras verificações

| Ponto | Evidência |
|---|---|
| Acesso | Jogador, outra campanha e simulação recusados; campanha arquivada só consulta |
| Pedido repetido e versão antiga | Não criam outro grupo nem aprovam por cima de uma mudança |
| Guia refeito | Lê a ficha como o mestre deixou, com itens, ataques e pontos de vida alterados |
| Queda no meio | A passada seguinte aproveita a resposta já paga |
| Edição do mestre durante a geração | Fica; a parte termina com aviso, sem sobrescrever |
| Regras de ficha | Arco com Destreza, Bardo com qualquer perícia e classe sem progressão até o nível |
| Telemetria | Um desfecho por personagem e por lote. Aprovar de novo não conta outra vez, nem quando parte do pedido foi recusada, o reenvio conta antes do primeiro envio ou ele chega depois que o marcador do pedido expira. Sem coleta, criar e aprovar funcionam igual. Com o banco parado ao gravar a contagem, a aprovação é confirmada e avisada mesmo assim |
| Telas | `frontend/campaigns/pregens.test.tsx`: pedido, progresso, pendência, aprovação, três blocos, texto que falhou ao salvar e estado vazio |

## Defeitos achados e corrigidos durante a entrega

| Defeito | Correção |
|---|---|
| A tela da campanha arquivada caía ao consultar os personagens da IA, porque a leitura pedia acesso de escrita à mídia | A leitura usa o acesso de consulta |
| Arcos e bestas usavam Força no ataque e no dano, em todo o app | Arma com Munição usa Destreza. Fichas já salvas não mudam |
| O Bardo não passava na validação do montador, inclusive no Maddox | Lista de perícias vazia no catálogo significa qualquer perícia |

## Orçamento da coleta

A cota da Preparação foi de 876 para 926 séries, já integrada às DND-171 e 173, medida pelo teste de `backend/telemetry/budget.test.ts`.

## Execução

Em 26/12/2026, após a rodada 2 da revisão, com `vitest run` em `tests/{backend,frontend}/campaigns`, `tests/{backend,frontend}/character-sheets` e
`tests/backend/telemetry`, mais os testes do montador de ficha do Maddox: 351 arquivos e 5.754 testes passaram, 1 ignorado. `tsc --noEmit` sem erros. A suíte completa fica para o CI.

Após as rodadas 3 a 5, que só mudaram a contagem da aprovação, rodaram os testes de personagens preparados (servidor, banco e tela) e de telemetria: 11 arquivos e
146 testes passaram. `tsc --noEmit` sem erros.

## Lacunas

- **IA real não foi chamada.** A qualidade dos textos, dos retratos e do equilíbrio não foi avaliada. O teste é pago e depende de autorização.
- **Não conferido em navegador:** celular, leitor de tela e movimento reduzido.
- **O teste para na fórmula da rolagem:** clicar e rolar na tela da mesa falta conferir na prévia.
- **Catálogo:** o Bardo consta com 1 perícia (seriam 3 no livro de 2024), e a Lâmina Arcana só tem progressão até o nível 2, por isso não é oferecida acima
  dele. A correção é no cadastro.
- **Finalidade do dado da magia:** é lida no texto do catálogo. Em 26/12/2026, das 137 magias com dado, 109 ferem, 18 só somam a outro ataque, 5 curam, 4
  ferem quem conjura e 1 (Força Espectral) não fala em dano nem em cura: fica sem rolagem pronta, com aviso ao mestre.
- **Cura não tem rolagem pronta na mesa:** a mesa só tem rolagem de dano nas linhas de ataque.
- **Magia sem dado no catálogo** continua consultável na ficha, sem rolagem pronta.

## Depois da publicação

1. Cadastrar no Opex as operações novas de [`opex.json`](dnd-147/opex.json).
2. Pedir cinco personagens de nível 5 para uma investigação, aprovar e rolar ataques e magias na mesa.
