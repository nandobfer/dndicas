import { randomUUID } from "node:crypto"
import { loggerFor } from "@/lib/logger"
import type { DiceRollResponse } from "@/features/dice-roller/types"
import type { MaddoxGameStreamLine, MaddoxLiveGenerationDto, MaddoxLiveRollDto } from "../game-types"
import { MADDOX_JOB_ABORT_GRACE_MS } from "../constants"
import type { TacticalDraftCombatant } from "./tactical-combat"
import { runInBackground, takeHarnessJob } from "./run-context"

/**
 * Barramento em memória da mesa do Maddox (Maddox 4) — SOMENTE servidor, em `globalThis` (o app roda num processo
 * só e o `next dev` recarrega módulos). Por campanha:
 *
 * - **fila em série**: uma geração do Maddox por vez (narração ou resposta). Evita duas gerações na mesma sessão do
 *   OpenCode e corridas no estado gravado pelas ferramentas;
 * - **gerações ao vivo**: o texto já transmitido, enviado no `snapshot` a quem conecta no meio;
 * - **ouvintes** do stream NDJSON (`GET …/game/stream`);
 * - **jobs ativos**: o token de turno do MCP só vale enquanto o job dele está rodando. Cada job guarda o que é dele
 *   (tipo de geração, rodada de testes) e os testes pedidos pela ferramenta `request_check` (Maddox 5), que só viram
 *   mensagens depois que a narração é gravada — se a geração falhar, eles somem com o job.
 */

type Listener = (line: MaddoxGameStreamLine) => void

interface CampaignHub {
    tail: Promise<void>
    pending: number
    live: Map<string, MaddoxLiveGenerationDto>
    listeners: Set<Listener>
    jobs: Map<string, MaddoxJobState>
    /** Sobe a cada `cancelCampaignJobs` (DND-50): o job que entrou antes dela é pulado quando chega a vez dele. */
    epoch: number
    /** DND-59: respostas e correções (pergunta ou lembrete) na fila ou rodando — o Rolar dos cards espera por elas. */
    reviews: number
}

/** O que a geração faz: narração do turno do mestre (rodada de testes `round`) ou resposta a uma pergunta. */
export interface MaddoxJobMeta {
    plan?: { version: string; chapter?: string; marks: string[]; reached: string[]; protectedIds?: string[] }
    reviewPublication?: (output: string, tool?: { narration?: string }) => Promise<void>
    publicDrafts?: { tool: string; apply: (narration: string) => Promise<void> }[]
    recordPrivateMemories?: (memories: unknown[]) => Promise<void>
    pendingNpc?: Promise<void>
    /** `rest-exchange` (DND-58): o Maddox avalia as trocas pedidas depois de um descanso. `reminder` (DND-59): o Maddox
     * corrige na hora o que o lembrete de um jogador pediu. */
    kind: "narration" | "answer" | "rest-exchange" | "reminder"
    turnNumber: number
    round: number
}

/** Teste pedido pelo narrador durante a geração (ainda não gravado). */
export interface MaddoxDraftCheck {
    memberId: string
    userId: string
    characterId: string
    characterName: string
    sheetId: string | null
    kind: "skill" | "ability" | "save"
    ability: string
    skill: string | null
    dc: number
    mode: "normal" | "advantage" | "disadvantage"
    reason: string
    /** DND-69: prévia dos efeitos de teste da ficha (o que entra e o que não entra). */
    effects?: import("../check-effects").MaddoxCheckEffectEntry[]
}

/** Descanso pedido pelo narrador (`start_rest`, DND-58), gravado logo abaixo da narração. */
export interface MaddoxDraftRest {
    type: "short" | "long"
    outcome: "concluded" | "interrupted"
    description: string
    interruption: string | null
    characters: { characterId: string; memberId: string; userId: string; sheetId: string; name: string; opex: boolean }[]
}

/** Adversário ou aliado informado pelo narrador (`start_combat`/`update_combat`). */
export interface MaddoxDraftCombatant {
    name: string
    side: "inimigo" | "aliado"
    quantity: number
    description: string
    condition: string
    /** Cria o NPC se ainda não existir (só nomes próprios). */
    registerNpc: boolean
}

/** Recompensa informada pelo narrador em `end_combat` (personagem já resolvido pelo nome). */
export interface MaddoxDraftCombatReward {
    kind: "moedas" | "item" | "outro"
    description: string
    characterId: string | null
    characterName: string | null
    coins: Partial<Record<"po" | "pp" | "pe" | "pc" | "pl", number>> | null
    item: { ref: string; quantity: number } | null
}

/**
 * Evento de combate pedido pelo narrador (Maddox 6). Como os testes, fica no job até a narração ser gerada e só então é
 * aplicado (`applyCombatDrafts`): se a geração falhar, o combate não muda.
 */
