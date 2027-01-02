import { Types } from "mongoose"
import { AcaoAuditoria, recordAudit } from "@/lib/db"
import { loggerFor } from "@/lib/logger"
import { MADDOX_CAMPAIGN_AUDIT_ENTITY, type MaddoxCampaignMemoryKind } from "../constants"
import type { MaddoxTalkInput } from "../game-schemas"
import type { MaddoxGameStateDto } from "../game-types"
import { MaddoxCampaignMessageModel, MaddoxCampaignModel, type IMaddoxCampaignMessage } from "../models"
import { assertMemberCanPlay } from "./campaigns"
import { assertActive, characterOf, getGameState, lastTalkTip, loadAsMember, publishGameChanged } from "./game"
import { isActiveMaddoxJob, isCampaignBusy, jobReminders, setJobReminders, type MaddoxDraftReminder } from "./game-live"

/**
 * Injetar Lembrança (DND-25) — SOMENTE servidor. Um membro pronto envia um texto curto; desde a DND-59 o Maddox o
 * corrige NA HORA num job próprio (`scheduleReminderFix`, com as ferramentas do "Pergunte ao mestre"). O que esse job não
 * resolver (falha, ou uma narração que o pegou antes) a PRÓXIMA narração do Maddox considera (em todos os graus). A narração reivindica as lembranças pendentes no começo (`jobId`): quem envia durante a
 * geração fica para a seguinte. A decisão do Maddox (guardar como memória da campanha ou usar só naquela narração) fica
 * no job (`resolve_reminder`) e só é aplicada depois de a narração ser gravada; se a geração falhar, as lembranças voltam
 * a esperar. Enviar não conta como declaração e não muda o turno.
 *
 * DND-74: a lembrança virou o "Conversar com o Mestre" (`submitTalk`): a mensagem é uma `reminder` com `reminder.talk`,
 * vale em qualquer fase da campanha, continua a conversa do jogador no turno (`replyToId`) e o resultado aparece como a
 * linha compacta `master-fix` ("Lembrança injetada: …", "Teste de X atualizado", "Teste de X cancelado"). A conversa só é
 * tratada pelo job dela (tem as ferramentas de correção): a narração nunca a reivindica. Se a resposta falha (ou o job
 * morre: `reapStaleTalks`), ela fica `failed` e o jogador envia de novo; ela nunca volta a `pending`. As lembranças
 * antigas (sem `talk`) seguem como estavam: falha devolve a `pending` e a próxima narração as considera.
 */

const log = loggerFor({ module: "maddox", feature: "reminders" })

/** Lembranças por narração (proteção do prompt; as demais ficam para a próxima). */
const REMINDERS_PER_NARRATION = 20

/** Tamanho máximo do resultado de uma lembrança na linha "Lembrança injetada: …". */
const TALK_RESULT_MAX = 300

/**
 * "Conversar com o Mestre" (DND-74): conversa fora da mesa, do jogador (não do personagem) com o mestre, em qualquer fase
 * da campanha em andamento. Não conta como declaração, não muda o turno e não gasta ação no combate tático. O mestre trata
 * o pedido na hora (`scheduleReminderFix`).
 */
