# Módulo: Apps externos (login com o Dungeons & Dicas)

**DND-82.** Permite que apps externos cadastrados (o primeiro é o Bardin, BAR-11) autentiquem pessoas com a conta do
Dungeons & Dicas. Usa o mesmo mecanismo da bridge do Owlbear (handoff por um canal Pusher público e imprevisível), mas
genérico, ligado ao app, de uso único e com a troca feita servidor a servidor. O Owlbear **não** usa este módulo e
continua como está (`owlbear.md`, "Sessão Owlbear simplificada").

Código em `src/features/external-apps/`.

## Cadastro (Integrações › Apps externos)

- Integração `apps_externos` da central (`/integracoes/apps_externos`), sem campos, com o editor próprio
  `ExternalAppsEditor` (`defineIntegrationClient`). O teste da integração confere o cofre e conta os apps ativos.
- Permissões do Perfix (vindas de `PERMISSION_INTEGRATIONS`): `integrations.apps_externos.view` lista;
  `integrations.apps_externos.edit` cadastra, edita, ativa/desativa, **revela** e **regenera** a credencial. O admin tem
  `*`; não houve migração de concessão (recurso administrativo).
- Coleção `external_apps` (`models/external-app.ts`): `clientId` (slug único e imutável, usado em `?app=`), `name`,
  `allowedOrigins`, `active`, `secretHash` (SHA-256, índice único, `select: false`), `secretEncrypted` (caixa
  AES-256-GCM do cofre das integrações, `select: false`), `secretPrefix`/`secretSuffix` (exibição), `secretCreatedAt`,
  `lastUsedAt`, `createdBy`, `version` (versão otimista). Não há exclusão: desativar substitui.
- **Credencial** `dndicas_app_<32 bytes base64url>`. A autenticação da troca compara **só o hash**; a cópia cifrada
  existe para a revelação no editor (decisão do dono). Sem `INTEGRATIONS_ENCRYPTION_KEY`, criar e regenerar respondem
  **409 `VAULT_NOT_CONFIGURED`**. Se a chave mudar, a caixa não abre: revelar responde **409 `SECRET_UNAVAILABLE`**
  ("Regenere a credencial"), e a troca segue funcionando pelo hash.
- Auditoria (entidade `AppExterno`), nunca com credencial, hash, caixa ou token: `CRIAR`, `ATUALIZAR` (edição,
  ativação e `credencialRegenerada` com o sufixo) e `LOGIN` (troca bem-sucedida: `{ app, conexao: jti, autorizadoPor? }`,
  no nome do usuário) pelo `recordAudit`. `REVELAR_SEGREDO` (com o sufixo) e `APROVAR` (autorização na `/conectar`:
  `{ app, conexao: jti }` e, em "Visualizar como", `realActorId`/`effectiveUserId`/`simulation`) usam a **auditoria
  estrita** (`server/strict-audit.ts`, grava direto em `auditlogs` e lança): se o registro falhar, a credencial não é
  revelada e o token não é publicado (503 `AUDIT_UNAVAILABLE`). O `LOGIN` copia o administrador real do `APROVAR` de
  mesmo `jti` em `autorizadoPor`, porque a troca roda fora da sessão.
- **Agente Opex:** nenhuma ferramenta opera os apps externos (criar, revelar e regenerar criam ou expõem acesso). O teste
  `tests/backend/external-apps/opex-tools.test.ts` falha se alguma aparecer.

| Rota (administração) | Permissão | O que faz |
| --- | --- | --- |
| `GET /api/external-apps/admin` | `view` | `{ apps, vaultConfigured }`, sem credencial |
| `POST /api/external-apps/admin` | `edit` | Cadastra; devolve `{ app, secret }` (`no-store`) |
| `PATCH /api/external-apps/admin/[id]` | `edit` | `{ version, name?, allowedOrigins?, active? }`; 409 `VERSION_CONFLICT` |
| `POST /api/external-apps/admin/[id]/secret` | `edit` | Regenera; a credencial anterior deixa de valer |
| `POST /api/external-apps/admin/[id]/secret/reveal` | `edit` | Revela a credencial guardada (`no-store`, auditado) |

