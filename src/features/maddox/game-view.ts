import { MADDOX_MASTER_RETRY_MS, MADDOX_TURN_PHASE_LABELS } from "./constants"
import type { MaddoxGameMessageDto, MaddoxGameParticipantDto, MaddoxGameStateDto, MaddoxLiveGenerationDto, MaddoxTacticalCombatDto, MaddoxTacticalSlotDto } from "./game-types"

/** Sem Pusher, a mesa recarrega neste intervalo (os outros jogadores não avisam em tempo real). */
export const MADDOX_GAME_POLL_MS = 5000

/** Regras de exibição da mesa (Maddox 3) — módulo PURO, sem React. */

export type MaddoxSeatStatus = "declared" | "waiting" | "offline" | "next-turn" | "preparing" | "watching" | "rolling" | "resting"

export const MADDOX_SEAT_LABELS: Record<MaddoxSeatStatus, string> = {
    declared: "Declarou",
    waiting: "Aguardando",
    offline: "Offline (não conta)",
    "next-turn": "Entra no próximo turno",
    preparing: "Preparando personagem",
    watching: "Na mesa",
    rolling: "Rolando teste",
    resting: "Descansando",
}

/**
 * Situação de um participante no turno: no turno dos jogadores, quem é elegível declarou ou está sendo
 * aguardado (offline não conta para fechar o turno); quem não é elegível entra no próximo turno; quem não
 * concluiu a entrevista está preparando o personagem. Os Personagens Opex não mostram situação na lateral (DND-45):
 * a vez deles aparece no chat (`opexActingView`).
 */
/** Presente na mesa: pelo canal da web (Pusher) ou pelo terminal (MCP, DND-28) — a mesma união que o servidor usa. */
const isOnline = (participant: Pick<MaddoxGameParticipantDto, "userId" | "presence">, presence: { online: ReadonlySet<string> }) => participant.presence === "terminal" || presence.online.has(participant.userId)

export function seatStatus(participant: MaddoxGameParticipantDto, state: Pick<MaddoxGameStateDto, "status" | "turn">, presence: { available: boolean; online: ReadonlySet<string> }): MaddoxSeatStatus {
    if (!participant.ready) return "preparing"
    if (state.status === "active" && state.turn.phase === "master" && state.turn.awaitingChecks && [...state.turn.pendingChecks, ...(state.turn.pendingCombat ?? [])].some((check) => check.memberId === participant.memberId)) return "rolling"
    if (state.status !== "active" || state.turn.phase !== "players") return "watching"
    if (!participant.eligible) return "next-turn"
    // Descanso aberto (DND-58): quem ainda tem parte a concluir aparece "Descansando" (offline conclui sozinho).
    if (!participant.opex && participant.characterName && state.turn.restWaiting?.some((item) => item.characterName === participant.characterName) && (!presence.available || isOnline(participant, presence))) return "resting"
    if (participant.declared) return "declared"
    if (presence.available && !participant.opex && !isOnline(participant, presence)) return "offline"
    return "waiting"
}

/** Quantos elegíveis presentes já declararam (faixa "aguardando X de N"). */
export function turnProgress(state: Pick<MaddoxGameStateDto, "participants">, presence: { available: boolean; online: ReadonlySet<string> }) {
    // Os Personagens Opex (DND-26) agem depois dos humanos: não entram na contagem da faixa.
    const required = state.participants.filter((participant) => !participant.opex && participant.eligible && (participant.declared || !presence.available || isOnline(participant, presence)))
    return { declared: required.filter((participant) => participant.declared).length, total: required.length }
}

