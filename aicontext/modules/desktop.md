# Dndicas Desktop — DND-193, DND-196, DND-197, DND-198 e DND-202

Aplicativo Tauri 2 para Windows x64 que abre o site em uma janela WebView2. O backend, a sessão, o Perfix e a mesa são os mesmos da web: não há servidor embarcado, banco local nem regra de jogo no aplicativo. O cache de mapas é descartável e não abre nada sozinho. Estar no desktop **nunca** dá permissão no servidor, e a entrega não criou chave no Perfix.

## Onde fica

| Caminho | Papel |
|---|---|
| `desktop/src-tauri/src/{scope,navigation,contracts,auth,window,diagnostics}.rs` | Políticas puras, testadas em qualquer sistema |
| `desktop/src-tauri/src/platform/windows.rs` | Única parte que conhece Tauri, WebView2 e Windows. Pertence ao executável |
| `desktop/src-tauri/src/update/` · `platform/updater.rs` | Atualizador: decisões puras e a execução no Windows |
| `desktop/src-tauri/src/windows/` · `platform/auxiliary.rs` | Janelas auxiliares: decisões puras e a execução no Windows |
| `desktop/src-tauri/src/audio.rs` · `platform/audio.rs` | Atalho global da fala: decisões puras e o registro no Windows |
| `desktop/src-tauri/src/cache/` · `platform/cache.rs` · `native_engine.rs` | Cache de mapas e planejamento do Meridiano |
| `desktop/src-tauri/{capabilities,permissions}` · `build.rs` | Comandos negados por padrão e liberados por página |
| `desktop/bootstrap/` | Tela local de carregamento, erro e **Tentar novamente** |
| `src/features/desktop/` | Contrato, login, links, saída e diagnóstico no site |
| `src/features/desktop/windows/` · `src/app/desktop/janela` | Coordenador das janelas destacadas e a superfície vazia delas |
| `src/features/desktop/{audio,shortcut,audio-diagnostics}.ts` | Atalho, foco do aplicativo e indicadores locais da chamada |
| `src/features/desktop/{map-cache,native-engine,cache-telemetry}.ts` | Leitura coordenada com o servidor, motor nativo e medições |
| `src/app/desktop/page.tsx` | Página pública de download, ligada no rodapé |
| `src/app/desktop/auth` · `src/app/api/desktop/auth/*` | Autorização no navegador e rotas da tentativa |
| `scripts/desktop/` · `.github/workflows/desktop-{windows,release}.yml` | Conferência do instalador e da atualização; publicação |

O projeto Rust tem `Cargo.lock` próprio e usa de `engine/` só a crate `meridiano-core`, por caminho. A pasta fica fora da imagem Docker.

## Endereço do site

`DNDICAS_DESKTOP_URL` é lida só na compilação (padrão `https://dndicas.com.br`). `build.rs` recusa endereço sem HTTPS, com credenciais ou com prefixo fora do formato. Desse valor saem a política de navegação e a capacidade remota do Tauri. Uma prévia só serve se já tiver as rotas `/api/desktop/auth/*`.

## Contrato

`DESKTOP_CONTRACT` (TypeScript) e `CONTRACT_VERSION` (Rust) mudam juntos quando algo deixa de ser compatível; não têm relação com a versão do aplicativo nem com o ABI do Meridiano. Capacidade nova não exige trocar o contrato: o site ignora as que não conhece e só chama as anunciadas. `tests/backend/desktop/security.test.ts` compara os dois lados.

- Detecte com `isDesktop()` e use `hasCapability()`. A marca `window.__DNDICAS_DESKTOP__` indica o ambiente e não autoriza nada.
- Contrato diferente ou resposta inválida: estado `incompatible`, sem recursos nativos. A página continua como na web.
- Comando novo entra em `build.rs`, em `permissions/desktop.toml`, no `invoke_handler` e em `authorize`, que confere janela e página de novo no Rust.
- Não acrescente comandos genéricos de shell, arquivo, processo ou HTTP.

## Navegação

