# Monsters Module (Monstros + Meus NPCs)

Com `SheetRollContext`, `NpcPreview` oferece rolagens por atributo e por ação. A [mesa](campaign-combat.md) identifica as ações por grupo e índice na revisão autorizada do bloco. A identidade para alterações de PV é a instância da campanha.

**DND-85:** `components/instances.tsx` fornece seletor com hook de origem injetado, definição de PV, linha expansível, ajustes e confirmação para Owlbear e Campanhas. `NpcPreview.instance` omite o link da entidade; `NpcFormModal.upload` permite manter a imagem em rascunho e desliga IA nesse contexto. O catálogo e os NPCs pessoais são apenas origens para instâncias de campanhas humanas. O `HpDicePanel` aceita `rollRequest`: a animação apresenta a rolagem já gravada na criação da instância.

**Feature**: Catálogo de Monstros D&D 5e + NPCs do usuário  
**Entity Types**: Monstro, NPC  
**Color Theme**: Artifact/Red  
**Icon**: Skull

## Overview

The Monsters module manages D&D 5e monster and NPC stat blocks with CRUD, dashboard stats, global search, rich previews, audit logs, and table/list catalog views. It also hosts a user-scoped "Meus NPCs" section where authenticated users create and manage personal NPCs using the same data model.

## Features

- Os componentes de UI de monstros foram extraídos para versões generalizadas reutilizadas em ambas as seções (catálogo de monstros e Meus NPCs): `NpcFormModal`, `NpcPreview`, `NpcsTable`, `DeleteNpcDialog`. Os componentes `MonsterFormModal`, `MonsterPreview`, `MonstersTable`, `DeleteMonsterDialog` são agora thin wrappers que delegam para os genéricos.
- "Meus NPCs" é uma seção autenticada acessível pelo header (**Fichas › Meus NPCs**) em `/my-npcs`. Usuários criam NPCs vinculados à conta via `UserNpcFormModal`, usando o mesmo formulário de monstros com `sourceDefault="Homebrew"`. Não tem botão "Gerar com IA" nem restrição de admin.
- O modelo `UserNpc` (coleção `user_npcs`) compartilha o mesmo schema do `Monster` e adiciona campo `userId` obrigatório com índice composto único `{userId, name}` (nomes únicos por usuário).
- O formulário de monstros agora reutiliza o `GlassImageUploader` com geração de arte por IA no empty state e na preview já preenchida. A ação envia o JSON inteiro do monstro para `POST /api/core/ai/image`, usa um prompt especializado em estética oficial de D&D com preferência por 1:1 e preenche o campo `image` com a URL persistida no bucket.
- Admins podem usar `Gerar com IA` nos menus de monstros da tabela, da lista em cards e do preview tooltip. A ação usa `EntityGenerationAIModal` com `monsterGenerationAdapter`, progresso via Pusher, candidatos dos arquivos `bestiary-*.json`/`fluff-bestiary-*.json`/`legendarygroups.json`, tradução com o `AiTranslator` (agente Importador 5etools, provedor e modelo configurados em Integrações › Provedores de IA) e comparação de nome, fonte, imagem, resumo, descrição, características e ações. Quando o fluff da fonte não traz imagem, o candidato recebe uma arte gerada por IA pelo agente Gerador de imagens antes de aparecer no comparador. Ao salvar, `/api/admin/entity-generation/monsters/[id]/apply` sobrescreve o stat block pelo candidato e grava audit log como `Monstro`.
- `Monstros` fica na categoria **Catálogo** do header (`/monsters`) e `Meus NPCs` (só logado) na categoria **Fichas** (`/my-npcs`), em `src/lib/config/navigation.ts`.
- Monster form classification autocompletes fill their row, numeric combat fields use immediate masks, optional speeds can be added as empty fields, and list custom values render beside the section title.
- Challenge Rating uses the same masked field style as combat numbers, preserving string CR values with `/` and `-` while keeping XP/proficiency derivation safe for intermediate input.
- New monsters show an empty Challenge Rating field; submit normalizes an empty CR to `"0"` before deriving XP and saving.
- Monster previews render type before size, compact stat cards with inline labels, CR with XP beside it, full attribute names with modifier-first values, and colored damage words in NPC hit rolls.
- Monster mention autocomplete rows show CR and localized monster type metadata, and mention hover previews load the full stat block from `/api/monsters/[id]` before rendering `MonsterPreview`.
- Monster catalog results are sorted alphabetically by name and both list and table views consume the same infinite query; the table loads additional pages through an intersection sentinel.
- Monster and NPC catalog searches preserve Fuse ranking instead of re-sorting results alphabetically after search. Exact matches against translated `name` and `originalName` have equal priority and appear before partial matches.
- Monster tables render the monster image in the first column when available, falling back to the skull icon otherwise; table CA and PV are shown in separate columns, and both table and preview show the derived average PV for numeric or simple dice formulas rounded down while preserving the original formula when applicable.
- Monster preview defenses render localized, capitalized Portuguese damage labels separated by commas while preserving internal damage keys.
- Monster seed data imports every `bestiary-*.json` file under `src/lib/5etools-data/bestiary/`, pairs each source with `fluff-bestiary-*.json` when present, always loads `legendarygroups.json` separately, and translates special textual AC/PV seed values when they contain prose; manual form input for AC remains numeric.
- Bestiary seed translation retries transient invalid/truncated AI JSON before failing, so long monster entries can resume without manual data changes.
- O filtro compartilhado de fontes consome `GET /api/sources?entity=monsters` no catálogo e `GET /api/sources?entity=npcs` em Meus NPCs. Para NPCs, a rota exige autenticação e retorna apenas fontes disponíveis nos NPCs do usuário autenticado. O multiselect exibe nomes completos canônicos e expande aliases legados (`LDM`, `XMM`, etc.) no matching do backend para continuar encontrando registros antigos.
- Monstros e NPCs têm a ação `Copiar para NPC` acima de `Editar` nas listas, tabelas e páginas de detalhe. A ação cria imediatamente um `UserNpc` persistido para o usuário autenticado, usando nome único automático com sufixo `(Cópia)`, navega para `/my-npcs/[slug]?edit=1` do novo NPC e abre o `UserNpcFormModal` em modo edição para ajustes antes de salvar.
- O card de Monstros no dashboard usa `GET /api/stats/entity-usage?entityType=Monstro` e contabiliza NPCs ativos criados em `UserNpcModel` como contexto de uso `NPCs`, mantendo cores e animações de entidade no gráfico compacto.