export type MaddoxDraftCombatEvent =
    | { type: "start"; title: string; location: string; combatants: MaddoxDraftCombatant[]; tactical?: { surprise: "personagens" | "adversarios" | null; combatants: TacticalDraftCombatant[]; hidden?: { characterId: string; dc: number }[] } }
    | { type: "update"; combatants: (Partial<Omit<MaddoxDraftCombatant, "name">> & { name: string })[]; tactical?: TacticalDraftCombatant[] }
    | {
          type: "end"
          outcome: "vitoria" | "derrota" | "fuga" | "tregua" | "interrompido"
          summary: string
          masterNotes: string
          combatants: { name: string; outcome: "morto" | "derrotado" | "capturado" | "rendeu-se" | "fugiu" | "poupado" | "ileso" }[]
          rewards: MaddoxDraftCombatReward[]
          characterStates: { characterId: string; characterName: string; condition: string }[]
          finalScene: string
      }

/**
 * Imagem da cena pedida pelo narrador (`request_scene_image`, Maddox 10): como os testes, só vira pedido depois que a
 * narração é gravada (ligada a ela); se a geração falhar, some com o job.
 */
export interface MaddoxDraftSceneImage {
    situation: string
    description: string
    caption: string
    characters: string[]
    npcs: string[]
    catalog: { type: string; id: string }[]
}

/** Sugestões de ação pedidas pelo narrador (`suggest_actions`, DND-30) para um personagem. */
export interface MaddoxDraftActionOptions {
    memberId: string
    characterId: string
    characterName: string
    options: string[]
}

interface MaddoxJobState {
    /** Interrupção do job (reinício da campanha, DND-50). */
    controller: AbortController
    meta: MaddoxJobMeta | null
    checks: MaddoxDraftCheck[]
    combat: MaddoxDraftCombatEvent[]
    sceneImage: MaddoxDraftSceneImage | null
    /** Sugestões de ação por personagem (DND-30), gravadas junto com a narração. */
    actionOptions: MaddoxDraftActionOptions[]
    /** NPCs marcados para retrato (`save_npc { gerarRetrato }`), pelo id. */
    npcPortraits: string[]
    /** Combate tático (Maddox 7): cópia de trabalho do combate e das fichas mexida pelas ferramentas dos adversários. */
    workspace: unknown
    /** Geração ao vivo deste job (os dados dos adversários vão para ela, DND-25). */
    liveId: string | null
    /** Lembranças reivindicadas por esta geração e a decisão do Maddox sobre cada uma (DND-25). */
    reminders: MaddoxDraftReminder[]
    /** NPCs Opex (DND-27): decisões já consultadas nesta geração (pelo id do NPC) e as falhas do agente. */
    opexNpcConsults: Map<string, unknown>
    opexNpcFailures: MaddoxDraftOpexNpcFailure[]
    /** Progressão de nível (DND-56): marco, declaração, XP e capítulo, gravados depois da fala. */
    progression: MaddoxDraftProgression
    /** Descanso pedido nesta narração (DND-58; um por narração). */
    rest: MaddoxDraftRest | null
}

/** Progressão de nível pedida pelo narrador na geração (DND-56), aplicada depois de a fala ser gravada. */
export interface MaddoxDraftProgression {
    /** Marco positivo decidido nesta geração (vira orientação para a próxima narração se não for declarado). */
    milestone: { trigger: string; reason: string } | null
    /** Gatilhos já avaliados nesta geração (o fim do combate não é avaliado de novo depois). */
    evaluated: string[]
    /** Combates encerrados nesta geração cuja decisão do marco já rodou. */
    evaluatedCombats: string[]
    declare: { reason: string; offMilestone: boolean; trigger: string } | null
    /** DND-70: `combatId` = a concessão liquida a XP pendente daquele combate (uma vez); `requestedBy` = quem perguntou (resposta). */
    grants: { entries: { characterId: string; amount: number }[]; reason: string; combatId?: string; requestedBy?: string | null }[]
    chapter: { title: string; summary: string } | null
    /** Marco pendente entregue a esta narração (`at` dele): sai depois de a fala ser gravada. */
    claimedMilestoneAt: Date | null
    /** Subidas por XP que esta narração recebeu para narrar. */
    claimedLevelUps: string[]
}

export const emptyDraftProgression = (): MaddoxDraftProgression => ({ milestone: null, evaluated: [], evaluatedCombats: [], declare: null, grants: [], chapter: null, claimedMilestoneAt: null, claimedLevelUps: [] })

/** Agente de um NPC Opex que não respondeu nesta geração (o Maddox decidiu por ele); o motivo só vai ao dono. */
export interface MaddoxDraftOpexNpcFailure {
    npcId: string
    npcName: string
    error: string
}