## Página `/conectar`

`src/app/conectar/page.tsx` (+ `layout.tsx` com a faixa do "Visualizar como") → `external-app-connect-page.tsx`, no
visual da bridge do Owlbear. Parâmetros `app`, `channelId` (≥ 22, `[A-Za-z0-9_-]`) e `nonce` (≥ 16).

1. Link inválido → "Link inválido". App inexistente/inativo (`GET /api/external-apps/public/[clientId]` 404) → "App não
   autorizado". Nada é publicado.
2. Visitante → `SignIn` com retorno para a própria URL.
3. Logado → "Conectar o {app} à sua conta do Dungeons & Dicas", a conta (avatar, nome, e-mail), "O {app} vai receber
   seu nome, e-mail e foto." e **Conectar**/**Cancelar**. Só o clique publica: a página pede a prova de consentimento
   (`POST /api/external-apps/consent`) e a envia em `POST /api/external-apps/handoff`, que exige sessão e recusa app
   inativo.
4. Publicado → "Autorização enviada ao {app}. Aguardando o {app} concluir a entrada...". A página assina o canal
   antes de publicar e só mostra "Autorização aceita" — "O Dungeons & Dicas aceitou o pedido do {app}. Volte ao {app}
   para concluir a entrada; se ela não acontecer, comece de novo pelo {app}." — quando chega `app-auth-completed` com o
   mesmo nonce. O texto descreve só o marco que o evento confirma (o D&Dicas aceitou a troca); não afirma que o app
   recebeu a identidade (o evento sai antes do HTTP 200 da troca) nem que a sessão no app terminou. A confirmação
   que chega com o POST ainda em trânsito fica retida e conclui quando ele responde; antes de qualquer clique, é
   ignorada. Sem confirmação em 30 s (`EXCHANGE_CONFIRMATION_TIMEOUT_MS`) → "Sem confirmação" com "Tentar de novo".
   Cancelar → "Conexão cancelada. Pode fechar esta aba." · Erro → mensagem e "Tentar de novo" (token novo a cada
   tentativa).

**Clickjacking.** `/conectar` responde com `Content-Security-Policy: frame-ancestors 'none'` e `X-Frame-Options: DENY`
(`security-headers.ts`, aplicados em `next.config.ts`); nenhuma origem, nem do mesmo site, consegue enquadrar a página.

**CSRF.** `/consent` e `/handoff` só aceitam `Origin` exata do D&Dicas (a origem pública da requisição ou a de
`NEXT_PUBLIC_APP_URL`/`AUTH_URL`/`NEXTAUTH_URL`); outra origem do mesmo site (subdomínio), a origem do próprio app,
`Sec-Fetch-Site` diferente de `same-origin` ou `Origin` ausente respondem 403 `CROSS_ORIGIN_FORBIDDEN`. Corpo que não é
JSON responde 415 (JSON força o preflight, que essas rotas nunca liberam). O `/handoff` ainda exige o `consentToken`
(`server/consent-token.ts`): HMAC do `AUTH_SECRET`, 10 min, ligado ao usuário efetivo, ao ator real, ao app, ao
`channelId` e ao `nonce`; fora disso, 403 `CONSENT_INVALID`. Sem CORS, só a própria página lê a resposta do `/consent`.

Limitação conhecida: o "Criar conta" do `SignIn` não volta para `/conectar` (igual à bridge do Owlbear).

## Token de handoff

`server/handoff-token.ts`: HMAC-SHA256 do `AUTH_SECRET`, validade de **5 min**, payload
`{ purpose: "external-app-auth-handoff", sub, aud (id do app), jti, channelId, nonce, iat, exp }`. O `purpose` próprio
faz o verificador do Owlbear recusar este token e vice-versa. **Uso único:** a troca grava o `jti` como `_id` em
`external_app_handoff_uses` (TTL em `expiresAt`); chave duplicada = já usado. A unicidade vem do índice `_id`, que
existe desde a criação da coleção, sem depender de um índice secundário ainda em construção.

## Contrato para os apps consumidores

