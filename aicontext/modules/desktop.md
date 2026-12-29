# Dndicas Desktop — DND-193

Aplicativo Tauri 2 para Windows x64 que abre o site em uma janela WebView2. O backend, a sessão, o Perfix e a mesa são os mesmos da web: não há servidor embarcado, banco local nem regra de jogo no aplicativo. Estar no desktop **nunca** dá permissão no servidor, e a entrega não criou chave no Perfix.

## Onde fica

| Caminho | Papel |
|---|---|
| `desktop/src-tauri/src/{scope,navigation,contracts,auth,window,diagnostics}.rs` | Políticas puras, testadas em qualquer sistema |
| `desktop/src-tauri/src/platform/windows.rs` | Única parte que conhece Tauri, WebView2 e Windows. Pertence ao executável |
| `desktop/src-tauri/{capabilities,permissions}` · `build.rs` | Comandos negados por padrão e liberados por página |
| `desktop/bootstrap/` | Tela local de carregamento, erro e **Tentar novamente** |
| `src/features/desktop/` | Contrato, login, links, saída e diagnóstico no site |
| `src/app/desktop/auth` · `src/app/api/desktop/auth/*` | Autorização no navegador e rotas da tentativa |
| `scripts/desktop/` · `.github/workflows/desktop-windows.yml` | Conferência do instalador |

O projeto Rust é independente do `engine/` e tem `Cargo.lock` próprio. A pasta fica fora da imagem Docker.

## Endereço do site

`DNDICAS_DESKTOP_URL` é lida só na compilação (padrão `https://dndicas.com.br`). `build.rs` recusa endereço sem HTTPS, com credenciais ou com prefixo fora do formato. Desse valor saem a política de navegação e a capacidade remota do Tauri. Uma prévia só serve se já tiver as rotas `/api/desktop/auth/*`.

## Contrato

`DESKTOP_CONTRACT` (TypeScript) e `CONTRACT_VERSION` (Rust) mudam juntos quando algo deixa de ser compatível; não têm relação com a versão do aplicativo nem com o ABI do Meridiano. Capacidade nova não exige trocar o contrato: o site ignora as que não conhece e só chama as anunciadas. `tests/backend/desktop/security.test.ts` compara os dois lados.

- Detecte com `isDesktop()` e use `hasCapability()`. A marca `window.__DNDICAS_DESKTOP__` indica o ambiente e não autoriza nada.
- Contrato diferente ou resposta inválida: estado `incompatible`, sem recursos nativos. A página continua como na web.
- Comando novo entra em `build.rs`, em `permissions/desktop.toml`, no `invoke_handler` e em `authorize`, que confere janela e página de novo no Rust.
- Não acrescente comandos genéricos de shell, arquivo, processo ou HTTP.

## Navegação

A janela só carrega o site (origem, porta e prefixo exatos) e a tela local. Não há novas abas. `links.ts` abre na própria janela os links do site que pediriam outra aba, porque o navegador padrão tem outra sessão: é uma navegação completa, que sai da mesa e respeita os avisos de alteração não salva (voltar: Alt+Seta para a esquerda). Vão ao navegador padrão, com ação da pessoa, os endereços externos e os textos públicos (`/termos`, `/privacidade`).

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

## Diagnóstico

A seção **Dndicas Desktop** aparece no Diagnóstico da mesa só dentro do aplicativo. **Nada é publicado**: as 1.629 séries estão ocupadas ([telemetry.md](telemetry.md)), e por isso o Prognóstico não tem dados do desktop.

- `useTableTelemetry` alimenta `DesktopTableWatch` no mesmo ponto de `TableSignals.usable()`. As quedas vêm da pausa da mesa e do fechamento do tempo real (`TableSession.bindSignals`).
- Só o número de aberturas é gravado no computador. O resto vale para o processo aberto.
- Memória é a privada do processo principal e a soma dos processos do WebView2, que já inclui JavaScript e WASM: não some. Um processo sem leitura torna o total **Indisponível**.
- Coleta a cada 30 s, só com a janela à vista.

## Compilar e testar

```bash
# políticas, em qualquer sistema, dentro de desktop/src-tauri
cargo test --locked --test navigation
# só no Windows
pnpm desktop:dev
pnpm desktop:build
```

O workflow compila, instala em silêncio, confere arquitetura, versão e identidade, e desinstala. O repositório é público, então o instalador só é guardado criptografado:

- `vars.DESKTOP_TEST_CERTIFICATE`: certificado X.509 (PEM) do destinatário. Só a parte pública.
- `vars.DESKTOP_TEST_URL`: endereço de teste, opcional.

Para abrir: `openssl cms -decrypt -binary -inform DER -in instalador.cms -inkey chave.pem -out instalador.exe`.

Fora desta versão: atualizador e distribuição (E12), cache local (E13), dispositivos (E14), dados (E15) e várias janelas (E16). [Roteiro de validação](../../docs/desktop/validacao-dnd-193.md).