/** Lembrança considerada pela geração: `memory` = guardar como memória (aplicado depois de a narração ser gravada). */
export interface MaddoxDraftReminder {
    id: string
    characterName: string
    text: string
    memory: { kind: string; title: string; text: string; visibility: "players" | "master" } | null
    decided: boolean
    /**
     * DND-74: resultado curto da lembrança para a linha "Lembrança injetada: …" (só no "Conversar com o Mestre"; `null` =
     * sem linha).
     */
    result?: string | null
    /** DND-74: é uma conversa com o mestre (a linha de resultado e o balão opcional valem só para ela). */
    talk?: boolean
}

const log = loggerFor({ module: "maddox", feature: "game-live" })

const globalHub = globalThis as unknown as { __maddoxGameHub?: Map<string, CampaignHub>; __maddoxAbortedJobs?: Set<string> }
const hubs: Map<string, CampaignHub> = (globalHub.__maddoxGameHub ??= new Map())
/** Jobs interrompidos pelo reinício (DND-50): a geração que ainda roda em segundo plano não grava pelas ferramentas. */
const abortedJobs: Set<string> = (globalHub.__maddoxAbortedJobs ??= new Set())
const ABORTED_JOBS_MAX = 500

function hubOf(campaignId: string): CampaignHub {
    let hub = hubs.get(campaignId)
    if (!hub) {
        hub = { tail: Promise.resolve(), pending: 0, live: new Map(), listeners: new Set(), jobs: new Map(), epoch: 0, reviews: 0 }
        hubs.set(campaignId, hub)
    }
    return hub
}

/** Hub sem fila, ao vivo nem ouvintes sai do mapa (não acumula campanhas antigas). */
function prune(campaignId: string) {
    const hub = hubs.get(campaignId)
    if (hub && hub.pending === 0 && hub.live.size === 0 && hub.listeners.size === 0) hubs.delete(campaignId)
}

function emit(campaignId: string, line: MaddoxGameStreamLine) {
    for (const listener of hubs.get(campaignId)?.listeners ?? []) {
        try {
            listener(line)
        } catch {
            // ouvinte com problema não derruba os demais
        }
    }
}

export interface MaddoxJob {
    jobId: string
    /** Abortado quando a campanha é reiniciada (DND-50): o job deve parar e não gravar mais nada. */
    signal: AbortSignal
}

/** Resolve quando o sinal aborta (a fila não espera um job interrompido que ignore o sinal). */
const whenAborted = (signal: AbortSignal) =>
    new Promise<"aborted">((resolve) => {
        if (signal.aborted) resolve("aborted")
        else signal.addEventListener("abort", () => resolve("aborted"), { once: true })
    })

/**
 * Põe uma geração na fila da campanha (uma por vez). Devolve a promessa do job, que nunca rejeita: a falha é
 * logada (o job deve tratar e gravar as próprias falhas). Um job interrompido por `cancelCampaignJobs` libera a fila na
 * hora, mesmo que ainda não tenha terminado; o que entrou antes da interrupção e ainda não rodou é pulado.
 */
export function enqueueMaddoxJob(campaignId: string, label: string, run: (job: MaddoxJob) => Promise<void>, meta: MaddoxJobMeta | null = null): Promise<void> {
    const hub = hubOf(campaignId)
    hub.pending += 1
    const review = isReviewMeta(meta)
    if (review) hub.reviews += 1
    const jobId = randomUUID()
    const epoch = hub.epoch
    const next = hub.tail.then(async () => {
        if (hub.epoch !== epoch) {
            hub.pending -= 1
            if (review) hub.reviews -= 1
            prune(campaignId)
            log.info({ campaignId, job: label }, "[maddox] geração da mesa descartada: a campanha foi reiniciada")
            return
        }
        const controller = new AbortController()
        hub.jobs.set(jobId, { controller, meta, checks: [], combat: [], sceneImage: null, actionOptions: [], npcPortraits: [], workspace: null, liveId: null, reminders: [], opexNpcConsults: new Map(), opexNpcFailures: [], progression: emptyDraftProgression(), rest: null })
        try {
            // DND-28: o job é "segundo plano" (pode esperar o mestre do terminal), mesmo enfileirado por uma ferramenta do MCP.
            const work = runInBackground({ jobId, campaignId }, () => run({ jobId, signal: controller.signal }))
            // O job que segue rodando depois da interrupção não derruba o processo com uma rejeição solta.
            work.catch(() => undefined)
            const outcome = await Promise.race([work, whenAborted(controller.signal)])
            // DND-28: o job gravou o que o terminal enviou: os resultados aceitos dele viram concluídos.
            if (takeHarnessJob(jobId) && outcome !== "aborted") await import("./harness-tasks").then(({ completeJobHarnessTasks }) => completeJobHarnessTasks(campaignId, jobId))
            if (outcome === "aborted") {
                // A vaga só é liberada quando o job interrompido termina (o que ele gravar no meio sai na limpeza que vem
                // depois na fila), com uma folga curta de teto para um job que ignore o sinal.
                let timer: ReturnType<typeof setTimeout> | null = null
                const settled = await Promise.race([work.then(() => true, () => true), new Promise<false>((resolve) => (timer = setTimeout(() => resolve(false), MADDOX_JOB_ABORT_GRACE_MS)))])
                if (timer) clearTimeout(timer)
                if (settled) log.info({ campaignId, job: label }, "[maddox] geração da mesa interrompida: a campanha foi reiniciada")
                else log.warn({ campaignId, job: label, graceMs: MADDOX_JOB_ABORT_GRACE_MS }, "[maddox] geração interrompida não terminou dentro da folga: a fila segue sem ela")
            }
        } catch (error) {
            log.error({ err: error instanceof Error ? error.message : String(error), campaignId, job: label }, "[maddox] falha numa geração da mesa")
        } finally {
            hub.jobs.delete(jobId)
            hub.pending -= 1
            if (review) hub.reviews -= 1
            prune(campaignId)
        }
    })
    hub.tail = next
    return next
}

