import type { MaddoxGameMessageDto, MaddoxGameStateDto } from "@/features/maddox/game-types"

/**
 * Visão da mesa para o terminal (DND-28): o mesmo `MaddoxGameStateDto` da web, enxuto para caber no contexto da IA do
 * harness — as mensagens mais recentes sem campos vazios e sem URLs de avatar, e um resumo do que é a vez de quem.
 */

export const MCP_GAME_MESSAGES = 20

/** Tira `null`, `undefined`, listas vazias e `portraitUrl` (recursivo nos objetos simples). */
function compact(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(compact)
    if (!value || typeof value !== "object") return value
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) {
        if (item === null || item === undefined || key === "portraitUrl" || key === "avatarUrl") continue
        if (Array.isArray(item) && item.length === 0) continue
        out[key] = compact(item)
    }
    return out
}

export const compactMessage = (message: MaddoxGameMessageDto) => compact(message)

/** Há algo para quem joga fazer agora (a espera de `get_game` termina). */
export function actionableFor(state: MaddoxGameStateDto): boolean {
    if (state.status !== "active") return true
    const me = state.me
    if (state.master?.engine === "harness" && state.master.awaitingSince && me.isOwner) return true
    if (state.turn.pendingChecks.some((check) => check.memberId === me.memberId)) return true
    if ((state.turn.pendingCombat ?? []).some((item) => item.memberId === me.memberId)) return true
    if (state.turn.combatActor?.memberId === me.memberId) return true
    return state.turn.phase === "players" && me.eligible && !me.declared && !state.turn.combatActor
}

export function compactGameState(state: MaddoxGameStateDto, userId: string, limit = MCP_GAME_MESSAGES) {
    const messages = state.messages.slice(-limit)
    const me = state.me
    const myChecks = state.turn.pendingChecks.filter((check) => check.memberId === me.memberId)
    const myCombat = (state.turn.pendingCombat ?? []).filter((item) => item.memberId === me.memberId)
    const combatTurn = state.turn.combatActor?.memberId === me.memberId
    const master = state.master ?? { engine: "server" as const, ownerName: "", awaitingSince: null, task: null, revertedAt: null }
    const next: string[] = []
    if (state.status !== "active") next.push("A campanha não está em andamento.")
    else if (master.engine === "harness" && master.awaitingSince && me.isOwner) next.push(`Há tarefa do mestre aberta (${master.task}): chame get_master_task.`)
    else if (myChecks.length) next.push("Você tem teste pendente: roll_check.")
    else if (myCombat.length) next.push("Você tem rolagem ou reação pendente no combate: get_combat_state.")
    else if (combatTurn) next.push("É a vez do seu personagem no combate: get_combat_state e combat_action / end_combat_turn.")
    else if (state.turn.phase === "players" && me.eligible && !me.declared) next.push("Turno dos jogadores: declare_action ou pass_turn.")
    else if (state.turn.phase === "master") next.push(master.engine === "harness" ? "Turno do mestre: aguardando o mestre do terminal." : "Turno do mestre: o Maddox está narrando.")
    else next.push("Aguardando os outros (Personagens Opex ou a narração).")
    return compact({
        campaignId: state.campaignId,
        name: state.name,
        rigor: state.rigor,
        status: state.status,
        master,
        turn: { ...state.turn, pendingChecks: undefined, pendingCombat: undefined },
        next,
        me: { memberId: me.memberId, isOwner: me.isOwner, ready: me.ready, eligible: me.eligible, declared: me.declared, sheet: me.sheet, levelUps: me.levelUps },
        myPendingChecks: myChecks,
        myPendingCombat: myCombat,
        combatTurn,
        combat: state.combat ? { ...state.combat, tactical: undefined } : null,
        participants: state.participants.map((participant) => ({ memberId: participant.memberId, name: participant.name, characterName: participant.characterName, role: participant.role, opex: participant.opex, ready: participant.ready, eligible: participant.eligible, declared: participant.declared, hp: participant.hp, armorClass: participant.armorClass ? participant.armorClass.value : undefined, presence: participant.userId === userId ? "terminal" : participant.presence })),
        npcs: state.npcs.map((npc) => ({ id: npc.id, name: npc.name, status: npc.status })),
        messages: messages.map(compactMessage),
        hasMore: state.hasMore || state.messages.length > messages.length,
        oldestMessageId: messages[0]?.id ?? null,
    })
}