export async function submitTalk(campaignId: string, input: MaddoxTalkInput, userId: string): Promise<MaddoxGameStateDto> {
    const { campaign, member } = await loadAsMember(campaignId, userId)
    assertActive(campaign)
    await assertMemberCanPlay(campaignId, userId)
    const character = await characterOf(member)
    const turnNumber = campaign.turn?.number ?? 0
    // A nova mensagem continua a conversa do jogador neste turno (o mestre pode ter perguntado de volta).
    const replyToId = await lastTalkTip(campaign._id, turnNumber, member._id)
    const message = await MaddoxCampaignMessageModel.create({
        replyToId,
        campaignId: campaign._id,
        turnNumber,
        phase: campaign.turn?.phase ?? "master",
        kind: "reminder",
        memberId: member._id,
        userId,
        characterId: character?._id ?? null,
        characterName: character?.name ?? null,
        content: input.texto,
        reminder: { status: "pending", jobId: null, claimedAt: null, resolvedAt: null, memoryKind: null, memoryTitle: null, visibility: null, talk: true },
    })
    await recordAudit({ userId, entidade: MADDOX_CAMPAIGN_AUDIT_ENTITY, entidadeId: campaignId, acao: AcaoAuditoria.CRIAR, depois: { talk: String(message._id), turn: turnNumber, phase: campaign.turn?.phase ?? "master", chars: input.texto.length } })
    log.info({ campaignId, talkId: String(message._id), memberId: String(member._id), phase: campaign.turn?.phase ?? "master", chars: input.texto.length }, "[maddox] conversa com o mestre")
    // DND-59: o lembrete é corrigido na hora (a narração seguinte só pega o que este job não resolveu). Entra na fila antes
    // do aviso à mesa: o card já mostra o Rolar em espera.
    const { scheduleReminderFix } = await import("./game")
    void scheduleReminderFix(campaign._id, message._id)
    await publishGameChanged(campaign._id)
    return getGameState(campaignId, userId)
}

/**
 * Começo de uma narração: reivindica as lembranças pendentes (as soltas e as de uma geração que já não roda, ex.: o
 * processo caiu) para o job e as guarda nele. Devolve as que a narração deve considerar. DND-74: a conversa com o mestre
 * (`reminder.talk`) nunca entra: só o job dela tem as ferramentas de correção para executar o pedido.
 */
export async function claimReminders(campaignId: Types.ObjectId, jobId: string): Promise<MaddoxDraftReminder[]> {
    const pending = await MaddoxCampaignMessageModel.find({ campaignId, kind: "reminder", "reminder.status": "pending", "reminder.talk": { $ne: true } })
        .sort({ _id: 1 })
        .limit(REMINDERS_PER_NARRATION * 2)
        .select("_id characterName content reminder")
        .lean<Pick<IMaddoxCampaignMessage, "_id" | "characterName" | "content" | "reminder">[]>()
    const free = pending.filter((item) => !item.reminder?.jobId || (item.reminder.jobId !== jobId && !isActiveMaddoxJob(String(campaignId), item.reminder.jobId))).slice(0, REMINDERS_PER_NARRATION)
    const claimed: MaddoxDraftReminder[] = []
    for (const item of free) {
        const won = await MaddoxCampaignMessageModel.updateOne(
            { _id: item._id, "reminder.status": "pending", "reminder.jobId": item.reminder?.jobId ?? null },
            { $set: { "reminder.jobId": jobId, "reminder.claimedAt": new Date() } },
        )
        if (won.modifiedCount === 0) continue
        claimed.push(draftOf(item))
    }
    const already = pending.filter((item) => item.reminder?.jobId === jobId).map(draftOf)
    const all = [...already, ...claimed]
    setJobReminders(String(campaignId), jobId, all)
    if (all.length) log.info({ campaignId: String(campaignId), jobId, reminders: all.length }, "[maddox] lembranças consideradas nesta narração")
    return all
}

/**
 * DND-59: o job de correção do lembrete reivindica SÓ este lembrete (se ainda pendente e livre). `null` = uma narração
 * já o pegou (ou ele já foi resolvido): o job não faz nada.
 */
export async function claimReminder(campaignId: Types.ObjectId, jobId: string, reminderId: Types.ObjectId): Promise<{ turnNumber: number; characterName: string; text: string; talk: boolean } | null> {
    const item = await MaddoxCampaignMessageModel.findOne({ _id: reminderId, campaignId, kind: "reminder", "reminder.status": "pending" }).select("_id turnNumber characterName content reminder").lean<Pick<IMaddoxCampaignMessage, "_id" | "turnNumber" | "characterName" | "content" | "reminder">>()
    if (!item) return null
    const holder = item.reminder?.jobId ?? null
    if (holder && holder !== jobId && isActiveMaddoxJob(String(campaignId), holder)) return null
    const won = await MaddoxCampaignMessageModel.updateOne({ _id: item._id, "reminder.status": "pending", "reminder.jobId": holder }, { $set: { "reminder.jobId": jobId, "reminder.claimedAt": new Date() } })
    if (won.modifiedCount === 0) return null
    const draft = draftOf(item)
    setJobReminders(String(campaignId), jobId, [draft])
    log.info({ campaignId: String(campaignId), jobId, reminderId: String(item._id), talk: Boolean(draft.talk) }, "[maddox] lembrete reivindicado para a correção na hora")
    return { turnNumber: item.turnNumber, characterName: draft.characterName, text: item.content, talk: Boolean(draft.talk) }
}