/** Motivo de o campo da mesa estar bloqueado para mim (`null` = posso agir). */
export function composerBlockReason(state: Pick<MaddoxGameStateDto, "status" | "turn" | "me">): string | null {
    if (state.status !== "active") return "A campanha não está em andamento."
    if (!state.me.ready) return "Conclua a entrevista de personagem com o Maddox para entrar no jogo."
    if (state.turn.phase === "master" && state.turn.awaitingChecks) {
        return state.turn.pendingChecks.some((check) => check.memberId === state.me.memberId) ? "O Maddox pediu um teste para você: role os dados na conversa." : "O Maddox aguarda os testes pedidos. Aguarde o turno dos jogadores."
    }
    if (state.turn.phase === "master") return "O Maddox está narrando. Aguarde o turno dos jogadores."
    if (state.turn.opexActor && !state.turn.opexActor.combat) return "Os Personagens Opex estão agindo. Aguarde a narração do Maddox."
    if (!state.me.eligible) return "Você entra no jogo a partir do próximo turno."
    return null
}

/** Nomes em lista pt-BR ("Lyra", "Lyra e Doran", "Lyra, Doran e Mira"). */
const listNames = (names: readonly string[]) => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} e ${names[names.length - 1]}`)

/** Faixa do turno dos jogadores no combate tático (Maddox 7): de quem é a vez. */
export function combatBannerText(state: Pick<MaddoxGameStateDto, "turn" | "combat"> & { me?: Pick<MaddoxGameStateDto["me"], "memberId"> }): string {
    const actor = state.turn.combatActor
    if (!actor) return MADDOX_TURN_PHASE_LABELS.players
    const round = state.combat?.tactical?.round ?? 1
    return actor.memberId === state.me?.memberId ? `Combate — rodada ${round}: é a sua vez (${actor.characterName})` : `Combate — rodada ${round}: vez de ${actor.characterName}`
}

/**
 * DND-62: combate tático em andamento com a mesa num turno de jogadores sem vez aberta (ninguém tem o card de ações). O
 * servidor retoma a vez sozinho na leitura da mesa; até o aviso de mudança chegar, a tela mostra a retomada.
 */
export function combatTurnRecovering(state: Pick<MaddoxGameStateDto, "turn" | "combat" | "status">): boolean {
    return state.status === "active" && state.combat?.tactical?.phase === "running" && state.turn.phase === "players" && !state.turn.combatActor && !state.turn.opexActor?.combat
}

/** Faixa do turno dos jogadores em combate tático sem vez aberta (nunca "Turno dos jogadores" com o painel de combate). */
export function combatRecoveringBannerText(state: Pick<MaddoxGameStateDto, "combat">): string {
    return `Combate — rodada ${state.combat?.tactical?.round ?? 1}: retomando a vez…`
}

/** Faixa dos Personagens Opex (DND-26): quem está agindo, ou a falha que trava a mesa. `null` = nenhum Opex na vez. */
export function opexBannerText(state: Pick<MaddoxGameStateDto, "turn" | "status"> & { me?: Pick<MaddoxGameStateDto["me"], "isOwner"> }): string | null {
    const actor = state.status === "active" && state.turn.phase === "players" ? state.turn.opexActor : null
    if (!actor) return null
    if (actor.failed) return `${actor.characterName} (Personagem Opex) não conseguiu agir${actor.error ? `: ${actor.error}` : ""} — ${state.me?.isOwner ? "escolha Tentar de novo ou Pular" : "aguardando o dono da campanha"}`
    return actor.combat ? `Combate: vez de ${actor.characterName} (Personagem Opex), que está escolhendo a ação…` : `Personagens Opex agindo — vez de ${actor.characterName}`
}

/**
 * Balão "agindo…" no chat (DND-45): o Personagem Opex da vez, fora ou dentro do combate tático. Com falha, nada: a
 * faixa do topo e o aviso do dono tratam a mesa parada. `null` = nenhum Opex agindo.
 */
export function opexActingView(state: Pick<MaddoxGameStateDto, "status" | "turn" | "participants">): { memberId: string; characterName: string; portraitUrl: string | null } | null {
    const actor = state.status === "active" && state.turn.phase === "players" ? state.turn.opexActor : null
    if (!actor || actor.failed) return null
    const participant = state.participants.find((item) => item.memberId === actor.memberId)
    return { memberId: actor.memberId, characterName: actor.characterName, portraitUrl: participant?.portraitUrl ?? null }
}

export const opexActingLabel = (name: string) => `${name} está agindo…`

/** Faixa do turno do mestre: narrando, esperando os testes (Maddox 5) ou, depois de uma falha, a espera da nova tentativa. */
export function masterBannerText(state: Pick<MaddoxGameStateDto, "turn" | "master"> & { me?: Pick<MaddoxGameStateDto["me"], "memberId"> }): string {
    // Volta a um turno em andamento (DND-44): a trava é do dono, não do Maddox.
    if (state.turn.rewinding) return "O dono está voltando a mesa a outro turno…"
    // DND-28: o mestre é a IA do terminal do dono e a tarefa dele está aberta.
    if (state.master?.engine === "harness" && state.master.awaitingSince) return `${MADDOX_TURN_PHASE_LABELS.master} — ${awaitingHarnessText(state.master)}`
    if (state.turn.awaitingChecks) {
        // Combate tático: as rolagens e reações pendentes contam junto com os testes.
        const waits = [...state.turn.pendingChecks.map((check) => ({ memberId: check.memberId, characterName: check.characterName })), ...(state.turn.pendingCombat ?? []).map((item) => ({ memberId: item.memberId, characterName: item.characterName }))]
        // Sem ninguém a esperar: o dado dos inimigos rolando ou a pausa entre dois blocos do combate tático (DND-25).
        if (!waits.length) return `${MADDOX_TURN_PHASE_LABELS.master} — o Maddox está narrando…`
        const mine = waits.some((check) => check.memberId === state.me?.memberId)
        const others = [...new Set(waits.filter((check) => check.memberId !== state.me?.memberId).map((check) => check.characterName))]
        if ((state.turn.pendingCombat ?? []).length && !state.turn.pendingChecks.length) {
            if (mine) return `${MADDOX_TURN_PHASE_LABELS.master} — o combate espera uma rolagem ou reação sua${others.length ? ` (e de ${listNames(others)})` : ""}`
            return `${MADDOX_TURN_PHASE_LABELS.master} — aguardando ${listNames(others) || "um jogador"} no combate`
        }
        if (mine) return `${MADDOX_TURN_PHASE_LABELS.master} — o Maddox pediu um teste para você${others.length ? ` (e aguarda ${listNames(others)})` : ""}`
        return `${MADDOX_TURN_PHASE_LABELS.master} — aguardando o teste de ${listNames(others) || "um jogador"}`
    }
    if (state.turn.reviewRetry) return "Aguardando o dono autorizar o reenvio da revisão."
    return state.turn.failed ? `${MADDOX_TURN_PHASE_LABELS.master} — o Maddox teve um problema; tentando de novo em instantes…` : `${MADDOX_TURN_PHASE_LABELS.master} — o Maddox está narrando…`
}

/** DND-28: "aguardando o mestre (terminal de Fulano)…". */
export const awaitingHarnessText = (master: Pick<NonNullable<MaddoxGameStateDto["master"]>, "ownerName">) => `aguardando o mestre (terminal de ${master.ownerName})…`

/** DND-28: selo do mestre quando ele é a IA do terminal do dono; `null` = o Maddox do servidor. */
export function masterSeatLabel(master: MaddoxGameStateDto["master"] | undefined): string | null {
    return master?.engine === "harness" ? `Mestre: IA de ${master.ownerName} (terminal)` : null
}

/** Aviso de reversão visível por este tempo depois de o Maddox do servidor assumir. */
export const MASTER_REVERT_NOTICE_MS = 30 * 60 * 1000

/** DND-28: aviso de que o terminal ficou sem responder e o Maddox do servidor assumiu (recente e ainda no servidor). */
export function masterRevertNotice(master: MaddoxGameStateDto["master"] | undefined, now = Date.now()): string | null {
    if (!master || master.engine !== "server" || !master.revertedAt) return null
    if (now - new Date(master.revertedAt).getTime() > MASTER_REVERT_NOTICE_MS) return null
    return `O terminal de ${master.ownerName} ficou 10 minutos sem responder: o Maddox do servidor assumiu a narração. Para voltar, o dono usa take_master_seat no terminal.`
}

/** `a` é um id de mensagem mais novo que `b` (ObjectIds em hex crescem no tempo; tamanho maior = mais novo). */
export function isNewerMessageId(a: string, b: string): boolean {
    return a.length > b.length || (a.length === b.length && a > b)
}

/**
 * Gerações do Maddox a mostrar: as ao vivo e as que já terminaram até a mensagem gravada chegar à lista (sem
 * piscar entre o fim do stream e a recarga da mesa).
 *
 * Uma geração terminada só espera a mensagem dela enquanto ela é mais nova que tudo o que está carregado (DND-46): se já
 * chegou uma mensagem mais nova, a dela ou chegou junto ou não vai chegar nunca — saiu da mesa numa volta a um turno
 * (descartada ou apagada) — e a bolha não volta. Os ids nascem num único processo, então crescem com o tempo.
 */
export function visibleLiveGenerations(stream: { live: MaddoxLiveGenerationDto[]; settled: (MaddoxLiveGenerationDto & { messageId: string })[] }, messages: readonly Pick<MaddoxGameMessageDto, "id">[]): MaddoxLiveGenerationDto[] {
    const saved = new Set(messages.map((message) => message.id))
    let newest: string | null = null
    for (const message of messages) if (newest === null || isNewerMessageId(message.id, newest)) newest = message.id
    const pending = stream.settled.filter((item) => !saved.has(item.messageId) && (newest === null || isNewerMessageId(item.messageId, newest)))
    return [...pending, ...stream.live]
}

/**
 * Intervalo de recarga da mesa (`false` = só pelo tempo real). Sem Pusher, recarrega sempre. Com Pusher, só
 * quando o turno do mestre está sem geração em andamento — a última tentativa falhou e o servidor não avisa:
 * recarregar no intervalo da nova tentativa faz a retomada, sem laço.
 */
export function gameRefetchInterval(state: Pick<MaddoxGameStateDto, "status" | "turn"> | undefined, realtime: boolean): number | false {
    if (!realtime) return MADDOX_GAME_POLL_MS
    return state?.status === "active" && state.turn.phase === "master" && !state.turn.generating && !state.turn.awaitingChecks ? MADDOX_MASTER_RETRY_MS : false
}

/** Por que o jogador não pode injetar uma lembrança agora (`null` = pode). DND-25. */
/** "Conversar com o Mestre" (DND-74): vale em qualquer fase da campanha em andamento, para quem está pronto. */
export function talkBlockReason(state: Pick<MaddoxGameStateDto, "status"> & { me: Pick<MaddoxGameStateDto["me"], "memberId" | "ready"> }): string | null {
    if (state.status !== "active") return "A campanha não está em andamento."
    if (!state.me.memberId || !state.me.ready) return "Conclua a entrevista de personagem com o Maddox antes de entrar no jogo."
    return null
}

/** Bloco de sugestões de ação abaixo de uma narração (DND-30). */
export interface MaddoxActionOptionsView {
    /** Narração abaixo da qual o bloco aparece. */
    messageId: string
    options: string[]
    /** Sugestão que virou a minha declaração neste turno (`null` = nenhuma). */
    chosen: string | null
    /** Já declarei ou passei: as sugestões ficam visíveis, mas sem ação. */
    disabled: boolean
}

const sameAction = (a: string, b: string) => a.trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR") === b.trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR")

/**
 * Sugestões de ação a mostrar (DND-30): só as da ÚLTIMA narração, e só quando ela é do turno atual, o turno dos jogadores está
 * aberto fora do combate tático e eu posso declarar (pronto e elegível). Depois de declarar, ficam desabilitadas com a escolhida
 * marcada; somem com a narração seguinte (que é outra mensagem) ou quando o turno do mestre começa.
 */
export function actionOptionsView(state: Pick<MaddoxGameStateDto, "status" | "turn" | "me">, messages: readonly Pick<MaddoxGameMessageDto, "id" | "kind" | "turnNumber" | "memberId" | "content" | "actionOptions">[]): MaddoxActionOptionsView | null {
    if (state.status !== "active" || state.turn.phase !== "players" || state.turn.combatActor) return null
    if (!state.me.memberId || !state.me.ready || !state.me.eligible) return null
    const narration = [...messages].reverse().find((message) => message.kind === "narration")
    if (!narration || narration.turnNumber !== state.turn.number || !narration.actionOptions?.length) return null
    const mine = messages.find((message) => message.kind === "declaration" && message.turnNumber === state.turn.number && message.memberId === state.me.memberId)
    return {
        messageId: narration.id,
        options: narration.actionOptions,
        chosen: mine ? (narration.actionOptions.find((option) => sameAction(option, mine.content)) ?? null) : null,
        disabled: state.me.declared,
    }
}

/**
 * Maior id de aviso de volta a um turno (DND-44) entre as mensagens e o já visto (`seen`). Os ids crescem com o tempo
 * (ObjectId em hexadecimal, mesmo tamanho): a mesa reinicia as páginas antigas carregadas só quando surge um aviso mais
 * novo, nunca quando o aviso sai da janela das mensagens recentes.
 */
export function newestRewindNoticeId(messages: readonly Pick<MaddoxGameMessageDto, "id" | "kind">[], seen: string): string {
    let newest = seen
    for (const message of messages) if (message.kind === "rewind" && (message.id.length > newest.length || (message.id.length === newest.length && message.id > newest))) newest = message.id
    return newest
}

/** DND-75: fase do combate tático no título do card da mesa ("Preparando o combate", "Rolando iniciativa", "Combate · Rodada N"). */
export function combatPhaseLabel(combat: Pick<MaddoxTacticalCombatDto, "phase" | "round" | "preparation">): string {
    if (combat.preparation?.active) return "Preparando o combate"
    if (combat.phase === "initiative") return "Rolando iniciativa"
    return `Combate · Rodada ${combat.round}`
}

/** Linha da ordem de iniciativa no card da mesa: o combatente e, quando é personagem de um participante, o assento dele. */
export interface MaddoxCombatSeatView {
    slot: MaddoxTacticalSlotDto
    participant: MaddoxGameParticipantDto | null
}

export type MaddoxTableSeatsView =
    | { mode: "table"; seats: MaddoxGameParticipantDto[] }
    | { mode: "combat"; title: string; label: string; order: MaddoxCombatSeatView[]; outside: MaddoxGameParticipantDto[] }

/**
 * DND-75: um único card de personagens na mesa. Fora do combate tático, os participantes ("Na mesa (N)"); no combate,
 * a ordem de iniciativa do servidor (jogadores e combatentes do mestre), cada personagem ligado ao assento pelo
 * `memberId`, e quem não está na ordem (entrou no meio do combate, sem personagem pronto) em "Fora do combate".
 */
export function tableSeatsView(state: Pick<MaddoxGameStateDto, "participants" | "combat">): MaddoxTableSeatsView {
    const tactical = state.combat?.tactical
    if (!state.combat || !tactical) return { mode: "table", seats: state.participants }
    const byMember = new Map(state.participants.map((participant) => [participant.memberId, participant]))
    const order = tactical.order.map((slot) => ({ slot, participant: slot.kind === "character" && slot.memberId ? (byMember.get(slot.memberId) ?? null) : null }))
    const seated = new Set(order.flatMap((item) => (item.participant ? [item.participant.memberId] : [])))
    return { mode: "combat", title: state.combat.title, label: combatPhaseLabel(tactical), order, outside: state.participants.filter((participant) => !seated.has(participant.memberId)) }
}