const isReviewMeta = (meta: MaddoxJobMeta | null) => meta?.kind === "answer" || meta?.kind === "reminder"

/** DND-59: o mestre está respondendo ou corrigindo (pergunta ou lembrete na fila ou rodando): o Rolar dos cards espera. */
export function hasPendingReview(campaignId: string): boolean {
    return (hubs.get(campaignId)?.reviews ?? 0) > 0
}

/** Há geração do Maddox na fila ou rodando neste processo. */
export function isCampaignBusy(campaignId: string): boolean {
    return (hubs.get(campaignId)?.pending ?? 0) > 0
}

/** Espera a fila da campanha esvaziar (inclusive jobs enfileirados por outros jobs). */
export async function waitForCampaignIdle(campaignId: string): Promise<void> {
    for (;;) {
        const hub = hubs.get(campaignId)
        if (!hub || hub.pending === 0) return
        await hub.tail
    }
}

export function isActiveMaddoxJob(campaignId: string, jobId: string): boolean {
    return hubs.get(campaignId)?.jobs.has(jobId) ?? false
}

/** O job foi interrompido pelo reinício da campanha (DND-50). */
export function isAbortedMaddoxJob(jobId: string): boolean {
    return abortedJobs.has(jobId)
}

/** Sinal de interrupção do job em andamento (`null` = o job já terminou ou foi interrompido). */
export function maddoxJobSignal(campaignId: string, jobId: string): AbortSignal | null {
    return hubs.get(campaignId)?.jobs.get(jobId)?.controller.signal ?? null
}

/**
 * Reinício da campanha (DND-50): interrompe o job em andamento (sinal abortado; ele deixa de ser um job ativo, então o
 * token de turno do MCP e as ferramentas param de valer), descarta os que esperam a vez e encerra as gerações ao vivo.
 * Devolve quantos jobs foram afetados.
 */
export function cancelCampaignJobs(campaignId: string): number {
    const hub = hubs.get(campaignId)
    if (!hub) return 0
    hub.epoch += 1
    const affected = hub.pending
    for (const [jobId, job] of hub.jobs) {
        job.controller.abort()
        abortedJobs.add(jobId)
    }
    while (abortedJobs.size > ABORTED_JOBS_MAX) abortedJobs.delete(abortedJobs.values().next().value!)
    hub.jobs.clear()
    for (const live of hub.live.values()) emit(campaignId, { type: "live-end", liveId: live.liveId, messageId: null, error: null })
    hub.live.clear()
    prune(campaignId)
    return affected
}

/** Rascunhos de um job guardados antes de o mestre do terminal mexer neles (DND-28). */
export interface MaddoxJobDraftSnapshot {
    checks: MaddoxDraftCheck[]
    combat: MaddoxDraftCombatEvent[]
    sceneImage: MaddoxDraftSceneImage | null
    actionOptions: MaddoxDraftActionOptions[]
    npcPortraits: string[]
    workspace: unknown
    reminders: MaddoxDraftReminder[]
    opexNpcConsults: Map<string, unknown>
    opexNpcFailures: MaddoxDraftOpexNpcFailure[]
    progression: MaddoxDraftProgression
    rest: MaddoxDraftRest | null
}

/**
 * DND-28: cópia dos rascunhos do job antes de a tarefa ir ao terminal. Se a campanha voltar ao Maddox do servidor no meio,
 * `restoreJobDrafts` desfaz o que o harness pediu pelas ferramentas (testes, combate, sugestões…) antes de o servidor gerar.
 */