const draftOf = (item: Pick<IMaddoxCampaignMessage, "_id" | "characterName" | "content" | "reminder">): MaddoxDraftReminder => ({
    id: String(item._id),
    characterName: item.characterName ?? "Personagem",
    text: item.content,
    memory: null,
    decided: false,
    ...(item.reminder?.talk ? { talk: true, result: null } : {}),
})

/**
 * Geração que falhou: as lembranças dela voltam a esperar a próxima narração. Nunca lança. DND-74: a conversa com o mestre não
 * volta a esperar (a narração não teria as ferramentas para executá-la): fica `talkStatus` — `failed` quando a resposta falhou
 * (o balão pede para enviar de novo) ou `discarded` quando a resposta já foi gravada e só a situação não.
 */
export async function releaseReminders(campaignId: Types.ObjectId, jobId: string, talkStatus: "failed" | "discarded" = "failed"): Promise<void> {
    try {
        await MaddoxCampaignMessageModel.updateMany({ campaignId, kind: "reminder", "reminder.status": "pending", "reminder.jobId": jobId, "reminder.talk": { $ne: true } }, { $set: { "reminder.jobId": null, "reminder.claimedAt": null } })
        await MaddoxCampaignMessageModel.updateMany({ campaignId, kind: "reminder", "reminder.status": "pending", "reminder.jobId": jobId, "reminder.talk": true }, { $set: { "reminder.status": talkStatus, "reminder.resolvedAt": new Date() } })
    } catch (error) {
        log.warn({ err: error instanceof Error ? error.message : String(error), campaignId: String(campaignId), jobId }, "[maddox] falha ao devolver as lembranças da geração")
    }
    setJobReminders(String(campaignId), jobId, [])
}

/**
 * Conversa ainda não reivindicada só é dada como perdida com a fila da campanha ociosa E mais velha que isto: o teto cobre o
 * intervalo entre gravar a mensagem e enfileirar o job dela (`submitTalk`).
 */
const TALK_UNCLAIMED_STALE_MS = 2 * 60 * 1000

/**
 * DND-74: conversas com o mestre `pending` cujo job morreu ficam `failed` — a narração não as consome e o jogador envia de
 * novo. Reivindicada (`jobId`): o job dela não está mais ativo (o processo caiu no meio da resposta). Não reivindicada: a fila
 * da campanha está ociosa (`isCampaignBusy` falso: o job que ia pegá-la não existe mais) e ela passou do teto; com a fila
 * ocupada (ex.: uma narração longa na frente) ela continua esperando o job dela. Devolve quantas encerrou; nunca lança.
 */
export async function reapStaleTalks(campaignId: Types.ObjectId): Promise<number> {
    try {
        const pending = await MaddoxCampaignMessageModel.find({ campaignId, kind: "reminder", "reminder.status": "pending", "reminder.talk": true }).select("_id reminder").lean<Pick<IMaddoxCampaignMessage, "_id" | "reminder">[]>()
        const cutoff = Date.now() - TALK_UNCLAIMED_STALE_MS
        const idle = !isCampaignBusy(String(campaignId))
        const stale = pending.filter((item) => (item.reminder?.jobId ? !isActiveMaddoxJob(String(campaignId), item.reminder.jobId) : idle && item._id.getTimestamp().getTime() < cutoff))
        if (!stale.length) return 0
        const done = await MaddoxCampaignMessageModel.updateMany(
            { _id: { $in: stale.map((item) => item._id) }, "reminder.status": "pending" },
            { $set: { "reminder.status": "failed", "reminder.resolvedAt": new Date() } },
        )
        if (done.modifiedCount) log.warn({ campaignId: String(campaignId), talks: done.modifiedCount }, "[maddox] conversas com o mestre sem job ativo encerradas como falha")
        return done.modifiedCount
    } catch (error) {
        log.warn({ err: error instanceof Error ? error.message : String(error), campaignId: String(campaignId) }, "[maddox] falha ao encerrar as conversas sem job")
        return 0
    }
}

