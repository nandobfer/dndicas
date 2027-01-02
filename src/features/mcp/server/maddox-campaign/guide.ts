import { MADDOX_HARNESS_IDLE_MS, MADDOX_HARNESS_LEASE_MS } from "@/features/maddox/constants"

/**
 * Guias do MCP das campanhas (DND-28): o mesmo texto vai em `get_started`, nos prompts (`maddox_player_guide`,
 * `maddox_master`) e no resource de regras.
 */

const minutes = (ms: number) => Math.round(ms / 60_000)

export const PLAYER_GUIDE = [
    "# Jogar uma campanha Maddox pelo terminal",
    "Você joga SOZINHO (você é o único humano; Personagens Opex — companheiros jogados pela IA do servidor — podem entrar). A IA deste terminal é o MESTRE da sua campanha; o Maddox do servidor continua como entrevistador e cuida dos Personagens Opex. Dados, testes, combate e regras são sempre do servidor.",
    "",
    "## Fluxo",
    "1. `create_campaign` (nome e rigor) — nasce com o mestre no terminal. Uma campanha criada na web vira terminal com `take_master_seat` (só singleplayer).",
    "2. Entrevista de cenário: `start_interview` kind `scenario`, responda com `send_interview_message` até o Maddox propor a síntese e conclua com `complete_interview`.",
    "3. Seu personagem: `start_interview` kind `character` → `send_interview_message` (cards de atributos/PV: `roll_ability_scores`, `submit_ability_scores`, `roll_hit_points`, `submit_hit_points`) → `complete_interview`.",
    "4. Opcional: `add_opex_character` (e a entrevista dele: `get_opex_interview`, `approve_opex_draft`, `complete_opex_interview`).",
    "5. Confira `preparation` no detalhe: se presente, aguarde `ready`. Se houver preferência ou falha, responda ou retome no lobby. `start_campaign` — a abertura é a primeira tarefa do mestre. O terminal recebe apenas a situação liberada.",
    "6. Laço do jogo: `get_game` (com `waitSeconds`) mostra `next`. Como MESTRE: `get_master_task` → ferramentas do narrador → `submit_narration`/`answer_question`/`submit_task_result`. Como JOGADOR: `declare_action`/`pass_turn`, `roll_check`, `talk_to_master`, e no combate `get_combat_state` → `combat_action` → `roll_combat_action` → `end_combat_turn`.",
    "7. Consulta: `get_campaign_diary`, `search_campaign_history`, `list_known_npcs`, `get_party`.",
    "",
    "## Regras do terminal",
    `- Sem nenhuma chamada sua por ${minutes(MADDOX_HARNESS_IDLE_MS)} minutos com uma tarefa do mestre aberta, o Maddox do servidor assume a campanha; volte com \`take_master_seat\`.`,
    `- O \`taskId\` é o lease da tarefa (${minutes(MADDOX_HARNESS_LEASE_MS)} minutos, renovado a cada chamada com ele).`,
    "- Os erros vêm como `{ error: { code, message } }` em português, com a ação a tomar.",
].join("\n")

export const MASTER_GUIDE = [
    "# Você é o mestre (Maddox) desta campanha, pelo terminal",
    "1. `get_master_task` (com `campaignId`; `waitSeconds` para esperar) entrega a tarefa: leia `instructions` (as regras do Maddox, o estado da campanha, as memórias) e `prompt` (o que aconteceu e o que fazer agora).",
    "2. Use só as ferramentas em `tools`, sempre com `campaignId` e `taskId`. Anotações (estado, NPCs, memórias), testes (`request_check`), combate (`start_combat`, `monster_action`…) e o resto: o servidor valida e rola.",
    "3. Escreva o texto uma vez e envie com a ferramenta de `submitWith` (`submit_narration`, `answer_question` ou `submit_task_result` para as tarefas em JSON).",
    "4. Aprendizados que valem em todas as campanhas: `save_maddox_memory`. O que é desta campanha: `save_memory` (na tarefa).",
    "Nunca invente o resultado de um dado nem decida pelo jogador ou pelos Personagens Opex: o servidor decide por eles e você narra o efeito.",
].join("\n")