1. Gere `channelId` (≥ 22 caracteres base64url, ≥ 128 bits) e `nonce` (≥ 16).
2. No navegador: `GET {dndicas}/api/external-apps/connect-config?app=<clientId>` (CORS liberado só para as
   `allowedOrigins` do app, inclusive no 503 `REALTIME_UNAVAILABLE`; outra origem não recebe
   `Access-Control-Allow-Origin` e o preflight responde 403):

   ```json
   { "success": true, "data": {
       "app": { "clientId": "bardin", "name": "Bardin" },
       "pusher": { "key": "…", "cluster": "…" },
       "channelPrefix": "app-auth",
       "events": { "ready": "app-auth-ready", "completed": "app-auth-completed" },
       "connectUrl": "https://<dndicas>/conectar" } }
   ```
3. Assine o canal público `app-auth-{channelId}` com essa configuração do Pusher e abra
   `connectUrl?app=<clientId>&channelId=…&nonce=…` numa aba nova.
4. Ao receber `app-auth-ready` `{ handoffToken, nonce }`, confira o `nonce` e mande o token ao **servidor** do app.
5. No servidor: `POST {dndicas}/api/external-apps/exchange` com `Authorization: Bearer dndicas_app_…` e
   `{ "handoffToken": "…" }`. Sucesso: `200 { "success": true, "data": { "userId", "name", "email", "image" } }`
   (`userId` = `User._id` hex, estável; `name` = nome ou username; `image` = avatar ou `null`).

   | HTTP | `code` | Quando |
   | --- | --- | --- |
   | 401 | `INVALID_CREDENTIAL` | Credencial ausente, inválida ou anterior à regeneração |
   | 403 | `APP_INACTIVE` | App desativado |
   | 400 | `INVALID_TOKEN` | Assinatura, formato ou validade (5 min) |
   | 403 | `WRONG_APP` | Token emitido para outro app |
   | 409 | `TOKEN_ALREADY_USED` | Token já trocado |
   | 403 | `USER_INACTIVE` | Usuário inativo ou excluído |

   Ordem: credencial → app ativo → token → app de destino → uso único → usuário. O `jti` é consumido antes da checagem
   do usuário. A troca não tem CORS (`OPTIONS` → 405).
   O Soketi de produção (container `soketi`) não restringe origens (`SOKETI_DEFAULT_APP_ALLOWED_ORIGINS` ausente,
   conferido na DND-82); se passar a restringir, inclua as origens dos apps externos.
6. Depois da troca, o D&Dicas publica `app-auth-completed` `{ nonce, ok: true }` (sem token). Ele marca que a troca
   foi aceita, não que o app recebeu a resposta nem criou a sessão: a página diz só que o D&Dicas aceitou o pedido e
   manda a pessoa voltar ao app.

O token, a credencial e o corpo das trocas nunca vão para log, auditoria ou evento: os logs levam só `clientId`,
`channelId` e o código do erro. Os três endpoints públicos estão no OpenAPI (tag "Apps externos", esquema
`appCredential`).

## Testes

- `tests/backend/external-apps/handoff-token.test.ts`: emissão/verificação, adulteração, expiração, Owlbear × app,
  hash e cifra da credencial.
- `exchange.test.ts`: caminho feliz, uso único, expirado, app errado, credencial inválida/antiga, app inativo, usuário
  inativo/excluído, sem decifrar na autenticação, nada sensível no log.
- `handoff-route.test.ts`: `/handoff` (401, 404, 400, publicação), `/public/[clientId]` e o CORS do `connect-config`.
- `apps-admin.test.ts`: permissões (revelar exige `edit`), criar/listar sem segredo, revelar/regenerar, versão
  otimista, cofre ausente, caixa que não abre e auditoria sem segredo.
- `opex-tools.test.ts`: o Agente Opex não expõe os apps externos.
- `tests/frontend/external-apps/*`: página `/conectar` e o editor (revelar, copiar, fechar, somente leitura).
  Os testes de backend usam `tests/backend/external-apps/mocks.ts` (MongoMemoryServer, Pusher e logger dublês).