/** Ids curtos (do fim do `_id`) que o prompt usa para cada lembrança. */
export const reminderRef = (id: string) => id.slice(-6)

export interface ReminderDecision {
    lembranca: string
    guardar: boolean
    tipo?: MaddoxCampaignMemoryKind
    titulo?: string
    texto?: string
    visibility?: "players" | "master"
    /** DND-74: resultado curto para a linha "Lembrança injetada: …" (só na conversa com o mestre). */
    resultado?: string
}

/** Decisão do Maddox sobre uma lembrança (rascunho do job; aplicado depois da narração). Erro em pt-BR para o modelo. */
export function decideReminder(campaignId: Types.ObjectId, jobId: string | undefined, input: ReminderDecision): { lembranca: string; decisao: string; nota: string } | string {
    const reminders = jobId ? jobReminders(String(campaignId), jobId) : []
    if (!reminders.length) return "Não há lembranças dos jogadores nesta narração."
    const wanted = input.lembranca.trim().toLowerCase()
    const reminder = reminders.find((item) => reminderRef(item.id) === wanted || item.id === wanted)
    if (!reminder) return `Lembrança "${input.lembranca}" não encontrada. Lembranças desta narração: ${reminders.map((item) => reminderRef(item.id)).join(", ")}.`
    if (input.guardar) {
        const title = input.titulo?.trim()
        const text = input.texto?.trim()
        if (!title || !text) return "Para guardar a lembrança como memória, informe `titulo` e `texto` (o conteúdo consolidado)."
        reminder.memory = { kind: input.tipo ?? "fato", title, text, visibility: input.visibility ?? "players" }
    } else reminder.memory = null
    const result = input.resultado?.replace(/\s+/g, " ").trim()
    if (reminder.talk) reminder.result = result ? result.replace(/^lembrança injetada:\s*/i, "").slice(0, TALK_RESULT_MAX) : null
    reminder.decided = true
    return {
        lembranca: reminderRef(reminder.id),
        decisao: input.guardar ? "guardar" : "usar só nesta narração",
        nota: input.guardar ? "A memória é gravada depois que a narração for gravada." : "A lembrança vale só para esta narração.",
    }
}

/**
 * Depois de a narração ser gravada: grava as memórias pedidas (com a fila temporária quando a rede de memórias está fora)
 * e marca cada lembrança como guardada ou usada só nesta narração. Falha na gravação da memória vira "usada só neste
 * turno" com aviso no log (a narração já foi feita com ela).
 */
export async function commitReminders(campaignId: Types.ObjectId, jobId: string, turnNumber: number): Promise<void> {
    // Nunca lança: a narração já foi gravada, e uma falha aqui não pode virar uma nova narração do mesmo turno.
    try {
        await commitRemindersUnsafe(campaignId, jobId, turnNumber)
    } catch (error) {
        log.warn({ err: error instanceof Error ? error.message : String(error), campaignId: String(campaignId), jobId }, "[maddox] falha ao gravar a situação das lembranças; elas voltam a esperar a próxima narração")
        // A resposta já foi gravada: a conversa com o mestre fica encerrada como tratada.
        await releaseReminders(campaignId, jobId, "discarded")
    }
}

export async function commitNarratedReminders(campaignId: Types.ObjectId, jobId: string, message: IMaddoxCampaignMessage) {
    if (!message.pendingReminders?.length) return
    await commitRemindersUnsafe(campaignId, jobId, message.turnNumber, message.pendingReminders)
    await MaddoxCampaignMessageModel.updateOne({ _id: message._id, campaignId }, { $unset: { pendingReminders: 1 } })
}