export function snapshotJobDrafts(campaignId: string, jobId: string): MaddoxJobDraftSnapshot | null {
    const job = hubs.get(campaignId)?.jobs.get(jobId)
    if (!job) return null
    return {
        checks: [...job.checks],
        combat: [...job.combat],
        sceneImage: job.sceneImage,
        actionOptions: [...job.actionOptions],
        npcPortraits: [...job.npcPortraits],
        workspace: job.workspace,
        reminders: job.reminders.map((item) => ({ ...item })),
        opexNpcConsults: new Map(job.opexNpcConsults),
        opexNpcFailures: [...job.opexNpcFailures],
        progression: { ...job.progression, evaluated: [...job.progression.evaluated], evaluatedCombats: [...job.progression.evaluatedCombats], grants: [...job.progression.grants], claimedLevelUps: [...job.progression.claimedLevelUps] },
        rest: job.rest,
    }
}

/**
 * DND-28: rascunhos que a geração do mestre produziu pelas ferramentas (testes, combate, imagem, sugestões, retratos,
 * falhas de NPC Opex, progressão, descanso e a cópia de trabalho do combate tático), num objeto simples para gravar junto ao
 * resultado aceito do terminal. As lembranças e as consultas aos NPCs Opex são preparadas antes da geração e ficam fora.
 */
export function serializeJobDrafts(campaignId: string, jobId: string): Record<string, unknown> | null {
    const snapshot = snapshotJobDrafts(campaignId, jobId)
    if (!snapshot) return null
    // A cópia de trabalho do combate ganha uma chave estável (o mesmo objeto do job): a gravação a registra no combate e a
    // retomada com a mesma cópia não reaplica o dano.
    if (snapshot.workspace && typeof snapshot.workspace === "object") (snapshot.workspace as { commitKey?: string }).commitKey ??= randomUUID()
    return {
        checks: snapshot.checks,
        combat: snapshot.combat,
        sceneImage: snapshot.sceneImage,
        actionOptions: snapshot.actionOptions,
        npcPortraits: snapshot.npcPortraits,
        workspace: snapshot.workspace,
        opexNpcFailures: snapshot.opexNpcFailures,
        progression: snapshot.progression,
        rest: snapshot.rest,
    }
}

/** DND-28: devolve ao job da retomada os rascunhos gravados com o resultado aceito (`serializeJobDrafts`). */
export function applyJobDrafts(campaignId: string, jobId: string, drafts: Record<string, unknown>): void {
    const job = hubs.get(campaignId)?.jobs.get(jobId)
    if (!job) return
    const current = snapshotJobDrafts(campaignId, jobId)!
    restoreJobDrafts(campaignId, jobId, {
        ...current,
        checks: (drafts.checks as MaddoxDraftCheck[] | undefined) ?? current.checks,
        combat: (drafts.combat as MaddoxDraftCombatEvent[] | undefined) ?? current.combat,
        sceneImage: (drafts.sceneImage as MaddoxDraftSceneImage | null | undefined) ?? current.sceneImage,
        actionOptions: (drafts.actionOptions as MaddoxDraftActionOptions[] | undefined) ?? current.actionOptions,
        npcPortraits: (drafts.npcPortraits as string[] | undefined) ?? current.npcPortraits,
        workspace: drafts.workspace ?? current.workspace,
        opexNpcFailures: (drafts.opexNpcFailures as MaddoxDraftOpexNpcFailure[] | undefined) ?? current.opexNpcFailures,
        progression: (drafts.progression as MaddoxDraftProgression | undefined) ?? current.progression,
        rest: (drafts.rest as MaddoxDraftRest | null | undefined) ?? current.rest,
    })
}

export function restoreJobDrafts(campaignId: string, jobId: string, snapshot: MaddoxJobDraftSnapshot): void {
    const job = hubs.get(campaignId)?.jobs.get(jobId)
    if (!job) return
    job.checks = [...snapshot.checks]
    job.combat = [...snapshot.combat]
    job.sceneImage = snapshot.sceneImage
    job.actionOptions = [...snapshot.actionOptions]
    job.npcPortraits = [...snapshot.npcPortraits]
    // A cópia de trabalho do combate tático nasce na primeira ferramenta dos adversários: a do harness é descartada e o
    // servidor a recarrega do banco.
    job.workspace = snapshot.workspace
    job.reminders = snapshot.reminders.map((item) => ({ ...item }))
    job.opexNpcConsults = new Map(snapshot.opexNpcConsults)
    job.opexNpcFailures = [...snapshot.opexNpcFailures]
    job.progression = snapshot.progression
    job.rest = snapshot.rest
}

/** Tipo e rodada do job em andamento (`null` = job sem metadados ou que já terminou). */
export function maddoxJobMeta(campaignId: string, jobId: string): MaddoxJobMeta | null {
    return hubs.get(campaignId)?.jobs.get(jobId)?.meta ?? null
}

