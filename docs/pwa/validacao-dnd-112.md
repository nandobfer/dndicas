# DND-112 — validação do aplicativo instalável

## Ensaio local de 20/12/2026

**Chromium headless 161.0.8219.4, Linux, Playwright, viewport 390 × 844.** Origem HTTPS temporária `https://127.0.0.1:46841`, certificado local, handlers do worktree em servidor de ensaio com página de controle simples. A mesa do Opex ainda não indicava uma prévia. Este ensaio cobre os recursos e o ciclo do worker isoladamente. O layout completo do Next, a CDN, a autenticação real e a instalação pelo sistema operacional permanecem pendentes.

| GET sem sessão | Resultado observado |
|---|---|
| `/manifest.webmanifest` | 200 `application/manifest+json` |
| `/sw.js`, `/campanhas/mesa-offline.js` | 200 `application/javascript; charset=utf-8` |
| `/offline.html` | 200 `text/html; charset=utf-8` |
| `/pwa/icon-192.png`, `/pwa/icon-512.png` | 200 `image/png`, 192 × 192 e 512 × 512 |
| `/pwa/icon-maskable-512.png`, `/pwa/apple-touch-icon.png` | 200 `image/png`, 512 × 512 e 180 × 180 |

- Registro da rota compatível no escopo de campanhas, seguido pelo registrador global: restou um registro. Simulação dos identificadores de publicação A e B na mesma origem: cache substituído e valor do campo de controle preservado. O ensaio usou identificadores simulados, sem deploy.
- Navegação de mesa com 503: apareceu “Mesa indisponível”; ao normalizar o servidor, o navegador retomou a mesa.
- Rede desligada: [captura do aviso](dnd-112-offline.png). A primeira execução revelou que `online` podia anteceder a restauração da rede. Após a inclusão da sondagem, o retorno automático preservou `/spells?teste=1#item`. O Cache Storage continha unicamente `/offline.html?v=9143b382c9f9f79a6303` no ensaio registrado.

O ensaio foi repetido em `https://127.0.0.1:46527` após acrescentar a recuperação do cache descartado. A migração, a mudança A/B, a espera da mesa e o retorno à URL passaram novamente; restou apenas `/offline.html?v=b73970d1fb538b96afbc`. A recuperação após descarte foi coberta em teste com Cache Storage simulado.

## Revisão 1 — 20/12/2026

Em `https://127.0.0.1:44661`, com o mesmo Chromium e os handlers locais, a mesa recebeu 503 na abertura e nas duas primeiras recargas. O HEAD e o GET de confirmação respondiam 200. A quarta navegação recuperou a mesa sem clique ou novo evento `online`. Depois de excluir o cache e desconectar a rede, o aviso apareceu. A origem continuou inacessível por mais 8 s após a reconexão e o retorno automático preservou `/spells?teste=1#item`.

Nos testes de interface, os dois portais receberam 44 px à esquerda e 8 px à direita. O cliente Auth.js usou `/app/api/auth` para sessão, login, cadastro e saída com HTTP simulado. A validação da autenticação em publicação real com prefixo continua pendente.

## Revisão 2 — 20/12/2026

Em `https://127.0.0.1:36559`, no Chromium local, a mesa e o aviso geral voltaram à espera após uma recarga frustrada. Sondagens consecutivas em 200 mantiveram a espera. A transição de 503 para 200 (GET na mesa, HEAD no aviso geral) liberou uma nova recarga, com retorno à URL original. Este comportamento substitui o da revisão 1 quando apenas a navegação falha. Com cinco recargas frustradas simuladas, os testes verificaram HEAD a cada 3 s e GET aos 30, 60 e 90 s, tanto para 503 quanto para falha de rede.

## Revisão 3 — 20/12/2026

No Chromium com HTTPS local (`https://127.0.0.1:40233`), a navegação inicial e a primeira recarga falharam na mesa (503) e na página geral (conexão interrompida). Todas as sondagens responderam 200. A segunda recarga automática retomou as duas URLs sem clique ou evento `online`, preservando `/spells?teste=1#item`. Os testes simulam também indisponibilidade persistente: o limite de cinco recargas com espera crescente substitui a trava após a primeira tentativa da revisão 2.

## Revisão 4 — 20/12/2026

No Chromium em `https://127.0.0.1:37739`, com temporizadores das páginas acelerados 20 vezes, a navegação inicial e as cinco primeiras recargas falharam na mesa e no aviso geral. HEAD e GET comuns responderam 200 durante todo o ensaio. O servidor recebeu as confirmações do worker com `Sec-Fetch-Mode: navigate`. Duas confirmações ainda falharam sem recarregar o aviso. Na terceira, o documento voltou e ambas as telas retomaram suas URLs sem evento `online` ou clique, inclusive `/spells?teste=1#item`. Os testes cobriram também o isolamento entre abas, expiração da requisição e retomada sem o registro em memória.

## Revisão 5 — 20/12/2026

No Chromium com HTTPS local (`https://127.0.0.1:33603`) e temporizadores acelerados 20 vezes, após cinco recargas frustradas e HEAD em 200, o catálogo exibiu o HTML de manutenção da origem com HTTP 503 em `/spells?teste=1#item`. A mesa continuou aguardando em 503 e retomou quando o documento respondeu 200. Os testes automatizados também cobriram o evento `online` com HEAD e documento em 503 no catálogo.

## Roteiro pendente na prévia HTTPS do Opex

Registrar data, URL, versões A/B, dispositivo, SO, navegador e resultado por cenário. Anexar capturas sem credenciais ou dados privados. Usar a mesma origem isolada nas duas publicações.

1. Em sessão anônima, conferir no HTML um único manifesto, ícone Apple, viewport e tema. Repetir os GETs acima com as URLs exatas do HTML e manifesto. Verificar bytes, MIME, dimensões, ausência de redirecionamentos e `no-store` dos scripts na borda. Repetir em produção após publicação autorizada.
2. Instalar pelo Chrome Android, Safari iPhone/iPad e Chrome/Edge desktop. Registrar ícone sob diferentes máscaras, abertura pelo ícone na raiz sem barra, orientação, retorno do segundo plano e comportamento do voltar.
3. Testar início visitante e autenticado, login local e Google quando disponível, logout, links diretos, catálogo, busca, ficha com teclado e autosave, modais, janelas, menu e mesa. Verificar recortes e barra de gestos em retrato e paisagem. Conferir Owlbear incorporado, áudio e tempo real.
4. Após ativação, abrir URL interna sem rede, testar botão e retorno automático. Na mesa, testar queda e 5xx com HEAD a cada 3 s, recuperação e acesso revogado. Repetir no lobby e catálogo. Conferir registros e cache em instalação limpa e com o worker anterior.
5. Manter uma ficha em edição e uma campanha aberta em A. Publicar B, alternar segundo plano e voltar. Conferir sessão, edição e campanha sem recarga; fechar e abrir, verificar versão B sem reinstalação e cache antigo removido. Registrar limitações de cada aparelho.