async function commitRemindersUnsafe(campaignId: Types.ObjectId, jobId: string, turnNumber: number, recorded?: MaddoxDraftReminder[]): Promise<void> {
    const reminders = recorded ?? jobReminders(String(campaignId), jobId)
    if (!reminders.length) return
    setJobReminders(String(campaignId), jobId, [])
    const phase = reminders.some((item) => item.talk && item.result) ? ((await MaddoxCampaignModel.findById(campaignId).select("turn.phase").lean<{ turn?: { phase?: "master" | "players" } }>())?.turn?.phase ?? "master") : "master"
    for (const reminder of reminders) {
        if (recorded && !await MaddoxCampaignMessageModel.exists({ _id: reminder.id, campaignId, "reminder.status": "pending" })) continue
        let saved = false
        if (reminder.memory) {
            try {
                const { saveCampaignMemory } = await import("@/features/engramind/server/campaign-memories")
                await saveCampaignMemory(String(campaignId), { kind: reminder.memory.kind as MaddoxCampaignMemoryKind, title: reminder.memory.title, text: reminder.memory.text, visibility: reminder.memory.visibility, turnNumber, tags: ["lembranca"] })
                saved = true
            } catch (error) {
                log.warn({ err: error instanceof Error ? error.message : String(error), campaignId: String(campaignId), reminderId: reminder.id }, "[maddox] não foi possível guardar a lembrança como memória")
            }
        }
        const updated = await MaddoxCampaignMessageModel.updateOne(
            { _id: new Types.ObjectId(reminder.id), "reminder.status": "pending" },
            {
                $set: {
                    "reminder.status": saved ? "saved" : "discarded",
                    "reminder.resolvedAt": new Date(),
                    "reminder.memoryKind": saved ? reminder.memory!.kind : null,
                    "reminder.memoryTitle": saved ? reminder.memory!.title : null,
                    "reminder.visibility": saved ? reminder.memory!.visibility : null,
                },
            },
        )
        // DND-74: o resultado da lembrança na conversa vira a linha compacta, com o que aconteceu com ela.
        if (reminder.talk && reminder.result && updated.modifiedCount > 0) {
            await MaddoxCampaignMessageModel.create({
                campaignId,
                turnNumber,
                phase,
                kind: "master-fix",
                characterName: reminder.characterName,
                content: `Lembrança injetada: ${reminder.result}`,
                replyToId: new Types.ObjectId(reminder.id),
                masterFix: { kind: "reminder", status: saved ? "saved" : "discarded" },
            })
        }
    }
    log.info({ campaignId: String(campaignId), jobId, saved: reminders.filter((item) => item.memory).length, total: reminders.length }, "[maddox] lembranças avaliadas pelo Maddox")
}

/** Seção da tarefa com as lembranças desta narração (vazia = nenhuma). */
export function remindersTaskSection(reminders: readonly MaddoxDraftReminder[], rigorWithSheet: boolean): string {
    if (!reminders.length) return ""
    return [
        "## Lembranças dos jogadores (considere nesta narração)",
        ...reminders.map((item) => `- [${reminderRef(item.id)}] **${item.characterName}**: ${item.text.replace(/\s+/g, " ").trim()}`),
        "",
        `Cada lembrança é contexto que o jogador quer que você considere AGORA; ela não muda as regras do grau${rigorWithSheet ? " e, se contradisser a ficha, a ficha prevalece" : ""}. Para CADA uma, chame \`resolve_reminder\` com o id entre colchetes: \`guardar: true\` (com \`tipo\`, \`titulo\`, \`texto\` e \`visibility\`: players = os jogadores sabem; master = só o mestre) quando ela for um fato durável da campanha que você deve lembrar sempre; \`guardar: false\` quando valer só para este momento. Não cite a lembrança nem a ferramenta na narração.`,
    ].join("\n")
}