A janela só carrega o site (origem, porta e prefixo exatos) e a tela local. Não há novas abas; as únicas outras janelas são as [auxiliares](#janelas-destacadas) autorizadas. `links.ts` abre na própria janela os links do site que pediriam outra aba, porque o navegador padrão tem outra sessão: é uma navegação completa, que sai da mesa e respeita os avisos de alteração não salva (voltar: Alt+Seta para a esquerda). Vão ao navegador padrão, com ação da pessoa, os endereços externos e os textos públicos (`/termos`, `/privacidade`).

`LoadState` só considera o fim da navegação atual, pelo número que o WebView2 dá a ela. Conexão abortada vira falha de rede depois de 2 s, tempo para saber se o endereço era um download. A tela de falha é aberta na thread da janela e só se nenhuma navegação começou, nem o site apareceu, depois da decisão (`still_applies`).

O Rust aceita só HTTPS público, recusa imitações do domínio e limita a 4 aberturas em 10 s.

Câmera, microfone, área de transferência e reprodução podem ser pedidos só pela origem do site. O WebView2 guarda recusas e não tem tela para desfazê-las, então a de câmera e microfone volta a "perguntar" em instantes.

O aplicativo tem recuperação própria. Por isso `registerPwa` remove o service worker no desktop: com o aviso offline da PWA, uma queda pareceria página carregada.

## Login com Google

O Google recusa navegadores embutidos, então a conta é escolhida no navegador padrão.

1. O site, no aplicativo, cria uma prova aleatória e envia só o resumo SHA-256 a `start`. Recebe a referência pública e um código curto.
2. O aplicativo abre `/desktop/auth?pedido=<referência>`.
3. A página inicia o Google com o cabeçalho `x-dndicas-desktop`. `withDesktopFlow` usa cookies `dndicas-desktop.*`: a sessão do navegador não é lida, trocada nem encerrada.
4. A pessoa confere o código e a conta, e confirma (`approve`). A página leva uma confirmação assinada com a tentativa, a conta e o login mostrados (`desktopLogin`, novo a cada entrada com o Google); se outra aba entrou de novo, mesmo com a mesma conta, `approve` responde 409 (`IDENTITY_CHANGED`). Identidade simulada do Perfix é recusada, e `src/app/desktop/layout.tsx` mostra a faixa de "Visualizar como".
5. O aplicativo consulta `status` por POST e, autorizado, troca referência e prova no provider interno `desktop`.

- Uso único: `findOneAndUpdate` de `approved` para `consumed`. A validade (10 min) é conferida em cada operação; o TTL só limpa.
- A troca confere de novo conta ativa, exclusão, `sessionVersion` e Google ligado. Recusa também gasta a autorização.
- A prova nunca vai para URL, log, auditoria ou para o Rust.
- Rotas: origem exata, JSON, Zod estrito e limite por IP em memória.
- Auditoria em `LoginDesktop`: `APROVAR` (obrigatória, antes de liberar), `ABORTAR` e `LOGIN`.

E-mail e senha usam o `SignIn` comum. `login-lock.ts` deixa um método por vez: com o Google aberto, a senha só volta depois de cancelar. Entrada e saída terminam com navegação completa (`leavePage`), que descarta conexões e dados em memória. A saída confere `/api/auth/session` antes de confirmar; sem resposta, avisa que a pessoa continua conectada. Outras sessões não são encerradas.

## Atualizações

O aplicativo tem versão própria (`Cargo.toml`), sem relação com a do site. Verifica ao abrir, a cada 6 h (com até 30 min de variação), quando a rede volta depois de uma falha e a pedido. Baixa sozinho, exceto durante uma chamada, sem internet ou em rede limitada — o que também interrompe um download em curso, salvo **Baixar mesmo assim** para a rede —, e **nunca instala sem ação da pessoa**: **Atualizar agora** reabre o aplicativo; **Atualizar ao sair** não.

### Canais

Estável, Beta e Teste são aplicativos independentes: identidade, dados, chave e endereço próprios, fixados na compilação (`update/channel.rs`, repetidos em `scripts/desktop/distribution.mjs`). Estável aceita só `X.Y.Z`; Beta, só `X.Y.Z-beta.N`. Trocar de canal é instalar o outro. O instalador de teste comum não tem atualizador (fase `unavailable`).

### O que o aplicativo confere

O manifesto segue o formato do Tauri, mas só o texto assinado em `dndicas.signed` vale: ele amarra canal, identidade, plataforma, versão, endereço, tamanho e SHA-256. O endereço do pacote é calculado pelo aplicativo e precisa ser igual. O pacote é conferido ao terminar o download e de novo pelo plugin ao instalar. Versão anterior é recusada.

A página não escolhe endereço, versão, canal ou arquivo. Ela só consulta, informa atividades e pede; quem confirma é uma pergunta nativa.

### Não interromper ninguém

A página informa **categorias** (`UpdateHold`), nunca ids, nomes ou conteúdo. Estado desconhecido, com mais de 90 s ou de uma página anterior conta como impedimento. Antes de encerrar, o aplicativo pergunta de novo e espera até 3 s.

Depois do aceite, `install::leave` espera a verificação que estiver em curso (nenhuma começa durante a saída, então nada mais retira a oferta; a central abre e mostra a espera, e a pessoa pode desistir por ela, com `desktop_update_cancel_exit` e o número da saída, ou fechando a janela; a intenção de atualizar ao sair continua). A espera vai em `awaitingCheck`, com `phase` em `installing`: **uma fase nova faria os sites já publicados recusarem a resposta inteira**, então novidades do estado entram em campo opcional. Depois da espera, o aplicativo para a janela (`Port::freeze`: janela desligada, página `inert` pelo evento `dndicas-desktop-freeze` e navegação do site recusada). Então pergunta de novo — a resposta só vale com `frozen: true`, isto é, com a página confirmando que parou; um site que não conhece o bloqueio adia a instalação —, registra a tentativa, confere o que chegou nesse meio-tempo e se a oferta aceita ainda é a mesma, e só então chama o instalador. Qualquer recusa ou falha solta a janela e desfaz o registro; outra saída só começa depois disso.

O estado em disco é gravado só por `Store::save`, uma gravação por vez, com o estado lido na vez dela: não passe uma cópia tirada antes.

**Tela nova com alteração não salva, envio ou captura precisa chamar `useUpdateHold(categoria, ligado)`** (`src/features/desktop/update-activity.ts`), ao lado de onde calcula `dirty`. Fora do desktop não tem efeito. Já são cobertos sem registro: a mesa (pelo endereço), mutações do React Query, texto em digitação e janelas com campo alterado. Essa rede de proteção não substitui o registro: um campo fora de janela que perdeu o foco escapa dela.

Avisos aparecem uma vez por versão e nunca na mesa. Categoria nova no site é aceita por aplicativos antigos como `editing`; no Rust, entra em `Hold`.

### Publicar

Desligado por padrão. Preparo, chaves, Authenticode e recuperação: [distribuicao.md](../../docs/desktop/distribuicao.md). A página `/desktop` lê o mesmo manifesto (`server/releases.ts`), confere a assinatura com `DESKTOP_UPDATE_KEY_{ESTAVEL,BETA}` do ambiente do site e mostra o canal como indisponível enquanto não houver publicação.

## Janelas destacadas

Fichas, Diário, itens do Diário, Preparação e Escudo podem ir para outra janela do Windows e outro monitor. O mapa, os dados e a chamada ficam na principal. Usa a capacidade `desktop.windows`; na web e em aplicativo antigo, nada aparece nem muda.

**Uma mesa, várias superfícies.** O React, a sessão, os dados, o tempo real e a mídia são só da página principal. A auxiliar carrega `/desktop/janela`, uma página vazia da mesma origem, e o coordenador muda de documento o elemento em que o conteúdo é desenhado. Nada é remontado, então rascunho, foco de edição e conexões continuam. Não crie outra raiz do React, provedor ou conexão numa auxiliar.

### No site

- `useDetachable(alvo, opções)` dá a uma janela o elemento estável, e `DetachButton` é o botão. Já está em `PreparationWindow` e `JournalWindowShell`. Na mesa do aplicativo, os itens do Diário abrem em `PreparationWindow` (`JournalItemWindows.tsx`); fora dela, nas janelas comuns do site. Nada disso fica em `src/core`.
- `bridge.ts` reúne tudo o que muda de documento: estilos, atributos do `<html>`, eventos, foco, observadores e quadros de animação. Diferença nova entre documentos se resolve ali, não nos componentes.
- **Portal novo** (menu, diálogo, dica) usa `usePortalHost()` (`src/components/ui/portal-host.tsx`) como `container`. Aberto direto em `document.body`, ele aparece na janela errada.
- **Medida de tela** dentro de conteúdo destacável usa `viewOf(elemento)`, nunca `window.innerWidth`.
- **`instanceof`** com `Node`, `Event` e os tipos derivados reconhece elementos de outra janela: é a ponte que ajusta isso.
- Fechar pelo X ou Alt+F4 chama o `close` da própria janela, com as perguntas de sempre. Conteúdo que pode ter alteração não salva usa `useCloseGuard` para perguntar antes, e chama o fechamento que recebeu: é ele que tira a janela da organização salva. Precisa também de `useUpdateHold`: é por ele que fechar o aplicativo sabe que deve esperar ou perguntar.
- `hidden` em `useDetachable` tira o título e cobre a janela quando o acesso acaba.
- **Ver como jogador** recolhe todas as janelas no mesmo desenho em que a visão muda, sem desmontar nem apagar a organização. O conteúdo inteiro, com os diálogos abertos nele, espera num documento oculto (`shelfBody`), então não aparece nem bloqueia a mesa; pedir a janela pela barra a traz de volta (`reveal`). Elas voltam quando a visão do mestre volta inteira (`useSimulatedView`).
- As fichas são montadas em `CombatSheets`, acima da cena: publicar remonta o combate, e a ficha destacada espera por ele com o rascunho, sem mostrar o conteúdo até o acesso ser confirmado.
- Cada abertura tem uma vez (`turn`): reintegrar, redefinir ou recolher durante a abertura a cancela, e a que terminar atrasada não vale.
- Na mesa cabe uma ficha por vez; cada ficha destacada tem a sua janela, e pedir a mesma de novo a traz à frente, sem um segundo editor.
- A autorização é a mesma da mesa: nenhuma chave nova no Perfix e nenhum dado lido por estar no aplicativo.

### No aplicativo

- A página pede uma autorização (`desktop_window_prepare`), de uso único e válida por 10 s, e abre o endereço da superfície com ela. Sem autorização, `window.open` não abre nada. Até 12 janelas.
- A auxiliar não recebe nenhum comando nativo e não navega. Sem conteúdo em 15 s, é fechada. Se a página principal sai, recarrega ou cai, todas fecham.
- Fechar o aplicativo com auxiliares passa por `exit.rs`: a página responde se pode sair; sem resposta em 10 s, um novo pedido fecha.
- O congelamento do atualizador vale também para as auxiliares.
- **Principal minimizada:** o WebView2 para os quadros de animação dela. `FRAMES_SCRIPT`, antes da página, deixa a ponte pedi-los a uma auxiliar visível. `additional_browser_args` substitui os argumentos do Tauri: ao mexer, mantenha os dele.

### Organização

`janelas.json`, na pasta do aplicativo, guarda por conta, campanha e papel: tipo e identificador da janela, se está destacada, zoom, monitor e posição. **Nunca título nem conteúdo.** As medidas são lógicas e relativas à área útil do monitor (`layout.rs`): na volta usam a escala atual, cabem inteiras na tela e, sem o monitor, abrem no centro do da principal. Entrada inválida é descartada sozinha.

Ao abrir a mesa, cada módulo reabre o que era dele (`useRestoredWindows`) depois de conferir o acesso; o que não existe mais é dispensado sem abrir janela. Os itens do Diário são lidos antes de abrir, inclusive os que continuam montados (`resumePending`). Redefinir descarta na hora o que ainda ia ser restaurado e as leituras da organização já começadas; até o aplicativo responder, nada é lido nem restaurado. **Janelas**, no cabeçalho da mesa, traz à frente, reintegra, restaura e redefine.

## Áudio da chamada

O microfone, os aparelhos e o LiveKit continuam na página ([livekit.md](livekit.md)). A capacidade `desktop.audio` acrescenta o que só o Windows oferece: um atalho que funciona com outro programa em uso e saber se o aplicativo está em segundo plano.

- **Um registro por vez**, só pela janela principal e só durante a chamada. `desktop_audio_register` troca a combinação e devolve um número; `desktop_audio_unregister` só age sobre esse número; `desktop_audio_status` diz o que está registrado. Nenhuma permissão do plugin de atalhos é dada à página.
- **Combinação:** `Ctrl+Alt+Shift+Tecla`, com o código da tecla. Tecla de escrita exige Ctrl ou Alt; F1 a F24, Insert, Pause e ScrollLock podem ficar sozinhas. `shortcut.ts` e `audio.rs` são conferidos contra a mesma lista (`tests/fixtures/shortcuts.json`).
- **Avisos** (`dndicas-desktop-audio`) levam o número do registro e uma sequência: os antigos são descartados. Com o atalho apertado, a página confere o estado a cada segundo, para que um aviso perdido não deixe a fala aberta.
- **Soltar qualquer tecla da combinação encerra a fala.** O plugin só vigia a principal; `watch_modifiers` confere Ctrl, Alt e Shift durante a pressão.
- **Descarte no Rust**, sem depender do React: troca de documento, queda do WebView2 e fim da janela.
- Todo registro acontece na thread da janela. Não chame o plugin com a trava de `Shell::audio` a partir de outra thread: a pressão da tecla espera por ela.
- **Segundo plano:** `watchForeground` considera as janelas destacadas e as perguntas nativas do aplicativo. Sair de uma auxiliar para outro programa também solta a tecla M.
## Cache de mapas e motor nativo

### O que é guardado

Só o **original** e a **miniatura** em imagem do mapa publicado na mesa. Vídeo, Preparação, Atlas, tokens, máscaras de luz, fichas e respostas de API ficam de fora. Não há modo offline: **sem resposta do servidor nenhum mapa abre**, mesmo com a cópia no disco.

- Ficam em `mapas/`, na pasta local do aplicativo (uma por canal e por endereço do site), cifrados com AES-256-GCM. O índice guarda conta, campanha, acesso e cena só como resumo com sal.
- A chave é calculada pelo servidor (`campaigns/server/map-cache.ts`), depois de conferir o acesso, e vai em `X-Map-Key`. **Nunca a grave, registre em log ou ponha em URL.** Sem ela, copiar a pasta não abre nada.
- Limite de disco: 5% do espaço disponível, até 2 GB, deixando 2 GB livres; sai o que está há mais tempo sem uso, e tudo sai após 90 dias parado (`cache/budget.rs`). São valores iniciais, a calibrar no Windows.

### Como um mapa abre

`readPublishedMap` (`map-cache.ts`) procura a cópia, faz **um** pedido com o `ETag` dela e decide pela resposta:

| Resposta | O que acontece |
|---|---|
| 304 com chave | Lê do disco. Cópia ilegível sai, e o arquivo é baixado uma vez |
| 200 | Usa a rede e guarda em segundo plano |
| 200 com `no-store` ou sem chave (simulação do Perfix) | Usa a rede e não guarda |
| 401, 403, 404 | Não abre e apaga a campanha do disco |
| 409 | A mesa mudou: consulta a mesa de novo, sem apagar |

Falha ou lentidão do disco nunca impede a abertura: ela segue pela rede e é contada.

- **Geração:** `find` devolve um número que toda limpeza aumenta. Uma gravação com o número antigo é recusada, então nada volta depois de limpar, sair ou perder o acesso. A abertura usa a mesma geração até o fim, inclusive quando volta à rede: **não consulte `find` de novo para gravar**.
- **Lugar reservado:** `stage` reserva bytes e vaga antes de gravar o provisório, e gravações simultâneas não dividem o mesmo espaço. O que o provisório já escreveu volta ao cálculo do limite, porque já saiu do espaço livre; a escrita para durante essa medição (`disk`), para as duas medidas serem do mesmo instante.
- **Limpeza:** saída, troca de conta (`DesktopIdentity`, que inclui a simulada), saída ou perda da campanha (`useCampaignRealtime`, `useCampaigns`), inclusive quando o acesso acabou com o aplicativo fechado e a primeira consulta da campanha é recusada, e o botão no Diagnóstico. Um jeito novo de perder acesso chama `forgetMaps`.
- Arquivo que o Windows não deixa apagar já não vale; a remoção é tentada de novo.

### Motor nativo

`desktop_engine_plan` faz no Rust do aplicativo a conta de regiões que o WASM faz na página. **Nenhum quadro espera por ele:** enquanto a miniatura está na tela, `NativePlans` adianta a conta do original, e a resposta só serve à mesma câmera e nível. Ele só é usado nos tamanhos de mapa em que a mediana, **com a comunicação incluída**, é menor que a do WASM (8 pares); até lá, até 40 comparações por página. A conta é curta, então é esperado que o WASM vença. Falha ou resposta diferente o desliga até recarregar.

## Diagnóstico

A seção **Dndicas Desktop** aparece no Diagnóstico da mesa só dentro do aplicativo. A leitura do processo é dividida com a memória por etapa da mesa (`recentDesktopReport`, DND-207). **Nada é publicado**: as 1.629 séries estão ocupadas ([telemetry.md](telemetry.md)), e por isso o Prognóstico não tem os dados desta seção. A exceção é a mesa aberta no aplicativo, no ambiente de teste do épico ou em produção com o [diagnóstico detalhado](../../docs/campaigns/dnd-208/contrato-producao.md) ligado: o custo dos quadros, os planos antecipados e a memória do processo vão com os agregados da mesa, na plataforma `desktop`, que não se soma a navegador nem PWA.

- `useTableTelemetry` alimenta `DesktopTableWatch` no mesmo ponto de `TableSignals.usable()`. As quedas vêm da pausa da mesa e do fechamento do tempo real (`TableSession.bindSignals`).
- Os números de `desktop.update` (verificações, downloads, instalações, adiamentos e falhas) aparecem na mesma seção. A duração da instalação vai do aceite ao fim do instalador, nas duas modalidades e sem o tempo com o aplicativo fechado: `installer.nsh` grava o término em `instalacao.txt`, ao lado do executável, com o início que o aplicativo passou em `/INICIO=`. A confirmação não espera a marca: se o aplicativo abrir antes dela, `Saved::measure` guarda a medição pendente, inclusive entre aberturas, por até 1 h; sem marca, conta em **respostas descartadas**.
- São gravados no computador só o número de aberturas e o necessário para concluir uma atualização. O resto vale para o processo aberto.
- Memória é a privada do processo principal e a soma dos processos do WebView2, que já inclui JavaScript e WASM: não some. Um processo sem leitura torna o total **Indisponível**.
- Coleta a cada 30 s, só com alguma janela à vista.
- `desktop.windows`: destacadas, restauradas, falhas, tempo de abertura e memória do WebView2 com 0, 1, 2 e 3 ou mais auxiliares. A diferença entre as faixas é a estimativa do custo de cada janela. Cada tentativa que falha conta uma vez, seja recusada na autorização, na abertura ou na página (`failed`). A restauração recusada antes de pedir a janela, como a de um item sem acesso, conta pelo sinal `window-refused`, sem dizer qual era. Desistir não conta.
- `desktop.audio`: recusas do atalho (contadas no Rust) e, na página, recuperações de aparelho em ms, capturas interrompidas e diagnósticos descartados. Vale enquanto a página estiver aberta. Sem outro aparelho em 60 s, a recuperação conta como falha. Nunca inclua nome de aparelho nem combinação.
- `desktop.cache`: ocupação, descartes e falhas, contados no aplicativo; acertos, bytes, tempos e motores, contados na página (`cache-telemetry.ts`). A taxa é de acertos sobre consultas **elegíveis**, com as que falharam; ficam fora as recusadas, as canceladas e as que o servidor não deixa guardar (`no-store`, sem chave). Os tempos do nativo e do WASM lado a lado vêm das mesmas contas; os de todas as respostas nativas aparecem à parte. Nada identifica mapa, cena ou pessoa.
- **Conexões da mesa:** o pico de WebSockets abertos com 0, 1, 2 e 3 ou mais auxiliares, medido na página (`windows/connections.ts`). Destacar não pode aumentar o número.

## Compilar e testar

```bash
# políticas, em qualquer sistema, dentro de desktop/src-tauri
cargo test --locked --test navigation
# só no Windows
pnpm desktop:dev
pnpm desktop:build
```

O workflow compila, instala em silêncio, confere arquitetura, versão e identidade, e desinstala. Depois compila uma versão seguinte, assina com chaves descartáveis, recusa pacote adulterado e chave de outro canal, e atualiza de uma para a outra: primeiro só com o instalador (`verify-update.mjs`), depois pelo próprio aplicativo, com site e endereço de atualização de mentira na máquina do Actions (`verify-app-update.mjs`), que no fim também destaca uma janela, confere a ida e a volta do conteúdo e guarda um mapa de mentira, que precisa estar cifrado e continuar lá ao reabrir. Mudança em `meridiano-core` também o dispara. O repositório é público, então o instalador só é guardado criptografado:

- `vars.DESKTOP_TEST_CERTIFICATE`: certificado X.509 (PEM) do destinatário. Só a parte pública.
- `vars.DESKTOP_TEST_URL`: endereço de teste, opcional.
- `vars.DESKTOP_TEST_UPDATE_URL`: endereço HTTPS terminado em `atualizacao.json`, opcional. Permite conferir à mão o ciclo completo.

Para abrir: `openssl cms -decrypt -binary -inform DER -in instalador.cms -inkey chave.pem -out teste.tar`. O arquivo traz `anterior/` (instalador) e `atualizacao/` (o que hospedar no endereço de teste).

Fora desta versão: dispositivos (E14) e dados (E15). Roteiros de validação: [aplicativo](../../docs/desktop/validacao-dnd-193.md), [atualizações](../../docs/desktop/validacao-dnd-196.md), [janelas](../../docs/desktop/validacao-dnd-198.md) e [cache de mapas](../../docs/desktop/validacao-dnd-202.md).