Core behavior:
- Browse monsters with search, type, size, challenge rating, source, and status filters.
- Create/edit/delete monsters through a glass modal matching the items catalog style.
- Store structured combat stats, attributes, saving throws, skills, senses, defenses, and stat-block action sections.
- Render monsters through the shared entity renderer, floating windows, generic entity pages, and global search; partial global-search results fetch the full monster before preview rendering.

## Data Model

Main fields:
- `name`, `originalName`, `source`, `description`, `image`, `status`
- `type`, `size`, `alignment`
- `armorClass` as a flexible string, `initiative`, `hitPointsFormula`
- `speed`, `flySpeed`, `swimSpeed`, `climbSpeed`
- `attributes`, `savingThrows`, `skills`, `senses`
- `challengeRating`, `experience`, `experienceOverride`, `proficiencyBonusOverride`
- `languages`
- `damageVulnerabilities`, `damageResistances`, `damageImmunities`
- `conditionImmunities`, `conditionImmunityNotes`
- `traits`, `actions`, `bonusActions`, `reactions`, `legendaryActions`, `lairActions`, `regionalEffects`

`NpcParam` is reused by stat-block sections and contains:
- `label`
- `description` as rich HTML
- optional `attackRoll`
- optional `hitRoll`
- optional `usage`
- optional `recharge`

## Derived Rules

Challenge rating drives default XP and proficiency bonus through `monster-calculations.ts`.
Seeded monsters with missing CR are normalized to `"0"` for XP/proficiency derivation.