/** Testes já pedidos neste job (para validar duplicados). */
export function jobDraftChecks(campaignId: string, jobId: string): readonly MaddoxDraftCheck[] {
    return hubs.get(campaignId)?.jobs.get(jobId)?.checks ?? []
}

/** Guarda um teste pedido pelo narrador no job em andamento; `false` se o job não está rodando. */
export function addDraftCheck(campaignId: string, jobId: string, check: MaddoxDraftCheck): boolean {
    const job = hubs.get(campaignId)?.jobs.get(jobId)
    if (!job) return false
    job.checks.push(check)
    return true
}

/** Retira os testes pedidos no job (depois de gravar a narração). */
export function takeDraftChecks(campaignId: string, jobId: string): MaddoxDraftCheck[] {
    const job = hubs.get(campaignId)?.jobs.get(jobId)
    if (!job) return []
    const checks = job.checks
    job.checks = []
    return checks
}

/** Descanso já pedido neste job (DND-58). */
export function jobDraftRest(campaignId: string, jobId: string): MaddoxDraftRest | null {
    return hubs.get(campaignId)?.jobs.get(jobId)?.rest ?? null
}

/** Guarda o descanso pedido pelo narrador; `false` se o job não está rodando ou já tem um descanso. */
export function setDraftRest(campaignId: string, jobId: string, rest: MaddoxDraftRest): boolean {
    const job = hubs.get(campaignId)?.jobs.get(jobId)
    if (!job || job.rest) return false
    job.rest = rest
    return true
}

/** Retira o descanso do job (depois de gravar a narração). */
export function takeDraftRest(campaignId: string, jobId: string): MaddoxDraftRest | null {
    const job = hubs.get(campaignId)?.jobs.get(jobId)
    if (!job) return null
    const rest = job.rest
    job.rest = null
    return rest
}

/** Eventos de combate já pedidos neste job (o estado do combate considera banco + rascunho). */
export function jobDraftCombat(campaignId: string, jobId: string): readonly MaddoxDraftCombatEvent[] {
    return hubs.get(campaignId)?.jobs.get(jobId)?.combat ?? []
}

/** Guarda um evento de combate no job em andamento; `false` se o job não está rodando. */
export function addDraftCombat(campaignId: string, jobId: string, event: MaddoxDraftCombatEvent): boolean {
    const job = hubs.get(campaignId)?.jobs.get(jobId)
    if (!job) return false
    job.combat.push(event)
    return true
}

/** Retira os eventos de combate do job (antes de gravar a narração). */
export function takeDraftCombat(campaignId: string, jobId: string): MaddoxDraftCombatEvent[] {
    const job = hubs.get(campaignId)?.jobs.get(jobId)
    if (!job) return []
    const events = job.combat
    job.combat = []
    return events
}

/** Imagem da cena já pedida neste job (uma por narração). */
export function jobDraftSceneImage(campaignId: string, jobId: string): MaddoxDraftSceneImage | null {
    return hubs.get(campaignId)?.jobs.get(jobId)?.sceneImage ?? null
}

/** Guarda a imagem pedida pelo narrador no job em andamento; `false` se o job não está rodando. */
export function setDraftSceneImage(campaignId: string, jobId: string, image: MaddoxDraftSceneImage): boolean {
    const job = hubs.get(campaignId)?.jobs.get(jobId)
    if (!job) return false
    job.sceneImage = image
    return true
}

/** Guarda as sugestões de um personagem no job em andamento (substitui as anteriores dele); `false` se o job não está rodando. */
export function setDraftActionOptions(campaignId: string, jobId: string, entry: MaddoxDraftActionOptions): boolean {
    const job = hubs.get(campaignId)?.jobs.get(jobId)
    if (!job) return false
    job.actionOptions = [...job.actionOptions.filter((item) => item.memberId !== entry.memberId), entry]
    return true
}

/** Retira as sugestões de ação pedidas no job (ao gravar a narração). */
export function takeDraftActionOptions(campaignId: string, jobId: string): MaddoxDraftActionOptions[] {
    const job = hubs.get(campaignId)?.jobs.get(jobId)
    if (!job) return []
    const taken = job.actionOptions
    job.actionOptions = []
    return taken
}

/** Marca um NPC para retrato no job em andamento; `false` se o job não está rodando. */
export function addDraftNpcPortrait(campaignId: string, jobId: string, npcId: string): boolean {
    const job = hubs.get(campaignId)?.jobs.get(jobId)
    if (!job) return false
    if (!job.npcPortraits.includes(npcId)) job.npcPortraits.push(npcId)
    return true
}

/** Retira a imagem e os retratos pedidos no job (depois de gravar a narração). */
export function takeDraftImages(campaignId: string, jobId: string): { sceneImage: MaddoxDraftSceneImage | null; npcPortraits: string[] } {
    const job = hubs.get(campaignId)?.jobs.get(jobId)
    if (!job) return { sceneImage: null, npcPortraits: [] }
    const taken = { sceneImage: job.sceneImage, npcPortraits: job.npcPortraits }
    job.sceneImage = null
    job.npcPortraits = []
    return taken
}

/** Cópia de trabalho do combate tático deste job (`null` = ainda não carregada ou o job terminou). */
export function jobWorkspace<T>(campaignId: string, jobId: string): T | null {
    return (hubs.get(campaignId)?.jobs.get(jobId)?.workspace as T | undefined) ?? null
}

export function setJobWorkspace(campaignId: string, jobId: string, workspace: unknown): boolean {
    const job = hubs.get(campaignId)?.jobs.get(jobId)
    if (!job) return false
    job.workspace = workspace
    return true
}

/** Retira a cópia de trabalho do job (aplicada depois de a narração ser gerada). */
export function takeJobWorkspace<T>(campaignId: string, jobId: string): T | null {
    const job = hubs.get(campaignId)?.jobs.get(jobId)
    if (!job) return null
    const workspace = job.workspace as T | null
    job.workspace = null
    return workspace
}

/** Lembranças que esta geração considera (reivindicadas no começo dela). */
export function setJobReminders(campaignId: string, jobId: string, reminders: MaddoxDraftReminder[]): boolean {
    const job = hubs.get(campaignId)?.jobs.get(jobId)
    if (!job) return false
    job.reminders = reminders
    return true
}

export function jobReminders(campaignId: string, jobId: string): MaddoxDraftReminder[] {
    return hubs.get(campaignId)?.jobs.get(jobId)?.reminders ?? []
}

/** Decisão já consultada do NPC Opex neste job (`undefined` = ainda não). */
export function jobOpexNpcConsult<T>(campaignId: string, jobId: string, npcId: string): T | undefined {
    return hubs.get(campaignId)?.jobs.get(jobId)?.opexNpcConsults.get(npcId) as T | undefined
}

/** Quantos NPCs Opex já foram consultados neste job. */
export function jobOpexNpcConsultCount(campaignId: string, jobId: string): number {
    return hubs.get(campaignId)?.jobs.get(jobId)?.opexNpcConsults.size ?? 0
}

export function setJobOpexNpcConsult(campaignId: string, jobId: string, npcId: string, decision: unknown): boolean {
    const job = hubs.get(campaignId)?.jobs.get(jobId)
    if (!job) return false
    job.opexNpcConsults.set(npcId, decision)
    return true
}

/** Solta a reserva de uma consulta que falhou por inteiro (o NPC não existe, está morto ou não é Opex): a vaga volta. */
export function deleteJobOpexNpcConsult(campaignId: string, jobId: string, npcId: string): boolean {
    return hubs.get(campaignId)?.jobs.get(jobId)?.opexNpcConsults.delete(npcId) ?? false
}

/**
 * Liga a reserva feita pelo nome pedido à chave do NPC (DND-44): a consulta continua valendo uma vaga só no teto e passa a
 * ser a mesma vista pelo narrador do combate, que guarda pela chave do NPC.
 */
export function linkJobOpexNpcConsult(campaignId: string, jobId: string, slot: string, npcId: string): boolean {
    const job = hubs.get(campaignId)?.jobs.get(jobId)
    if (!job) return false
    const value = job.opexNpcConsults.get(slot)
    job.opexNpcConsults.delete(slot)
    if (value !== undefined) job.opexNpcConsults.set(npcId, value)
    return true
}

/** Registra a falha do agente de um NPC Opex no job (uma por NPC); `false` se o job não está rodando. */
export function addDraftOpexNpcFailure(campaignId: string, jobId: string, failure: MaddoxDraftOpexNpcFailure): boolean {
    const job = hubs.get(campaignId)?.jobs.get(jobId)
    if (!job) return false
    job.opexNpcFailures = [...job.opexNpcFailures.filter((item) => item.npcId !== failure.npcId), failure]
    return true
}

/** Retira as falhas dos NPCs Opex do job (gravadas na própria narração). */
export function takeDraftOpexNpcFailures(campaignId: string, jobId: string): MaddoxDraftOpexNpcFailure[] {
    const job = hubs.get(campaignId)?.jobs.get(jobId)
    if (!job) return []
    const taken = job.opexNpcFailures
    job.opexNpcFailures = []
    return taken
}