Overrides:
- `experienceOverride` replaces derived XP.
- `proficiencyBonusOverride` replaces derived proficiency bonus.
- Saving throws and skills derive from attributes plus proficiency, but each entry supports numeric `override`.
- Passive perception derives from Percepção unless `senses.passivePerception` is set.

## API

### Monsters (catálogo admin)
Routes:
- `GET /api/monsters`
- `POST /api/monsters`
- `GET /api/monsters/[id]`
- `PUT /api/monsters/[id]`
- `DELETE /api/monsters/[id]`
- `GET /api/monsters/search`
- `GET /api/stats/monsters`
- `GET /api/sources?entity=monsters`

Mutations require Auth.js auth and create audit logs with `entity: "Monstro"`.

### NPCs do usuário
Routes:
- `GET /api/npcs` — auth required, returns only NPCs of the authenticated user
- `POST /api/npcs` — auth required, attaches `userId` to the NPC
- `GET /api/npcs/[id]` — ownership check
- `PUT /api/npcs/[id]` — ownership check
- `DELETE /api/npcs/[id]` — ownership check
- `POST /api/npcs/copy` — auth required, copia um `Monstro` global ou um NPC próprio para `user_npcs` e retorna o novo NPC
- `GET /api/sources?entity=npcs` — auth required, retorna fontes distintas dos NPCs do usuário autenticado

List filters: `search`, `type`, `size`, `challengeRating`, `status`, `sources`, `page`, `limit`.

## UI

### Generalized components (shared by monsters + NPCs)
- `NpcFormModal` — full stat block form, accepts `onSave`/`isSubmitting` props
- `NpcPreview` — stat block preview, accepts `entityType` prop
- `NpcsTable` — table view, accepts `entityType`/`entityLabel` props
- `DeleteNpcDialog` — delete confirm dialog, accepts `entityLabel` prop

### Monster-specific wrappers
- `MonsterFormModal` → delegates to `NpcFormModal` with `entityLabel="Monstro"`, `sourceDefault="LDM pág. "`
- `MonsterPreview` → delegates to `NpcPreview` with `entityType="Monstro"`
- `MonstersTable` → delegates to `NpcsTable` with `entityType="Monstro"`
- `DeleteMonsterDialog` → delegates to `DeleteNpcDialog` with `entityLabel="Monstro"`
- `MonstersPage`, `MonsterFilters`, `NpcParamPreview`

### NPC-specific components
- `UserNpcFormModal` → delegates to `NpcFormModal` with `entityLabel="NPC"`, `sourceDefault="Homebrew"`
- `NpcsPage` — user NPC page (no AI generation, no admin guard on create)
- `useNpcsPage` hook

Global integrations:
- `entityColors.Monstro`, `entityColors.NPC`
- `ENTITY_PROVIDERS` search provider (Monstro only; NPC is user-scoped)
- `ENTITY_RENDERERS.Monstro`
- `/monsters/[slug]` generic entity page
- `/my-npcs/[slug]` user NPC detail page
- `EntityTitleLink` routeMap: `NPC → "my-npcs"`, `Monstro → "monsters"`
- `EntityTitleLink` primes React Query detail caches for both monster and NPC title navigation; NPC links seed `["npc-detail", slug]` with a list-response-compatible value so `/my-npcs/[slug]` can render immediately while stale data refreshes in background.
- dashboard `MonstersEntityCard`

## Tests

Coverage lives in:
- `tests/frontend/monsters/monster-form-modal.test.tsx`
- `tests/frontend/monsters/monster-async-renderer.test.tsx`
- `tests/frontend/monsters/npc-components.test.tsx` — NpcPreview + NpcsTable
- `tests/frontend/monsters/npc-detail-page.test.tsx` — cached NPC detail rendering without loading
- `tests/scripts/seed-data/providers/monsters-provider.test.ts`
- `tests/backend/catalogs/monsters-routes.test.ts`

Run focused checks:

```bash
npx vitest run tests/frontend/monsters tests/backend/catalogs/monsters-routes.test.ts
```