/** Dado de um adversário rolado durante a geração: vai para a geração ao vivo do job (`snapshot` inclui os já rolados). */
export function emitLiveRoll(campaignId: string, jobId: string, roll: MaddoxLiveRollDto): boolean {
    const hub = hubs.get(campaignId)
    const liveId = hub?.jobs.get(jobId)?.liveId
    const live = liveId ? hub?.live.get(liveId) : undefined
    if (!live) return false
    live.rolls = [...(live.rolls ?? []), roll]
    emit(campaignId, { type: "live-roll", liveId: live.liveId, roll })
    return true
}

/** Avisa as mesas que um dado do servidor (salvaguarda de um adversário) saiu num card de ação (todos veem rolar). */
export function emitCombatStepRolled(campaignId: string, messageId: string, stepIndex: number, roll: DiceRollResponse): void {
    emit(campaignId, { type: "combat-step-rolled", messageId, stepIndex, roll })
}

/** Avisa as mesas abertas que uma rolagem do combate tático saiu (todos repetem a animação). */
export function emitCombatRolled(campaignId: string, messageId: string, roll: DiceRollResponse): void {
    emit(campaignId, { type: "combat-rolled", messageId, roll })
}

/** Avisa as mesas abertas que um dado de vida foi rolado no descanso (DND-58; todos veem o dado). */
export function emitRestRolled(campaignId: string, messageId: string, characterId: string, roll: DiceRollResponse): void {
    emit(campaignId, { type: "rest-rolled", messageId, characterId, roll })
}

/** Avisa as mesas abertas que um teste foi rolado (todos repetem a animação com o resultado oficial). */
export function emitCheckRolled(campaignId: string, messageId: string, roll: DiceRollResponse): void {
    emit(campaignId, { type: "check-rolled", messageId, roll })
}

export interface LiveSink {
    liveId: string
    delta(text: string): void
    tool(running: boolean): void
    replace(text: string): void
    end(result: { messageId: string | null; error: string | null }): void
}

/** Começa uma geração ao vivo (todos os ouvintes recebem `live-start`). */
export function beginLive(campaignId: string, input: Pick<MaddoxLiveGenerationDto, "kind" | "turnNumber" | "replyToId">, jobId: string | null = null): LiveSink {
    const hub = hubOf(campaignId)
    const live: MaddoxLiveGenerationDto = { liveId: randomUUID(), ...input, text: "", tool: false, startedAt: new Date().toISOString(), rolls: [] }
    hub.live.set(live.liveId, live)
    const job = jobId ? hub.jobs.get(jobId) : undefined
    if (job) job.liveId = live.liveId
    emit(campaignId, { type: "live-start", live: { ...live } })
    let ended = false
    return {
        liveId: live.liveId,
        delta(text) {
            if (ended || !text || !hubs.get(campaignId)?.live.has(live.liveId)) return
            live.text += text
            emit(campaignId, { type: "delta", liveId: live.liveId, text })
        },
        replace(text) {
            if (ended || live.text === text || !hubs.get(campaignId)?.live.has(live.liveId)) return
            live.text = text
            emit(campaignId, { type: "live-text", liveId: live.liveId, text })
        },
        tool(running) {
            if (ended || live.tool === running || !hubs.get(campaignId)?.live.has(live.liveId)) return
            live.tool = running
            emit(campaignId, { type: "tool", liveId: live.liveId, running })
        },
        end(result) {
            if (ended) return
            ended = true
            // Já encerrada por `cancelCampaignJobs` (reinício): os ouvintes já receberam o fim.
            const removed = hubs.get(campaignId)?.live.delete(live.liveId) ?? false
            if (removed) emit(campaignId, { type: "live-end", liveId: live.liveId, ...result })
            prune(campaignId)
        },
    }
}

export function liveSnapshot(campaignId: string): MaddoxLiveGenerationDto[] {
    return [...(hubs.get(campaignId)?.live.values() ?? [])].map((live) => ({ ...live, rolls: [...(live.rolls ?? [])] }))
}

/** Assina o barramento da campanha; devolve a função de saída. */
export function subscribeGameLive(campaignId: string, listener: Listener): () => void {
    const hub = hubOf(campaignId)
    hub.listeners.add(listener)
    return () => {
        hubs.get(campaignId)?.listeners.delete(listener)
        prune(campaignId)
    }
}

/** Progressão de nível do job em andamento (mutável); `null` se o job não está rodando (DND-56). */
export function jobDraftProgression(campaignId: string, jobId: string): MaddoxDraftProgression | null {
    return hubs.get(campaignId)?.jobs.get(jobId)?.progression ?? null
}

/** Retira a progressão de nível do job (depois de gravar a fala). */
export function takeDraftProgression(campaignId: string, jobId: string): MaddoxDraftProgression {
    const job = hubs.get(campaignId)?.jobs.get(jobId)
    if (!job) return emptyDraftProgression()
    const progression = job.progression
    job.progression = emptyDraftProgression()
    return progression
}
