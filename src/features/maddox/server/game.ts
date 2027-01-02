import { createHash, randomUUID } from "node:crypto"
import { Types } from "mongoose"
import { AcaoAuditoria, dbConnect, recordAudit } from "@/lib/db"
import { DomainError } from "@/lib/api/route"
import { loggerFor } from "@/lib/logger"
import { maddoxUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { User } from "@/features/users/models/user"
import { maddoxEndUser } from "./ai-end-user"
import {
    MADDOX_ANSWER_FAILED_MESSAGE,
    MADDOX_CAMPAIGN_AUDIT_ENTITY,
    MADDOX_CHECK_RIGORS,
    MADDOX_COMBAT_RIGORS,
    MADDOX_DECLARATION_VALIDATION_RIGORS,
    MADDOX_GAME_CHANGED_EVENT,
    MADDOX_GAME_PAGE_SIZE,
    MADDOX_MASTER_GENERATION_TIMEOUT_MS,
    MADDOX_MASTER_HEARTBEAT_MS,
    MADDOX_MASTER_TIMEOUT_MESSAGE,
    MADDOX_MASTER_LOCK_STALE_MS,
    MADDOX_MASTER_RETRY_MS,
    MADDOX_COMBAT_FORCE_END_AFTER,
    MADDOX_TACTICAL_COMBAT_RIGORS,
    MADDOX_OPEX_FAILED_MESSAGE,
    MADDOX_OPEX_LABEL,
    type MaddoxTurnPhase,
} from "../constants"
import {
    INCLUDE_DISCARDED,
    MaddoxCampaignMemberModel,
    MaddoxCampaignMessageModel,
    MaddoxCampaignModel,
    MaddoxCharacterModel,
    MaddoxCombatModel,
    MaddoxNpcModel,
    MaddoxSceneImageModel,
    type IMaddoxCampaign,
    type IMaddoxCombat,
    type IMaddoxNpc,
    type IMaddoxCampaignMember,
    type IMaddoxCampaignMessage,
    type IMaddoxCharacter,
} from "../models"
import type { MaddoxGameActionInput, MaddoxSkipPlayerInput } from "../game-schemas"
import type { MaddoxGameCheckDto, MaddoxGameMessageDto, MaddoxGameMessagesPageDto, MaddoxGameParticipantDto, MaddoxGameStateDto } from "../game-types"
import { checkSucceeded, keptD20 } from "../check-modifier"
import { readCheckEffectEntries } from "../check-effects"
import { isHiddenPlayerAction, type PlayerActionsViewer } from "../player-actions-visibility"
import { assertMemberCanPlay, isMemberReadyToPlay, loadMembership } from "./campaigns"
import { getMaddoxMaster, type MaddoxMaster, type MaddoxMasterDeclaration } from "./game-master"
import { beginLive, enqueueMaddoxJob, hasPendingReview, isActiveMaddoxJob, isCampaignBusy, jobReminders, maddoxJobSignal, takeDraftActionOptions, takeDraftChecks, takeDraftCombat, takeDraftImages, takeDraftOpexNpcFailures, takeDraftRest } from "./game-live"
import { onlineUserIds } from "./game-presence"
import { notifyCampaignWaiters } from "./game-waiters"
import { isOpexMember, isOpexUserId, realUserIds } from "./opex-members"
import { hasLevels } from "./progression-mode"

/**
 * Mesa e motor de turnos das Campanhas Maddox (Maddox 3). SOMENTE servidor; `userId` é o usuário EFETIVO.
 *
 * - O dono inicia a campanha (`lobby` → `active`) e o turno 1 do mestre abre a história.
 * - Ao terminar o turno do mestre, abre o turno dos jogadores com a lista de ELEGÍVEIS fixada (membros
 *   ativos que concluíram a entrevista): quem fica pronto depois entra no próximo turno.
 * - O turno dos jogadores fecha quando todos os elegíveis PRESENTES (canal de presença do Pusher) já
 *   declararam ou passaram, com ao menos uma declaração. Presença desconhecida = todos os elegíveis.
 * - Pergunta ao mestre é respondida na hora e não muda o turno.
 * - Toda ação de jogo chama `assertMemberCanPlay` (entrevista de personagem concluída).
 * - O mestre é o narrador com IA (Maddox 4). Narrações e respostas entram na FILA da campanha (`game-live`, uma
 *   geração por vez) e rodam em segundo plano: a requisição que fecha o turno ou pergunta responde logo, e o texto
 *   chega a todos pelo stream da mesa. Nos rigores Rigoroso e Fiel ao D&D a declaração é validada antes de gravar.
 */

const log = loggerFor({ module: "maddox", feature: "game" })

type CampaignDoc = IMaddoxCampaign
type MemberDoc = IMaddoxCampaignMember
type CharacterDoc = IMaddoxCharacter
type MessageDoc = IMaddoxCampaignMessage

const isDuplicateKey = (error: unknown) => typeof error === "object" && error !== null && (error as { code?: number }).code === 11000
const idSet = (ids: readonly Types.ObjectId[] | undefined) => new Set((ids ?? []).map(String))

export function assertActive(campaign: CampaignDoc) {
    if (campaign.status !== "active") throw new DomainError(409, "A campanha não está em andamento.", "CAMPAIGN_NOT_ACTIVE")
}

export function assertPlayersTurn(campaign: CampaignDoc) {
    if (campaign.turn?.phase !== "players") throw new DomainError(409, "O Maddox está narrando. Aguarde o turno dos jogadores.", "MASTER_TURN")
}

export async function loadAsMember(campaignId: string, userId: string): Promise<{ campaign: CampaignDoc; member: MemberDoc }> {
    const { campaign, member } = await loadMembership(campaignId, userId)
    if (!member) throw new DomainError(404, "Campanha não encontrada", "NOT_FOUND")
    return { campaign: campaign as CampaignDoc, member }
}

const reloadCampaign = async (id: Types.ObjectId) => {
    const campaign = await MaddoxCampaignModel.findById(id).lean<CampaignDoc>()
    if (!campaign) throw new DomainError(404, "Campanha não encontrada", "NOT_FOUND")
    return campaign
}

/** Membros ativos com o personagem (para elegibilidade e DTO). */
async function joinedMembers(campaignId: Types.ObjectId) {
    const members = await MaddoxCampaignMemberModel.find({ campaignId, status: "joined" }).sort({ joinedAt: 1, createdAt: 1 }).lean<MemberDoc[]>()
    const characterIds = members.map((member) => member.characterId).filter((id): id is Types.ObjectId => Boolean(id))
    const characters = characterIds.length ? await MaddoxCharacterModel.find({ _id: { $in: characterIds } }).lean<CharacterDoc[]>() : []
    const byId = new Map(characters.map((character) => [String(character._id), character]))
    return members.map((member) => ({ member, character: member.characterId ? (byId.get(String(member.characterId)) ?? null) : null }))
}

export const readyMemberIds = async (campaignId: Types.ObjectId) => (await joinedMembers(campaignId)).filter(({ character }) => isMemberReadyToPlay(character)).map(({ member }) => member._id)

/** Avisa todos os membros ativos (e quem mais for indicado) que a mesa mudou. Nunca lança. */
export async function publishGameChanged(campaignId: Types.ObjectId, extraUserIds: string[] = []) {
    // DND-28: quem espera pelo MCP (`get_game`/`get_master_task` com `waitSeconds`) acorda.
    notifyCampaignWaiters(String(campaignId))
    try {
        await MaddoxCampaignModel.updateOne({ _id: campaignId }, { $set: { updatedAt: new Date() } }, { timestamps: false })
        const campaign = await MaddoxCampaignModel.findById(campaignId).select("turn").lean<Pick<CampaignDoc, "turn">>()
        const members = await MaddoxCampaignMemberModel.find({ campaignId, status: "joined" }).select("userId").lean<{ userId: string }[]>()
        const channels = [...new Set(realUserIds([...members.map((member) => member.userId), ...extraUserIds]))].map(maddoxUserChannel)
        await publishToChannels(channels, MADDOX_GAME_CHANGED_EVENT, { campaignId: String(campaignId), turnNumber: campaign?.turn?.number ?? 0, phase: campaign?.turn?.phase ?? "master" })
    } catch (error) {
        log.warn({ err: error, campaignId: String(campaignId) }, "[maddox] Falha ao avisar a mesa")
    }
    // Personagens Opex (DND-26): cada mudança da mesa pode ser a vez deles (rolar, reagir, agir). Fora da requisição atual.
    setTimeout(() => {
        void import("./opex-table").then(({ driveOpex }) => driveOpex(campaignId)).catch(() => undefined)
    }, 0)
}

// ── Turno do mestre ────────────────────────────────────────────────────────────

/**
 * Narra o turno `turnNumber` do mestre (com a trava `token`) e abre o turno dos jogadores com a nova
 * lista de elegíveis. Retomada segura: a narração já gravada deste turno é reaproveitada.
 */
async function runMasterTurn(campaignId: Types.ObjectId, token: string, turnNumber: number, jobId: string): Promise<void> {
    const campaign = await MaddoxCampaignModel.findById(campaignId).lean<CampaignDoc>()
    if (!campaign || campaign.turn?.generating?.token !== token || campaign.turn.number !== turnNumber) return
    // Rodada de testes (Maddox 5): 0 narra as declarações; cada continuação narra o resultado dos testes da rodada anterior.
    const round = campaign.turn.checkRound ?? 0
    // Pulso da trava: uma narração longa (com ferramentas) não é tomada como trava velha por outra chamada.
    const heartbeat = setInterval(() => {
        void MaddoxCampaignModel.updateOne({ _id: campaignId, "turn.generating.token": token }, { $set: { "turn.generating.startedAt": new Date() } }, { timestamps: false }).catch(() => undefined)
    }, MADDOX_MASTER_HEARTBEAT_MS)
    heartbeat.unref?.()
    let live: ReturnType<typeof beginLive> | null = null
    try {
        // Volta pendente (DND-44): a nova narração a partir do turno em que a mesa está apaga o trecho descartado de vez.
        if (campaign.rewind) await (await import("./rewind")).commitRewind(campaignId)
        // DND-62: a continuação só narra o combate tático com a ordem de iniciativa fechada. Ainda na iniciativa (preparação
        // de uma ficha esperando o jogador, por exemplo), o turno volta a esperar e nada é narrado.
        if (round > 0 && MADDOX_TACTICAL_COMBAT_RIGORS.includes(campaign.rigor) && (await parkWhileInitiative(campaign, token, turnNumber, round))) {
            await publishGameChanged(campaignId)
            return
        }
        const existing = await MaddoxCampaignMessageModel.findOne({ campaignId, turnNumber, kind: "narration", ...segmentFilter(round) }).select("_id turnNumber content +planEvent +pendingPublications +pendingReminders").lean<MessageDoc>()
        if (existing?.pendingReminders) await (await import("./reminders")).commitNarratedReminders(campaignId, jobId, existing)
        if (existing?.pendingPublications) {
            await commitPublications(campaign, existing, jobId, token, round)
            await scheduleDraftImages(campaignId, jobId, turnNumber, round, existing._id)
        }
        if (existing?.planEvent?.closing && existing.planEvent.version === campaign.plan?.current) {
            const { title, summary } = existing.planEvent.closing
            await (await import("./level-ups")).recordChapter(campaignId, title, summary, turnNumber, { token, id: existing._id })
        }
        if (!existing) {
            const actions = await MaddoxCampaignMessageModel.find({ campaignId, turnNumber: turnNumber - 1, turnAction: true }).sort({ _id: 1 }).lean<MessageDoc[]>()
            let declarations: MaddoxMasterDeclaration[] = actions.map((action) => ({
                characterName: action.characterName ?? "Personagem",
                kind: action.kind === "pass" ? "pass" : "declaration",
                content: action.content,
                skipped: Boolean(action.skippedBy),
            }))
            if (round === 0 && declarations.length > 0 && MADDOX_CHECK_RIGORS.includes(campaign.rigor)) {
                const { withCheckHints } = await import("./check-hints")
                declarations = await withCheckHints(campaign, declarations)
            }
            // Combate (Maddox 6 e 7): o combate ativo antes da narração e a orientação do JEV "Início ou fim de combate".
            const tacticalRigor = MADDOX_TACTICAL_COMBAT_RIGORS.includes(campaign.rigor)
            let blockBefore: import("../combat-types").TacticalBlock | null = null
            const combatModule = MADDOX_COMBAT_RIGORS.includes(campaign.rigor) || tacticalRigor ? await import("./combat") : null
            if (tacticalRigor) {
                // Combate tático: a iniciativa que acabou de fechar vira a ordem; a fila dos adversários deste turno é preparada.
                const tactical = await import("./tactical-combat")
                if (round > 0) await tactical.finishInitiativeIfReady(campaignId, turnNumber, round)
                // DND-25: a narração do que já aconteceu vem primeiro (sem adversários); depois, um bloco por adversário.
                const prepared = await tactical.prepareMonsterQueue(campaignId, turnNumber, { lead: declarations.length > 0 || round > 0, round })
                blockBefore = prepared?.tactical.phase === "running" ? (prepared.tactical.block ?? null) : null
            }
            const combatBefore = combatModule ? await combatModule.findActiveCombat(campaignId) : null
            let combatHint: "start" | "end" | null = null
            if (combatModule && round === 0 && declarations.length > 0) {
                const { combatBoundaryHint } = await import("./combat-hints")
                combatHint = await combatBoundaryHint(campaign, declarations, combatBefore ? { title: combatBefore.title } : null)
            }
            live = beginLive(String(campaignId), { kind: "narration", turnNumber, replyToId: null }, jobId)
            const master = await getMaddoxMaster(String(campaignId))
            const sink = live
            const content = await withGenerationTimeout((signal) => master.narrate({ campaignId: String(campaignId), jobId, turnNumber, round, declarations, combatHint, signal }, sink), maddoxJobSignal(String(campaignId), jobId), masterTimeoutMs(master))
            // Reinício da campanha (DND-50) durante a geração: o job deixou de valer e nada desta narração é gravado.
            if (!isActiveMaddoxJob(String(campaignId), jobId)) throw new GenerationInterruptedError()
            // Os testes pedidos nesta geração só viram mensagens agora, logo abaixo da narração (ordem dos `_id`).
            const { draftCheckMessage } = await import("./game-checks")
            // DND-69: a prévia dos efeitos de teste é relida da ficha (efeito registrado depois do pedido já aparece no card).
            const drafts = await (await import("./check-effects")).refreshDraftCheckEffects(takeDraftChecks(String(campaignId), jobId))
            // Sugestões de ação (DND-30): só valem quando a narração abre o turno dos jogadores; com testes pedidos, o turno do
            // mestre continua e elas são descartadas.
            const draftOptions = takeDraftActionOptions(String(campaignId), jobId)
            if (draftOptions.length && drafts.length) log.info({ campaignId: String(campaignId), turnNumber, round, characters: draftOptions.length }, "[maddox] sugestões de ação descartadas: a narração pediu testes")
            const actionOptions = draftOptions.length && !drafts.length ? draftOptions.map((item) => ({ memberId: new Types.ObjectId(item.memberId), characterId: new Types.ObjectId(item.characterId), characterName: item.characterName, options: item.options })) : null
            // NPCs Opex (DND-27) cujo agente não respondeu: a linha de aviso fica na própria narração (só o dono a recebe).
            const opexNpcFailures = takeDraftOpexNpcFailures(String(campaignId), jobId).map((item) => ({ npcId: new Types.ObjectId(item.npcId), npcName: item.npcName, error: item.error }))
            // O combate pedido nesta geração é aplicado ANTES de gravar a narração (o card precisa do id): o card de início vem acima
            // dela, o de fim abaixo. Os efeitos do fim só rodam depois (`finishCombatTurn`), que também grava o card que faltar.
            const combatEvents = takeDraftCombat(String(campaignId), jobId)
            // Descanso (DND-58): o balão vem logo abaixo da narração; um combate começado nesta narração o interrompe.
            const restDraft = takeDraftRest(String(campaignId), jobId)
            const restDoc = restDraft ? await (await import("./rest")).restMessageDoc(campaignId, turnNumber, round, restDraft, combatEvents.some((event) => event.type === "start")) : null
            // Combate tático: a vez dos adversários (cópia de trabalho do job) é gravada antes do fim do combate.
            const tacticalMessages = tacticalRigor ? await (await import("./tactical-master")).commitTacticalWorkspace(campaignId, jobId) : []
            const combat = combatModule && combatEvents.length ? await combatModule.applyCombatDrafts(campaign, turnNumber, combatEvents, round) : { messages: [], touched: [], extraMessages: [] }
            const combatCard = (plan: { event: "start" | "end"; combatId: Types.ObjectId }) => ({ campaignId, turnNumber, phase: "master" as const, kind: "combat" as const, content: "", segment: round, combat: plan })
            const { maddoxJobMeta, jobDraftProgression } = await import("./game-live")
            const position = maddoxJobMeta(String(campaignId),jobId)?.plan
            const pendingPublications = maddoxJobMeta(String(campaignId), jobId)?.publicDrafts
            const reminders = jobReminders(String(campaignId), jobId)
            // A ilustração só pode consultar NPCs depois das escritas do Diário.
            pendingPublications?.requests.sort((a, b) => Number(a.tool === "request_scene_image") - Number(b.tool === "request_scene_image"))
            const progression = jobDraftProgression(String(campaignId),jobId)
            const planEvent = campaign.plan?.current ? { version: campaign.plan.current, chapter: position?.chapter, reached: position?.reached ?? [], closing: progression?.chapter } : undefined
            if (!isActiveMaddoxJob(String(campaignId), jobId)) throw new GenerationInterruptedError()
            const inserted = await MaddoxCampaignMessageModel.insertMany(
                [
                    ...combat.messages.filter((plan) => plan.event === "start").map(combatCard),
                    // Bloco de um adversário (DND-25): os dados (cards das ações) vêm antes da narração dele.
                    ...(blockBefore?.kind === "npc" ? tacticalMessages : []),
                    { campaignId, turnNumber, phase: "master", kind: "narration", content, segment: round, planEvent, actionOptions, opexNpcFailures: opexNpcFailures.length ? opexNpcFailures : null,
                        pendingReminders: reminders.length ? reminders : undefined,
                        pendingPublications: pendingPublications?.requests.length ? pendingPublications : undefined },
                    ...(restDoc ? [restDoc] : []),
                    ...drafts.map((draft) => draftCheckMessage(campaignId, turnNumber, round, draft)),
                    ...(blockBefore?.kind === "npc" ? [] : tacticalMessages),
                    ...combat.extraMessages,
                    ...combat.messages.filter((plan) => plan.event === "end").map(combatCard),
                ],
                { ordered: true },
            )
            const message = inserted.find((item) => item.kind === "narration")
            if (planEvent?.closing && progression) {
                await (await import("./level-ups")).recordChapter(campaignId, planEvent.closing.title, planEvent.closing.summary, turnNumber, { token, id: message!._id })
                progression.chapter = null
            }
            // A progressão só existe neste job. Grave-a antes das pendências que podem interromper
            // o turno e ser retomadas em outro job com a mesma fala.
            await (await import("./level-ups")).commitProgression(campaignId, jobId, turnNumber)
            if (message?.pendingReminders) await (await import("./reminders")).commitNarratedReminders(campaignId, jobId, message)
            if (message?.pendingPublications) await commitPublications(campaign, message, jobId, token, round)
            // DND-28: a narração aceita do terminal só vira concluída depois de gravada (senão a retomada a reaproveita).
            if (master.engine === "harness") await (await import("./harness-tasks")).confirmHarnessNarration(String(campaignId), jobId)
            if (combatModule && round === 0) await combatModule.countCombatNarration(campaignId, [...(combatBefore ? [combatBefore._id] : []), ...combat.touched])
            live.end({ messageId: String(message!._id), error: null })
            const restMessage = inserted.find((item) => item.kind === "rest")
            if (restMessage) await (await import("./rest")).afterRestCreated(campaign, restMessage)
            // Imagens nas cenas (Maddox 10): a pedida nesta narração fica ligada a ela; os retratos marcados, aos NPCs.
            await scheduleDraftImages(campaignId, jobId, turnNumber, round, message!._id)
            if (drafts.length) log.info({ campaignId: String(campaignId), turnNumber, round, checks: drafts.length }, "[maddox] Maddox pediu testes")
        }
        // Combate (Maddox 6 e 7): card que faltar (gravação interrompida) e os efeitos do fim, depois das mensagens.
        const tacticalCampaign = MADDOX_TACTICAL_COMBAT_RIGORS.includes(campaign.rigor)
        if (MADDOX_COMBAT_RIGORS.includes(campaign.rigor) || tacticalCampaign) {
            const { finishCombatTurn } = await import("./combat")
            await finishCombatTurn(campaign, turnNumber, round)
        }
        if (tacticalCampaign) {
            const { armReactionWindows } = await import("./combat-reactions")
            await armReactionWindows(campaignId)
        }
        // Quem saiu da campanha durante a geração não recebe o teste: ele já entra cancelado (o Maddox resolve sem ele).
        const { cancelOrphanChecks } = await import("./game-checks")
        await cancelOrphanChecks(campaignId, turnNumber, round)

        const { hasRoundWaits } = await import("./game-checks")
        const roundChecks = await hasRoundWaits(campaignId, turnNumber, round)
        if (roundChecks && tacticalCampaign) await (await import("./tactical-combat")).countBlockWait(campaignId, round)
        const opened = roundChecks ? null : tacticalCampaign ? await nextCombatStep(campaign, token, turnNumber, round) : null
        if (opened === "done") {
            // A vez seguinte do combate tático já foi aberta (ou outro turno do mestre agendado).
        } else if (roundChecks) {
            // Os testes fazem parte do turno do mestre: a mesa espera as rolagens (sem trava de geração).
            await MaddoxCampaignModel.updateOne({ _id: campaignId, "turn.generating.token": token }, { $set: { "turn.awaitingChecks": true, "turn.checkRound": round, "turn.generating": null, "turn.failedAt": null, "turn.pauseUntil": null } })
            // Nenhum pendente (todos cancelados porque o jogador saiu): a continuação entra na fila logo.
            const { advanceAfterChecks } = await import("./game-checks")
            await advanceAfterChecks(campaignId, turnNumber, round)
        } else if (tacticalCampaign && (await parkWhileInitiative(campaign, token, turnNumber, round))) {
            // DND-62: combate tático ainda na iniciativa — nunca vira turno de jogadores genérico (a vez abre quando a ordem fechar).
        } else if (tacticalCampaign && (await parkWithoutCombatTurn(campaignId, token, turnNumber, round))) {
            // DND-62: combate tático em andamento sem vez aberta — nunca vira turno de jogadores genérico; o turno do mestre
            // fica como falha e a retomada (`resumeMasterTurn`) refaz o fim da narração (a narração gravada é reaproveitada).
        } else {
            const eligible = await readyMemberIds(campaignId)
            const reopened = await MaddoxCampaignModel.updateOne(
                { _id: campaignId, "turn.generating.token": token },
                {
                    $set: {
                        "turn.phase": "players",
                        "turn.startedAt": new Date(),
                        "turn.eligibleMemberIds": eligible,
                        "turn.declaredMemberIds": [],
                        "turn.generating": null,
                        "turn.failedAt": null,
                        "turn.awaitingChecks": false,
                        "turn.checkRound": 0,
                        "turn.combatActor": null,
                    },
                },
            )
            if (reopened.modifiedCount === 0) log.info({ campaignId: String(campaignId), turnNumber }, "[maddox] Turno do mestre já retomado por outra chamada")
            // Retrato do turno (DND-44): o ponto para onde o dono pode voltar a mesa depois.
            else await (await import("./turn-snapshots")).captureTurnSnapshot(campaignId, turnNumber)
        }
    } catch (error) {
        if (error instanceof GenerationInterruptedError || !isActiveMaddoxJob(String(campaignId), jobId)) {
            // Reinício da campanha (DND-50): a trava e as lembranças já foram zeradas pela limpeza; nada a gravar.
            log.info({ campaignId: String(campaignId), turnNumber, round }, "[maddox] narração interrompida: a campanha foi reiniciada")
            live?.end({ messageId: null, error: null })
            return
        }
        // Libera a trava e marca a falha: a retomada só acontece depois de `MADDOX_MASTER_RETRY_MS` (no `GET`/`check`).
        // Sem aviso aos clientes: o estado não mudou, e recarregar já faria a próxima tentativa sem espera.
        log.error({ err: error instanceof Error ? error.message : error, campaignId: String(campaignId), turnNumber, round, retryInMs: MADDOX_MASTER_RETRY_MS }, "[maddox] Falha no turno do mestre")
        // Encerra a geração ao vivo antes de gravar: se a gravação falhar, os clientes não ficam com uma bolha fantasma.
        live?.end({ messageId: null, error: "O Maddox teve um problema ao narrar. Uma nova tentativa acontece em instantes." })
        // As lembranças que ela considerava voltam a esperar a próxima tentativa.
        await (await import("./reminders")).releaseReminders(campaignId, jobId)
        try {
            await MaddoxCampaignModel.updateOne({ _id: campaignId, "turn.generating.token": token }, { $set: { "turn.generating": null, "turn.failedAt": new Date() } })
            if (campaign.plan?.current && await uncertainReview(campaign)) await publishGameChanged(campaignId)
        } catch (writeError) {
            // A trava velha (`MADDOX_MASTER_LOCK_STALE_MS`) ainda permite retomar quando o banco voltar.
            log.error({ err: writeError instanceof Error ? writeError.message : writeError, campaignId: String(campaignId), turnNumber }, "[maddox] Falha ao gravar a falha do turno do mestre")
        }
        return
    } finally {
        clearInterval(heartbeat)
    }
    await publishGameChanged(campaignId)
}

/** O tamanho da fila só diminui: identifica a mesma escrita antes e depois da retomada. */
async function commitPublications(campaign: CampaignDoc, message: MessageDoc, jobId: string, token: string, round: number) {
    const queue = message.pendingPublications
    if (!queue?.requests.length) return
    const campaignId = campaign._id
    const id = String(campaignId)
    const { turnNumber, planEvent } = message
    const { maddoxJobMeta } = await import("./game-live")
    const job = maddoxJobMeta(id, jobId)
    if (!job || !planEvent || planEvent.version !== campaign.plan?.current) throw new GenerationInterruptedError()
    const { narrative, publicationReview, PublicationDenied } = await import("./plan/context")
    const { loadNarrator, publicationClassifier } = await import("./narrator")
    const { maddoxEndUser } = await import("./ai-end-user")
    const { MADDOX_NARRATOR_TOOLS, deferredTools, MaddoxToolError, MADDOX_SCENE_IMAGE_TOOL_NAME } = await import("./master-tools")
    const decision = await narrative(campaign)
    job.plan ??= { version: planEvent.version, chapter: planEvent.chapter, marks: [], reached: planEvent.reached, protectedIds: decision.protectedIds }
    const scope = { _id: message._id, campaignId, discardedBy: null, "planEvent.version": planEvent.version }
    for (const [index, draft] of queue.requests.entries()) {
        const tool = MADDOX_NARRATOR_TOOLS.find(t => t.name === draft.tool && deferredTools.includes(t.name))
        if (!tool) throw new Error("Registro pendente inválido.")
        const input = tool.input.parse(draft.input)
        const remaining = queue.requests.length - index
        const head = { ...scope, "pendingPublications.requests": { $size: remaining } }
        const path = "pendingPublications.requests.0"
        if (draft.sending) throw new Error("Reenvio da revisão aguarda confirmação do dono.")
        const publicationId = `${message._id}:${remaining}`
        const image = draft.tool === MADDOX_SCENE_IMAGE_TOOL_NAME
        const applied = image
            ? await MaddoxSceneImageModel.exists({ campaignId, messageId: message._id, source: "tool" })
            : draft.tool === "save_npc" && await MaddoxNpcModel.exists({ campaignId, lastPublication: publicationId })
        try {
            if (!applied) {
                // Só a revisão disputa o prazo. Uma resposta tardia nunca executa a escrita.
                if (!draft.verdict) await withGenerationTimeout(async signal => {
                    const { model } = await loadNarrator(campaign.rigor)
                    const { classify, window } = await publicationClassifier(id, model, maddoxEndUser(campaign), signal)
                    const answers = draft.answers ?? {}
                    const checked = async (instructions: string, prompt: string) => {
                        const key = createHash("sha256").update(JSON.stringify([instructions, prompt])).digest("hex")
                        if (answers[key] !== undefined) return answers[key]
                        const attempt = randomUUID()
                        const answer = await classify(instructions, prompt, async () => {
                            signal.throwIfAborted()
                            const sent = await MaddoxCampaignMessageModel.collection.updateOne(
                                { ...head, [`${path}.sending`]: null }, { $set: { [`${path}.sending`]: attempt } })
                            if (!sent.matchedCount) throw new GenerationInterruptedError()
                            signal.throwIfAborted()
                        })
                        signal.throwIfAborted()
                        const saved = await MaddoxCampaignMessageModel.collection.updateOne(
                            { ...head, [`${path}.sending`]: attempt },
                            { $set: { [`${path}.answers.${key}`]: answer }, $unset: { [`${path}.sending`]: 1 } })
                        if (!saved.matchedCount) throw new GenerationInterruptedError()
                        answers[key] = answer
                        return answer
                    }
                    const review = await publicationReview(id, planEvent.version, decision, queue.known, checked, [], queue.memories, window, queue.notes)
                    try {
                        await review(draft.output, { narration: message.content })
                        draft.verdict = "approved"
                    } catch (error) {
                        if (!(error instanceof PublicationDenied)) throw error
                        draft.verdict = "denied"
                    }
                    signal.throwIfAborted()
                    const result = await MaddoxCampaignMessageModel.collection.updateOne(
                        { ...head, [`${path}.sending`]: null }, { $set: { [`${path}.verdict`]: draft.verdict } })
                    if (!result.matchedCount) throw new GenerationInterruptedError()
                }, maddoxJobSignal(id, jobId))
                if (draft.verdict !== "approved") throw new PublicationDenied()
                if (!await MaddoxCampaignModel.exists({ _id: campaignId, "turn.generating.token": token, "plan.current": planEvent.version })
                    || !isActiveMaddoxJob(id, jobId)) throw new GenerationInterruptedError()
                await tool.execute({ campaignId, jobId, turnNumber, publicationId }, input as never)
                if (image) await scheduleDraftImages(campaignId, jobId, turnNumber, round, message._id, true)
            }
        } catch (error) {
            if (error instanceof GenerationInterruptedError) throw error
            const refusedMemory = draft.tool === "save_memory" && error instanceof MaddoxToolError &&
                (error.code === "ENGRAMIND_NOT_CONFIGURED" || error.code === "ENGRAMIND_REJECTED")
            if (!refusedMemory && !(error instanceof PublicationDenied) && !(error instanceof MaddoxToolError && draft.tool !== "save_memory"))
                throw new Error("Não foi possível concluir os registros da narração. A mesa retomará as pendências.")
            if (refusedMemory) await MaddoxCampaignMessageModel.collection.updateOne(head, { $set: { memoryWarning: true } })
            log.warn({ campaignId: id, turnNumber, tool: draft.tool }, "[maddox] registro público recusado após a narração")
        }
        const saved = await MaddoxCampaignMessageModel.collection.updateOne(
            head,
            remaining === 1 ? { $unset: { pendingPublications: 1 } } : { $pop: { "pendingPublications.requests": -1 } },
        )
        if (!saved.matchedCount) throw new GenerationInterruptedError()
    }
}

/** Em uma publicação durável, a falha de agendamento mantém o pedido para retomada. */
async function scheduleDraftImages(campaignId: Types.ObjectId, jobId: string, turnNumber: number, round: number, narrationId: Types.ObjectId, durable = false): Promise<void> {
    const { sceneImage, npcPortraits } = takeDraftImages(String(campaignId), jobId)
    if (!sceneImage && !npcPortraits.length) return
    try {
        const images = await import("./scene-images")
        const env = await images.loadSceneImageEnvironment()
        if (sceneImage) {
            await images.scheduleSceneImage(
                {
                    campaignId,
                    source: "tool",
                    turnNumber,
                    segment: round,
                    messageId: narrationId,
                    situation: sceneImage.situation,
                    description: sceneImage.description,
                    caption: sceneImage.caption,
                    characters: sceneImage.characters,
                    npcs: sceneImage.npcs,
                    catalog: sceneImage.catalog,
                },
                env,
            )
        }
        await images.scheduleNpcPortraits(campaignId, npcPortraits, env)
    } catch (error) {
        if (durable) throw error
        log.warn({ err: error instanceof Error ? error.message : String(error), campaignId: String(campaignId), turnNumber }, "[maddox] falha ao pedir a imagem da cena")
    }
}

/**
 * DND-62: o combate tático ainda está na iniciativa (a ordem não fechou: preparação de ficha esperando o jogador, dado dos
 * inimigos na tela). O turno do mestre volta a esperar na rodada da iniciativa — `afterPrepSettled` e o prazo do dado dos
 * inimigos chamam `advanceAfterChecks` com essa rodada — e nada é narrado. `true` = estacionou (ou a trava já não era dela).
 */
async function parkWhileInitiative(campaign: CampaignDoc, token: string, turnNumber: number, round: number): Promise<boolean> {
    const tactical = await import("./tactical-combat")
    let combat = await tactical.findActiveTactical(campaign._id)
    if (!combat || combat.tactical.phase !== "initiative") return false
    const card = await MaddoxCampaignMessageModel.findOne({ campaignId: campaign._id, kind: "combat-roll", "combatRoll.combatId": String(combat._id), "combatRoll.kind": { $in: ["initiative", "enemy-initiative"] } })
        .sort({ _id: -1 })
        .select("turnNumber combatRoll.waitRound")
        .lean<{ turnNumber: number; combatRoll: { waitRound: number | null } }>()
    const waitRound = card && card.turnNumber === turnNumber && typeof card.combatRoll.waitRound === "number" ? card.combatRoll.waitRound : Math.max(0, round - 1)
    // Tudo pronto desde a última conferência: a ordem fecha agora e a narração segue normalmente.
    if (await tactical.finishInitiativeIfReady(campaign._id, turnNumber, waitRound + 1)) {
        combat = await tactical.findActiveTactical(campaign._id)
        if (combat?.tactical.phase === "running") return false
    }
    const parked = await MaddoxCampaignModel.updateOne(
        { _id: campaign._id, "turn.generating.token": token },
        { $set: { "turn.phase": "master", "turn.awaitingChecks": true, "turn.checkRound": waitRound, "turn.generating": null, "turn.failedAt": null, "turn.pauseUntil": null, "turn.combatActor": null } },
    )
    log.warn({ campaignId: String(campaign._id), combatId: String(combat!._id), turnNumber, round, waitRound, parked: parked.modifiedCount > 0 }, "[maddox] continuação adiada: a ordem de iniciativa ainda não fechou")
    return true
}

/**
 * DND-62: o fim da narração não abriu a vez com o combate tático ainda em andamento. Em vez do turno de jogadores genérico
 * (sem card nem campo de texto), o turno do mestre solta a trava marcado como falha: depois de `MADDOX_MASTER_RETRY_MS`, a
 * leitura da mesa o retoma e tenta abrir a vez de novo. `false` = sem combate tático ativo (o turno genérico segue).
 */
async function parkWithoutCombatTurn(campaignId: Types.ObjectId, token: string, turnNumber: number, round: number): Promise<boolean> {
    const live = await (await import("./tactical-combat")).findActiveTactical(campaignId)
    if (!live) return false
    const parked = await MaddoxCampaignModel.updateOne({ _id: campaignId, "turn.generating.token": token }, { $set: { "turn.generating": null, "turn.failedAt": new Date(), "turn.combatActor": null } })
    log.error({ campaignId: String(campaignId), combatId: String(live._id), turnNumber, round, phase: live.tactical.phase, activeIndex: live.tactical.activeIndex, nextKey: live.tactical.nextKey ?? null, parked: parked.modifiedCount > 0, retryInMs: MADDOX_MASTER_RETRY_MS }, "[maddox] combate tático ativo sem vez aberta: turno do mestre volta a tentar")
    return true
}

/**
 * Combate tático, depois de uma narração sem esperas (DND-25): o bloco que acabou fecha e, se ainda houver adversário na
 * fila, o turno do mestre faz a pausa de leitura (`turn.pauseUntil`) e o bloco seguinte entra na fila depois dela; senão,
 * segue para `openCombatTurn` (vez do próximo personagem ou fim do combate).
 */
async function nextCombatStep(campaign: CampaignDoc, token: string, turnNumber: number, round: number): Promise<"done" | null> {
    const tactical = await import("./tactical-combat")
    const step = await tactical.advanceBlock(campaign._id, round)
    if (step.kind !== "npc") return openCombatTurn(campaign, token, turnNumber)
    const pauseUntil = new Date(Date.now() + tactical.combatTiming.npcBlockPauseMs)
    const paused = await MaddoxCampaignModel.updateOne(
        { _id: campaign._id, "turn.generating.token": token },
        { $set: { "turn.awaitingChecks": true, "turn.checkRound": round, "turn.generating": null, "turn.failedAt": null, "turn.pauseUntil": pauseUntil } },
    )
    if (paused.modifiedCount > 0) {
        log.info({ campaignId: String(campaign._id), turnNumber, round, next: step.actorKey }, "[maddox] bloco do combate concluído; pausa antes do próximo adversário")
        tactical.scheduleTimer(`npc-block:${String(campaign._id)}`, tactical.combatTiming.npcBlockPauseMs + 50, async () => {
            const { advanceAfterChecks } = await import("./game-checks")
            await advanceAfterChecks(campaign._id, turnNumber, round)
        })
    }
    return "done"
}

/**
 * Combate tático (Maddox 7), depois da narração sem esperas: abre a vez do próximo personagem (só o membro dele é
 * elegível), põe outro turno do mestre na fila quando os adversários seguem agindo, ou encerra o combate pelo servidor
 * quando o Maddox deixou passar o fim (todos os inimigos ou todos os personagens fora de combate). `null` = sem combate
 * tático (o turno dos jogadores abre como antes).
 */
async function openCombatTurn(campaign: CampaignDoc, token: string, turnNumber: number, source: "narration" | "recovery" = "narration"): Promise<"done" | null> {
    const tactical = await import("./tactical-combat")
    let combat = await tactical.findActiveTactical(campaign._id)
    if (!combat || combat.tactical.phase !== "running") {
        if (combat) log.warn({ campaignId: String(campaign._id), combatId: String(combat._id), turnNumber, source, phase: combat.tactical.phase, result: "not-running" }, "[maddox] vez do combate não aberta")
        return null
    }
    const enemies = tactical.livingEnemies(combat).length
    // DND-25: nenhum personagem consciente (todos com 0 PV, mesmo que alguém ainda esteja morrendo) = derrota na hora.
    const standing = tactical.consciousCharacters(combat).length > 0
    if (enemies === 0 || !standing) {
        const stale = (combat.tactical.staleEndNarrations ?? 0) + 1
        if (stale >= MADDOX_COMBAT_FORCE_END_AFTER || !standing) {
            const { applyCombatDrafts, finishCombatTurn } = await import("./combat")
            const outcome = enemies === 0 ? "vitoria" : "derrota"
            const applied = await applyCombatDrafts(campaign, turnNumber, [
                {
                    type: "end",
                    outcome,
                    summary: enemies === 0 ? "Todos os inimigos caíram." : "Nenhum personagem ficou de pé.",
                    masterNotes: "Encerrado pelo servidor: o Maddox não chamou end_combat.",
                    combatants: combat.combatants.map((item) => ({ name: item.name, outcome: item.tactical?.defeated ? ("derrotado" as const) : ("ileso" as const) })),
                    rewards: [],
                    characterStates: [],
                    finalScene: "",
                },
            ])
            for (const plan of applied.messages) await MaddoxCampaignMessageModel.create({ campaignId: campaign._id, turnNumber, phase: "master", kind: "combat", content: "", segment: 0, combat: plan })
            await finishCombatTurn(campaign, turnNumber, 0)
            log.warn({ campaignId: String(campaign._id), combatId: String(combat._id), outcome }, "[maddox] combate tático encerrado pelo servidor")
            return null
        }
        await tactical.mutateTactical(campaign._id, (live) => {
            live.tactical.staleEndNarrations = stale
        })
        combat = await tactical.findActiveTactical(campaign._id)
        if (!combat) return null
    }
    const before = { combatId: String(combat._id), round: combat.tactical.round, activeIndex: combat.tactical.activeIndex, nextKey: combat.tactical.nextKey ?? null }
    const next = await tactical.advanceToNextCharacter(campaign._id, turnNumber)
    // DND-62: a decisão de abrir (ou não) a vez fica no log, com o estado do combate antes dela.
    const decision = { campaignId: String(campaign._id), turnNumber, source, ...before, preparedNow: Boolean(next.preparedNow), result: next.kind, ...(next.kind === "player" ? { actorKey: next.actorKey } : {}) }
    if (next.kind === "none") {
        log.warn(decision, "[maddox] vez do combate não aberta: nenhum personagem pode agir")
        return null
    }
    log.info(decision, "[maddox] vez do combate")
    if (next.kind === "monsters") {
        // O personagem da vez caiu: os adversários seguintes agem num novo turno do mestre (sem declarações).
        const nextToken = randomUUID()
        const moved = await MaddoxCampaignModel.updateOne(
            { _id: campaign._id, "turn.generating.token": token },
            { $set: { "turn.number": turnNumber + 1, "turn.phase": "master", "turn.startedAt": new Date(), "turn.eligibleMemberIds": [], "turn.declaredMemberIds": [], "turn.generating": { token: nextToken, startedAt: new Date() }, "turn.failedAt": null, "turn.awaitingChecks": false, "turn.checkRound": 0, "turn.combatActor": null } },
        )
        if (moved.modifiedCount > 0) void scheduleMasterTurn(campaign._id, nextToken, turnNumber + 1)
        return "done"
    }
    const opened = await MaddoxCampaignModel.updateOne(
        { _id: campaign._id, "turn.generating.token": token },
        {
            $set: {
                "turn.phase": "players",
                "turn.startedAt": new Date(),
                "turn.eligibleMemberIds": [next.memberId],
                "turn.declaredMemberIds": [],
                "turn.generating": null,
                "turn.failedAt": null,
                "turn.awaitingChecks": false,
                "turn.checkRound": 0,
                ...tactical.combatActorSet(combat!._id, next.actorKey, next.memberId, next.offline),
            },
        },
    )
    if (opened.modifiedCount > 0) await (await import("./turn-snapshots")).captureTurnSnapshot(campaign._id, turnNumber)
    if (opened.modifiedCount > 0 && next.offline) tactical.scheduleAbsenceCheck(String(campaign._id))
    return "done"
}

export type CombatTurnRecoveryReason = "state" | "initiative" | "question"

/**
 * DND-62: auto-recuperação da vez do combate tático. Combate em andamento com a mesa num turno de jogadores sem
 * `combatActor` (a narração abriu o turno genérico antes de a ordem de iniciativa fechar) é um estado sem saída: ninguém
 * tem card nem campo de texto. A vez é retomada pelo mesmo `openCombatTurn` do fim da narração, com a trava de geração
 * pega por troca condicional (só uma chamada vence). Não usa a fila de jobs: pode ser chamada de dentro de um job.
 * `true` = a vez (ou o turno dos adversários) foi aberta.
 */
export async function ensureCombatTurn(campaignOrId: Types.ObjectId | CampaignDoc, reason: CombatTurnRecoveryReason): Promise<boolean> {
    const campaign = campaignOrId instanceof Types.ObjectId ? await MaddoxCampaignModel.findById(campaignOrId).lean<CampaignDoc>() : campaignOrId
    if (!campaign || !combatTurnMissing(campaign)) return false
    const tactical = await import("./tactical-combat")
    const combat = await tactical.findActiveTactical(campaign._id)
    if (!combat || combat.tactical.phase !== "running") return false
    const token = randomUUID()
    const turnNumber = campaign.turn.number
    const claimed = await MaddoxCampaignModel.updateOne(
        { _id: campaign._id, status: "active", "turn.number": turnNumber, "turn.phase": "players", "turn.combatActor": null, "turn.generating": null },
        { $set: { "turn.generating": { token, startedAt: new Date() }, "turn.opexActor": null } },
    )
    if (claimed.modifiedCount === 0) return false
    log.warn({ campaignId: String(campaign._id), combatId: String(combat._id), turnNumber, reason, round: combat.tactical.round, activeIndex: combat.tactical.activeIndex, nextKey: combat.tactical.nextKey ?? null }, "[maddox] combate tático sem vez aberta: retomando a vez")
    let result: "done" | null = null
    try {
        result = await openCombatTurn(campaign, token, turnNumber, "recovery")
    } finally {
        // Sem vez para abrir (o combate terminou pelo servidor, por exemplo): a trava volta e o turno segue como estava.
        if (result !== "done") await MaddoxCampaignModel.updateOne({ _id: campaign._id, "turn.generating.token": token }, { $set: { "turn.generating": null } })
    }
    log.info({ campaignId: String(campaign._id), combatId: String(combat._id), turnNumber, reason, recovered: result === "done" }, "[maddox] retomada da vez do combate")
    // Sem retomada, a mesa não mudou: nenhum aviso (evita o ciclo leitura → aviso → leitura).
    if (result === "done") await publishGameChanged(campaign._id)
    return result === "done"
}

/** Pré-condição barata (só o documento da campanha) do estado sem saída de `ensureCombatTurn`. */
function combatTurnMissing(campaign: CampaignDoc): boolean {
    return campaign.status === "active" && MADDOX_TACTICAL_COMBAT_RIGORS.includes(campaign.rigor) && campaign.turn?.phase === "players" && !campaign.turn.combatActor && !campaign.turn.generating && !campaign.rewind
}

/** Fecha a vez do personagem sem declaração (o jogador da vez saiu da campanha): o turno do mestre segue. */
export async function forceCloseCombatTurn(campaignId: Types.ObjectId): Promise<void> {
    const campaign = await MaddoxCampaignModel.findById(campaignId).lean<CampaignDoc>()
    if (!campaign || campaign.status !== "active" || campaign.turn?.phase !== "players" || !campaign.turn.combatActor) return
    const token = randomUUID()
    const number = campaign.turn.number
    const closed = await MaddoxCampaignModel.updateOne(
        { _id: campaignId, status: "active", "turn.number": number, "turn.phase": "players" },
        { $set: { "turn.number": number + 1, "turn.phase": "master" as MaddoxTurnPhase, "turn.startedAt": new Date(), "turn.eligibleMemberIds": [], "turn.declaredMemberIds": [], "turn.generating": { token, startedAt: new Date() }, "turn.failedAt": null, "turn.checkRound": 0, "turn.awaitingChecks": false, "turn.combatActor": null, "turn.opexActor": null } },
    )
    if (closed.modifiedCount === 0) return
    await publishGameChanged(campaignId)
    void scheduleMasterTurn(campaignId, token, number + 1)
}

/** Narração da rodada `round` (as gravadas antes do Maddox 5 não têm `segment` e contam como a rodada 0). */
const segmentFilter = (round: number) => (round === 0 ? { segment: { $in: [0, null] } } : { segment: round })

/**
 * Teto de duração de uma geração do mestre: passado `MADDOX_MASTER_GENERATION_TIMEOUT_MS`, aborta o provedor (sinal) e
 * rejeita mesmo que a geração não respeite o sinal — o job termina, a fila anda e o pulso da trava para.
 */
export async function withGenerationTimeout<T>(run: (signal: AbortSignal) => Promise<T>, jobSignal: AbortSignal | null = null, timeoutMs: number | null = MADDOX_MASTER_GENERATION_TIMEOUT_MS): Promise<T> {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | null = null
    let onJobAbort: (() => void) | null = null
    const timeout = new Promise<never>((_, reject) => {
        if (timeoutMs !== null)
            timer = setTimeout(() => {
                controller.abort()
                reject(new Error(MADDOX_MASTER_TIMEOUT_MESSAGE))
            }, timeoutMs)
        // Reinício da campanha (DND-50): o job foi interrompido; a geração para na hora, mesmo que ignore o sinal.
        if (jobSignal) {
            onJobAbort = () => {
                controller.abort()
                reject(new GenerationInterruptedError())
            }
            if (jobSignal.aborted) onJobAbort()
            else jobSignal.addEventListener("abort", onJobAbort, { once: true })
        }
    })
    try {
        return await Promise.race([run(controller.signal), timeout])
    } finally {
        if (timer) clearTimeout(timer)
        if (jobSignal && onJobAbort) jobSignal.removeEventListener("abort", onJobAbort)
    }
}

/**
 * DND-28: com o mestre no terminal, a espera não tem o teto de duração do servidor (vale o prazo da reversão; se a campanha
 * voltar ao servidor, a geração dele tem o teto de sempre).
 */
export const masterTimeoutMs = (master: Pick<MaddoxMaster, "engine">): number | null => (master.engine === "harness" ? null : MADDOX_MASTER_GENERATION_TIMEOUT_MS)

/** A geração foi interrompida pelo reinício da campanha (DND-50): nada dela é gravado. */
class GenerationInterruptedError extends Error {
    constructor() {
        super("geração interrompida: a campanha foi reiniciada")
    }
}

/** Põe o turno do mestre (rodada de testes `round`) na fila da campanha (roda em segundo plano; a promessa nunca rejeita). */
export function scheduleMasterTurn(campaignId: Types.ObjectId, token: string, turnNumber: number, round = 0): Promise<void> {
    return enqueueMaddoxJob(String(campaignId), `narração do turno ${turnNumber}${round ? ` (testes ${round})` : ""}`, ({ jobId }) => runMasterTurn(campaignId, token, turnNumber, jobId), { kind: "narration", turnNumber, round })
}

/** Fase do mestre sem geração em andamento (falha ou trava velha): pega a trava e narra. */
async function resumeMasterTurn(campaign: CampaignDoc): Promise<boolean> {
    if (campaign.status !== "active" || campaign.turn?.phase !== "master") return false
    // Esperando as rolagens dos testes: nada a gerar até o último teste da rodada ser rolado. Sem teste pendente (a rolagem
    // foi gravada, mas a continuação não chegou a ser agendada: queda do banco ou do processo), retoma pela mesma troca
    // condicional da rolagem — só uma chamada vence.
    if (campaign.turn.awaitingChecks) {
        if (isCampaignBusy(String(campaign._id))) return false
        const { advanceAfterChecks } = await import("./game-checks")
        const advanced = await advanceAfterChecks(campaign._id, campaign.turn.number, campaign.turn.checkRound ?? 0)
        if (advanced) log.info({ campaignId: String(campaign._id), turnNumber: campaign.turn.number }, "[maddox] Testes da rodada já rolados: retomando a continuação")
        return advanced
    }
    // Volta a um turno em andamento (DND-44): a trava é dela; sem processo vivo, a própria volta é refeita.
    if (campaign.turn.generating?.rewind) {
        ;(await import("./rewind")).recoverRewind(campaign)
        return false
    }
    // Geração na fila ou rodando neste processo: a trava é dela (o pulso a mantém), nada a retomar.
    if (isCampaignBusy(String(campaign._id))) return false
    const generating = campaign.turn.generating
    if (generating && Date.now() - new Date(generating.startedAt).getTime() < MADDOX_MASTER_LOCK_STALE_MS) return false
    const failedAt = campaign.turn.failedAt
    if (!generating && failedAt && Date.now() - new Date(failedAt).getTime() < MADDOX_MASTER_RETRY_MS) return false
    if (campaign.plan?.current && await uncertainReview(campaign)) return false
    const token = randomUUID()
    const stale = new Date(Date.now() - MADDOX_MASTER_LOCK_STALE_MS)
    const retryAfter = new Date(Date.now() - MADDOX_MASTER_RETRY_MS)
    const won = await MaddoxCampaignModel.updateOne(
        {
            _id: campaign._id,
            status: "active",
            "turn.phase": "master",
            "turn.number": campaign.turn.number,
            "turn.awaitingChecks": { $ne: true },
            "turn.generating.rewind.kind": { $exists: false },
            $or: [{ "turn.generating": null, $or: [{ "turn.failedAt": null }, { "turn.failedAt": { $lt: retryAfter } }] }, { "turn.generating.startedAt": { $lt: stale } }],
        },
        { $set: { "turn.generating": { token, startedAt: new Date() } } },
    )
    if (won.modifiedCount === 0) return false
    log.info({ campaignId: String(campaign._id), turnNumber: campaign.turn.number }, "[maddox] Retomando o turno do mestre")
    void scheduleMasterTurn(campaign._id, token, campaign.turn.number, campaign.turn.checkRound ?? 0)
    return true
}

// ── Turno dos jogadores ────────────────────────────────────────────────────────

/** Turno sem nenhum elegível (todos saíram): quem estiver pronto entra no turno atual — não há ninguém esperando. */
async function fillEmptyTurn(campaign: CampaignDoc): Promise<CampaignDoc> {
    if (campaign.status !== "active" || campaign.turn?.phase !== "players" || (campaign.turn.eligibleMemberIds ?? []).length > 0 || campaign.turn.combatActor) return campaign
    const ready = await readyMemberIds(campaign._id)
    if (ready.length === 0) return campaign
    await MaddoxCampaignModel.updateOne(
        { _id: campaign._id, "turn.number": campaign.turn.number, "turn.phase": "players", "turn.eligibleMemberIds": { $size: 0 } },
        { $set: { "turn.eligibleMemberIds": ready } },
    )
    return reloadCampaign(campaign._id)
}

/**
 * Fecha o turno dos jogadores se todos os elegíveis presentes já declararam (ao menos uma declaração).
 * A transição é condicional: só uma chamada vence e roda o turno do mestre.
 */
export async function evaluateTurn(campaignId: Types.ObjectId): Promise<void> {
    const campaign = await MaddoxCampaignModel.findById(campaignId).lean<CampaignDoc>()
    if (!campaign || campaign.status !== "active") return
    if (campaign.turn?.phase === "master") {
        await resumeMasterTurn(campaign)
        return
    }
    // Descanso aberto (DND-58): quem está offline conclui a parte dele já aqui, mesmo antes de qualquer declaração.
    const online = await onlineUserIds(String(campaignId))
    const restBlocked = await (await import("./rest")).restBlocksTurn(campaignId, online)
    const declared = idSet(campaign.turn?.declaredMemberIds)
    const eligibleIds = (campaign.turn?.eligibleMemberIds ?? []).map(String)
    if (eligibleIds.length === 0 || declared.size === 0) return

    const eligibleMembers = await MaddoxCampaignMemberModel.find({ _id: { $in: eligibleIds }, campaignId, status: "joined" }).select("userId kind opex.addedAt createdAt").lean<Pick<MemberDoc, "_id" | "userId" | "kind" | "opex" | "createdAt">[]>()
    // Personagens Opex (DND-26) ficam fora da regra dos humanos: agem depois, um de cada vez.
    const humans = eligibleMembers.filter((member) => member.kind !== "opex")
    const required = online ? humans.filter((member) => online.has(member.userId)) : humans
    const pending = required.filter((member) => !declared.has(String(member._id)))
    if (pending.length > 0) return
    // Descanso aberto (DND-58): o turno só avança quando cada personagem do descanso concluiu a parte dele.
    if (restBlocked) return
    if (campaign.turn.opexActor) return
    const opex = eligibleMembers.filter((member) => member.kind === "opex" && !declared.has(String(member._id)))
    if (opex.length > 0) {
        // Mesa sem nenhuma ação humana (todos offline) não avança sozinha, nem com Opex.
        if (!humans.some((member) => declared.has(String(member._id)))) return
        const next = [...opex].sort((a, b) => new Date(a.opex?.addedAt ?? a.createdAt).getTime() - new Date(b.opex?.addedAt ?? b.createdAt).getTime())[0]!
        const started = await MaddoxCampaignModel.updateOne(
            { _id: campaignId, status: "active", "turn.number": campaign.turn.number, "turn.phase": "players", $or: [{ "turn.opexActor": null }, { "turn.opexActor": { $exists: false } }] },
            { $set: { "turn.opexActor": { memberId: next._id, startedAt: new Date(), questions: 0, failedAt: null, error: null } } },
        )
        if (started.modifiedCount === 0) return
        log.info({ campaignId: String(campaignId), turnNumber: campaign.turn.number, memberId: String(next._id) }, "[maddox] Vez do Personagem Opex")
        await publishGameChanged(campaignId)
        return
    }

    const token = randomUUID()
    const number = campaign.turn.number
    const closed = await MaddoxCampaignModel.updateOne(
        { _id: campaignId, status: "active", "turn.number": number, "turn.phase": "players" },
        { $set: { "turn.number": number + 1, "turn.phase": "master" as MaddoxTurnPhase, "turn.startedAt": new Date(), "turn.eligibleMemberIds": [], "turn.declaredMemberIds": [], "turn.generating": { token, startedAt: new Date() }, "turn.failedAt": null, "turn.checkRound": 0, "turn.awaitingChecks": false, "turn.combatActor": null, "turn.opexActor": null } },
    )
    if (closed.modifiedCount === 0) return
    log.info({ campaignId: String(campaignId), turnNumber: number, required: required.length, presence: online ? "pusher" : "unknown" }, "[maddox] Turno dos jogadores fechado")
    await publishGameChanged(campaignId)
    void scheduleMasterTurn(campaignId, token, number + 1)
}

/** 409 `ALREADY_DECLARED` se o membro já declarou ou passou neste turno (lista do turno ou mensagem gravada). */
async function assertNotDeclared(campaign: CampaignDoc, target: MemberDoc): Promise<void> {
    const turnNumber = campaign.turn.number
    const declared = idSet(campaign.turn.declaredMemberIds).has(String(target._id)) || Boolean(await MaddoxCampaignMessageModel.exists({ campaignId: campaign._id, turnNumber, memberId: target._id, turnAction: true }))
    if (declared) throw new DomainError(409, "Este jogador já declarou neste turno.", "ALREADY_DECLARED")
}

/** Grava a declaração/"não fazer nada" de um membro e a conta no turno (409 se o turno fechou no meio). */
export async function recordTurnAction(campaign: CampaignDoc, target: MemberDoc, character: CharacterDoc | null, kind: "declaration" | "pass", content: string, skippedBy: string | null, extra: { offlineSkip?: boolean; combatTurn?: boolean } = {}) {
    const turnNumber = campaign.turn.number
    if (idSet(campaign.turn.declaredMemberIds).has(String(target._id))) throw new DomainError(409, "Este jogador já declarou neste turno.", "ALREADY_DECLARED")
    let message
    try {
        message = await MaddoxCampaignMessageModel.create({
            campaignId: campaign._id,
            turnNumber,
            phase: "players",
            kind,
            memberId: target._id,
            userId: target.userId,
            characterId: character?._id ?? null,
            characterName: character?.name ?? null,
            content,
            skippedBy,
            turnAction: true,
            ...(extra.offlineSkip ? { offlineSkip: true } : {}),
            ...(extra.combatTurn ? { combatTurn: true } : {}),
        })
    } catch (error) {
        if (isDuplicateKey(error)) throw new DomainError(409, "Este jogador já declarou neste turno.", "ALREADY_DECLARED")
        throw error
    }
    const counted = await MaddoxCampaignModel.updateOne(
        { _id: campaign._id, status: "active", "turn.number": turnNumber, "turn.phase": "players", "turn.eligibleMemberIds": target._id },
        { $addToSet: { "turn.declaredMemberIds": target._id } },
    )
    if (counted.matchedCount === 0) {
        // A volta a um turno pode ter marcado a mensagem como descartada no meio (DND-44): a declaração recusada não pode
        // ficar no banco, nem como descarte. Por isso a exclusão ignora o filtro de descarte.
        await MaddoxCampaignMessageModel.deleteOne({ _id: message._id }).setOptions(INCLUDE_DISCARDED)
        throw new DomainError(409, "O turno dos jogadores já foi encerrado.", "TURN_CLOSED")
    }
}

export const characterOf = async (member: MemberDoc) => (member.characterId ? MaddoxCharacterModel.findById(member.characterId).lean<CharacterDoc>() : null)

// ── API do serviço ─────────────────────────────────────────────────────────────

/** Dono inicia a campanha: exige o cenário concluído e a própria entrevista de personagem. */
export async function startCampaign(campaignId: string, userId: string): Promise<MaddoxGameStateDto> {
    const { campaign } = await loadAsMember(campaignId, userId)
    if (campaign.ownerId !== userId) throw new DomainError(403, "Só o dono da campanha pode iniciá-la.", "FORBIDDEN")
    if (campaign.status === "lobby" || campaign.status === "interview") {
        if (campaign.scenarioInterview?.status !== "done" || campaign.status === "interview") throw new DomainError(409, "Conclua a entrevista de cenário com o Maddox antes de iniciar a campanha.", "SCENARIO_PENDING")
    } else {
        throw new DomainError(409, "Esta campanha já foi iniciada.", "CAMPAIGN_ALREADY_STARTED")
    }
    if (campaign.plan && !(await (await import("./plan/service")).preparationOf(campaign, userId))?.ready)
        throw new DomainError(409, "Aguarde a preparação da aventura.", "PLAN_PENDING")
    await assertMemberCanPlay(campaignId, userId)
    // DND-28: o Maddox precisa estar disponível antes de qualquer escrita (a abertura — e a reversão do terminal — dependem
    // dele). Vale para a web e para o MCP.
    const { loadMaddoxSettings, maddoxAvailability } = await import("./settings")
    const availability = await maddoxAvailability((await loadMaddoxSettings()).settings, campaign.rigor)
    if (!availability.available) throw new DomainError(409, availability.reason ?? 'O "Agente Maddox" não está disponível. Fale com um administrador.', "MADDOX_UNAVAILABLE")
    // Depois de um reinício (DND-50): a limpeza, as memórias da partida anterior e os ajustes de ficha precisam ter terminado.
    if (campaign.reset) {
        const [{ assertResetSettled }, { assertSheetsSettled }] = await Promise.all([import("./campaign-reset"), import("./sheet-restore")])
        await assertResetSettled(campaign)
        await assertSheetsSettled(campaign)
    }
    // Cópia das fichas do início (DND-50): é para onde o reinício as devolve.
    await (await import("./turn-snapshots")).captureStartCopy(campaign._id)

    const token = randomUUID()
    const now = new Date()
    const started = await MaddoxCampaignModel.updateOne(
        { _id: campaign._id, status: "lobby", "scenarioInterview.status": "done", "plan.revision": campaign.plan?.revision ?? null, "plan.current": campaign.plan?.current ?? null, ...(campaign.reset ? { "reset.id": campaign.reset.id } : { reset: null }) },
        { $set: { status: "active", startedAt: now, reset: null, turn: { number: 1, phase: "master", startedAt: now, eligibleMemberIds: [], declaredMemberIds: [], generating: { token, startedAt: now }, failedAt: null, checkRound: 0, awaitingChecks: false } } },
    )
    if (started.modifiedCount === 0) throw new DomainError(409, "Esta campanha já foi iniciada.", "CAMPAIGN_ALREADY_STARTED")
    await recordAudit({ userId, entidade: MADDOX_CAMPAIGN_AUDIT_ENTITY, entidadeId: campaignId, acao: AcaoAuditoria.ATUALIZAR, antes: { status: campaign.status }, depois: { status: "active", turn: 1 } })
    await publishGameChanged(campaign._id)
    void scheduleMasterTurn(campaign._id, token, 1)
    return getGameState(campaignId, userId)
}

/** Declaração ou "Não fazer nada". Falar com o mestre é o "Conversar com o Mestre" (DND-74, `submitTalk`). */
export async function submitGameAction(campaignId: string, input: MaddoxGameActionInput, userId: string): Promise<MaddoxGameStateDto> {
    const loaded = await loadAsMember(campaignId, userId)
    assertActive(loaded.campaign)
    await assertMemberCanPlay(campaignId, userId)
    assertPlayersTurn(loaded.campaign)
    const campaign = await fillEmptyTurn(loaded.campaign)
    const member = loaded.member
    // Combate tático (Maddox 7): a vez é de um personagem só.
    const inCombatTurn = Boolean(campaign.turn.combatActor)
    if (inCombatTurn) {
        if (String(campaign.turn.combatActor!.memberId) !== String(member._id)) throw new DomainError(409, "Não é a vez do seu personagem no combate.", "NOT_YOUR_COMBAT_TURN")
        if (input.kind === "declaration") throw new DomainError(409, "No combate, use os botões de Ação e Ação bônus (ou \"Outra ação\" para texto livre).", "COMBAT_USE_ACTIONS")
        const { endCombatTurn } = await import("./tactical-actions")
        return endCombatTurn(campaignId, {}, userId)
    }
    if (!inCombatTurn && !idSet(campaign.turn.eligibleMemberIds).has(String(member._id))) throw new DomainError(409, "Você entra no jogo a partir do próximo turno.", "NEXT_TURN")
    // Personagens Opex agindo (DND-26): os humanos já fecharam a vez deles.
    if (!inCombatTurn && campaign.turn.opexActor && String(campaign.turn.opexActor.memberId) !== String(member._id)) {
        throw new DomainError(409, "Os Personagens Opex estão agindo. Aguarde a narração do Maddox.", "OPEX_TURN")
    }
    const character = await characterOf(member)

    if (input.kind === "declaration" && MADDOX_DECLARATION_VALIDATION_RIGORS.includes(campaign.rigor)) {
        // Já declarou (ou clique duplo): responde ALREADY_DECLARED sem pagar uma validação por IA que seria descartada.
        await assertNotDeclared(campaign, member)
        const { validateDeclaration } = await import("./action-validation")
        const verdict = await validateDeclaration({ campaign, character, content: input.content, endUser: maddoxEndUser(campaign, userId) })
        if (!verdict.valid) throw new DomainError(409, verdict.reason, "ACTION_INVALID")
    }

    await recordTurnAction(campaign, member, character, input.kind, input.kind === "declaration" ? input.content : "", null)
    await publishGameChanged(campaign._id)
    await evaluateTurn(campaign._id)
    return getGameState(campaignId, userId)
}

/**
 * Ponta da conversa do membro com o mestre neste turno (`null` = conversa nova): a última resposta do Maddox a uma
 * conversa dele ou, quando o mestre só corrigiu sem balão (DND-74), a última mensagem de conversa dele.
 */
export async function lastTalkTip(campaignId: Types.ObjectId, turnNumber: number, memberId: Types.ObjectId): Promise<Types.ObjectId | null> {
    const talks = await MaddoxCampaignMessageModel.find({ campaignId, turnNumber, memberId, $or: [{ kind: "question" }, { kind: "reminder", "reminder.talk": true }] })
        .select("_id")
        .lean<{ _id: Types.ObjectId }[]>()
    if (!talks.length) return null
    const answer = await MaddoxCampaignMessageModel.findOne({ campaignId, turnNumber, kind: "answer", error: null, replyToId: { $in: talks.map((item) => item._id) } })
        .sort({ _id: -1 })
        .select("_id")
        .lean<{ _id: Types.ObjectId }>()
    const lastTalk = talks.reduce((latest, item) => (String(item._id) > String(latest._id) ? item : latest))
    if (!answer || String(lastTalk._id) > String(answer._id)) return lastTalk._id
    return answer._id
}

/**
 * Gera e grava a resposta do mestre a uma pergunta, transmitindo a todos; falha grava a resposta com `error`. Roda DENTRO
 * de um job da fila da campanha (a resposta de uma pergunta do Personagem Opex, DND-26, roda no job do próprio Opex).
 */
export async function answerQuestion(campaignId: Types.ObjectId, jobId: string, turnNumber: number, questionId: Types.ObjectId, characterName: string, question: string, options: { reminder?: boolean; talk?: boolean } = {}): Promise<{ content: string; error: string | null }> {
    const live = beginLive(String(campaignId), { kind: "answer", turnNumber, replyToId: String(questionId) })
    // DND-74: ids gerados daqui em diante são maiores (processo único): as linhas de resultado gravadas por este job.
    const since = new Types.ObjectId()
    let content = ""
    let error: string | null = null
    try {
        const master = await getMaddoxMaster(String(campaignId))
        content = await withGenerationTimeout((signal) => master.answer({ campaignId: String(campaignId), jobId, turnNumber, questionId: String(questionId), characterName, question, reminderId: options.reminder ? String(questionId) : null, talk: Boolean(options.talk), signal }, live), maddoxJobSignal(String(campaignId), jobId), masterTimeoutMs(master))
        if (!isActiveMaddoxJob(String(campaignId), jobId)) throw new GenerationInterruptedError()
    } catch (failure) {
        // Reinício da campanha (DND-50): a resposta não é gravada (a pergunta também some na limpeza).
        if (failure instanceof GenerationInterruptedError || !isActiveMaddoxJob(String(campaignId), jobId)) {
            live.end({ messageId: null, error: null })
            return { content: "", error: MADDOX_ANSWER_FAILED_MESSAGE }
        }
        log.warn({ err: failure instanceof Error ? failure.message : String(failure), campaignId: String(campaignId), turnNumber }, "[maddox] Falha ao responder a pergunta")
        error = MADDOX_ANSWER_FAILED_MESSAGE
    }
    // DND-74: na conversa com o mestre, um pedido resolvido por correção dispensa o balão (só a linha de resultado); sem
    // texto e sem nada gravado, é falha (a conversa volta a esperar a próxima narração).
    if (!error && options.talk && !content.trim()) {
        if (await talkActed(campaignId, jobId, since)) {
            live.end({ messageId: null, error: null })
            await (await import("./level-ups")).commitProgression(campaignId, jobId, turnNumber)
            await (await import("./reminders")).commitReminders(campaignId, jobId, turnNumber)
            await publishGameChanged(campaignId)
            return { content: "", error: null }
        }
        log.warn({ campaignId: String(campaignId), jobId, talkId: String(questionId) }, "[maddox] conversa com o mestre sem resposta e sem correção gravada")
        error = MADDOX_ANSWER_FAILED_MESSAGE
    }
    let stored = content
    try {
        const message = await MaddoxCampaignMessageModel.create({ campaignId, turnNumber, phase: "players", kind: "answer", content: error ? "" : content, error, replyToId: questionId })
        stored = message.content
        live.end({ messageId: String(message._id), error })
        // "Avaliar marco de nível" (DND-56): a subida acionada pela resposta entra logo abaixo dela.
        if (!error) await (await import("./level-ups")).commitProgression(campaignId, jobId, turnNumber)
        // DND-59: o lembrete corrigido na hora fica resolvido por esta resposta (guardado como memória ou usado agora);
        // na falha, volta a esperar a próxima narração.
        if (options.reminder) {
            const reminders = await import("./reminders")
            if (error) await reminders.releaseReminders(campaignId, jobId)
            else await reminders.commitReminders(campaignId, jobId, turnNumber)
        }
    } catch (failure) {
        live.end({ messageId: null, error: MADDOX_ANSWER_FAILED_MESSAGE })
        // DND-74: a conversa nunca fica "Aguardando o mestre" depois de o job dela morrer (nunca lança).
        if (options.reminder) await (await import("./reminders")).releaseReminders(campaignId, jobId)
        throw failure
    }
    await publishGameChanged(campaignId)
    return { content: error ? "" : stored, error }
}

/**
 * DND-59: o lembrete (Injetar Lembrança) é corrigido NA HORA por um job da fila, com as mesmas ferramentas do "Pergunte
 * ao mestre" (ficha, PV e, no combate tático, condição, card pendente, adversário e economia). Se uma narração pegar o
 * lembrete antes (ela reivindica os pendentes no começo), o job não faz nada. Nunca espera outro job.
 */
export function scheduleReminderFix(campaignId: Types.ObjectId, reminderId: Types.ObjectId): Promise<void> {
    return enqueueMaddoxJob(
        String(campaignId),
        "conversa com o mestre",
        async ({ jobId }) => {
            const { claimReminder } = await import("./reminders")
            const claimed = await claimReminder(campaignId, jobId, reminderId)
            if (!claimed) return
            await answerQuestion(campaignId, jobId, claimed.turnNumber, reminderId, claimed.characterName, claimed.text, { reminder: true, talk: claimed.talk })
        },
        { kind: "reminder", turnNumber: 0, round: 0 },
    )
}


/** Linhas de resultado que uma correção grava na mesa (DND-74: dispensam o balão de resposta da conversa). */
export const TALK_RESULT_KINDS = ["master-fix", "sheet-change", "combat-fix", "hit-points", "experience", "level-up"] as const

/** O job da conversa gravou alguma correção (linha de resultado) ou decidiu a lembrança com um resultado. */
export async function talkActed(campaignId: Types.ObjectId, jobId: string, since: Types.ObjectId): Promise<boolean> {
    if (jobReminders(String(campaignId), jobId).some((item) => item.decided && item.result)) return true
    return Boolean(await MaddoxCampaignMessageModel.exists({ campaignId, _id: { $gt: since }, kind: { $in: [...TALK_RESULT_KINDS] } }))
}

/** Membro da campanha (404 para quem não participa): acesso ao stream da mesa. */
export async function assertGameMember(campaignId: string, userId: string): Promise<void> {
    await loadAsMember(campaignId, userId)
}

/** Dono registra "não fez nada" no lugar de um jogador ausente (só neste turno). */
export async function skipPlayer(campaignId: string, input: MaddoxSkipPlayerInput, userId: string): Promise<MaddoxGameStateDto> {
    const loaded = await loadAsMember(campaignId, userId)
    if (loaded.campaign.ownerId !== userId) throw new DomainError(403, "Só o dono da campanha pode pular a vez de um jogador.", "FORBIDDEN")
    assertActive(loaded.campaign)
    await assertMemberCanPlay(campaignId, userId)
    assertPlayersTurn(loaded.campaign)
    const campaign = await fillEmptyTurn(loaded.campaign)
    if (!Types.ObjectId.isValid(input.memberId)) throw new DomainError(404, "Jogador não encontrado", "NOT_FOUND")
    const target = await MaddoxCampaignMemberModel.findOne({ _id: new Types.ObjectId(input.memberId), campaignId: campaign._id, status: "joined" }).lean<MemberDoc>()
    if (!target) throw new DomainError(404, "Jogador não encontrado", "NOT_FOUND")
    if (!idSet(campaign.turn.eligibleMemberIds).has(String(target._id))) throw new DomainError(409, "Este jogador entra no jogo a partir do próximo turno.", "NEXT_TURN")
    if (campaign.turn.combatActor) {
        // Combate tático: pula a vez do personagem ativo (ações e rolagens pendentes são canceladas).
        const { skipCombatTurn } = await import("./tactical-actions")
        await skipCombatTurn(campaign, target, userId, false)
        await recordAudit({ userId, entidade: MADDOX_CAMPAIGN_AUDIT_ENTITY, entidadeId: campaignId, acao: AcaoAuditoria.ATUALIZAR, depois: { turn: campaign.turn.number, skipped: target.userId, combat: true } })
        return getGameState(campaignId, userId)
    }
    const character = await characterOf(target)
    await recordTurnAction(campaign, target, character, "pass", "", userId)
    await recordAudit({ userId, entidade: MADDOX_CAMPAIGN_AUDIT_ENTITY, entidadeId: campaignId, acao: AcaoAuditoria.ATUALIZAR, depois: { turn: campaign.turn.number, skipped: target.userId } })
    await publishGameChanged(campaign._id)
    await evaluateTurn(campaign._id)
    return getGameState(campaignId, userId)
}

/** A tentativa é privada e só é válida na cabeça da fila da narração vigente. */
async function uncertainReview(campaign: CampaignDoc) {
    if (!campaign.plan?.current || campaign.turn?.phase !== "master" || campaign.turn.awaitingChecks) return null
    const filter = {
        campaignId: campaign._id, turnNumber: campaign.turn.number, kind: "narration" as const,
        ...segmentFilter(campaign.turn.checkRound ?? 0), discardedBy: null, "planEvent.version": campaign.plan.current,
    }
    const message = await MaddoxCampaignMessageModel.findOne({ ...filter, "pendingPublications.requests.0.sending": { $exists: true } })
        .select("_id +pendingPublications").lean<MessageDoc>()
    const attempt = message?.pendingPublications?.requests[0]?.sending
    return attempt ? { filter, attempt } : null
}

export async function confirmReviewRetry(campaignId: string, userId: string, attempt: string) {
    const { campaign } = await loadAsMember(campaignId, userId)
    if (campaign.ownerId !== userId) throw new DomainError(403, "Só o dono pode autorizar outra cobrança.", "OWNER_ONLY")
    const pending = await uncertainReview(campaign)
    const conflict = () => new DomainError(409, "A revisão mudou. Atualize a mesa.", "REVIEW_CHANGED")
    if (campaign.status !== "active" || pending?.attempt !== attempt || isCampaignBusy(campaignId) ||
        (campaign.turn?.generating && Date.now() - new Date(campaign.turn.generating.startedAt).getTime() < MADDOX_MASTER_LOCK_STALE_MS)) throw conflict()
    const changed = await MaddoxCampaignMessageModel.updateOne(
        { ...pending.filter, "pendingPublications.requests.0.sending": attempt },
        { $unset: { "pendingPublications.requests.0.sending": 1 } })
    if (!changed.modifiedCount) throw conflict()
    await recordAudit({ userId, entidade: MADDOX_CAMPAIGN_AUDIT_ENTITY, entidadeId: campaignId, acao: AcaoAuditoria.ATUALIZAR,
        depois: { turn: campaign.turn?.number, reviewRetryConfirmed: true } })
    await MaddoxCampaignModel.updateOne({ _id: campaign._id, "turn.number": campaign.turn?.number, "turn.phase": "master" }, { $set: { "turn.failedAt": null } })
    return checkTurn(campaignId, userId)
}

/** Qualquer membro pode pedir a reavaliação do turno; a presença é consultada no servidor. */
export async function checkTurn(campaignId: string, userId: string): Promise<MaddoxGameStateDto> {
    const { campaign } = await loadAsMember(campaignId, userId)
    if (campaign.status === "active") {
        // DND-74: conversa com o mestre cujo job morreu (processo reiniciado) fica encerrada como falha.
        if (await (await import("./reminders")).reapStaleTalks(campaign._id)) await publishGameChanged(campaign._id)
        await fillEmptyTurn(campaign)
        if (campaign.turn?.combatActor) {
            const { evaluateCombatAbsence } = await import("./tactical-actions")
            await evaluateCombatAbsence(campaign._id)
        }
        // DND-41: preparação da mesa de combate presa (processo reiniciado) volta para a fila.
        await (await import("./combat-prep")).scheduleCombatPreps(campaign._id).catch((error: unknown) => log.warn({ err: error instanceof Error ? error.message : String(error) }, "[maddox] falha ao retomar a preparação do combate"))
        await evaluateTurn(campaign._id)
    }
    return getGameState(campaignId, userId)
}

/** Membro saiu ou foi removido: deixa de contar no turno atual, que pode fechar. */
export async function onMemberLeftGame(campaignId: Types.ObjectId, memberId: Types.ObjectId): Promise<void> {
    // Testes pendentes dele são cancelados (Maddox 5): a rodada pode terminar e o Maddox continuar sem eles.
    const { cancelMemberChecks } = await import("./game-checks")
    await cancelMemberChecks(campaignId, memberId)
    // Combate tático (Maddox 7): o personagem sai da ordem; se era a vez dele, ela fecha e o turno do mestre segue.
    const { onMemberLeftCombat } = await import("./tactical-actions")
    await onMemberLeftCombat(campaignId, memberId)
    // Descanso aberto (DND-58): as partes de quem saiu são concluídas sem ele.
    await (await import("./rest")).onRestMemberLeft(campaignId, memberId)
    const before = await MaddoxCampaignModel.findById(campaignId).select("turn").lean<Pick<CampaignDoc, "turn">>()
    if (before?.turn?.combatActor && String(before.turn.combatActor.memberId) === String(memberId)) {
        await MaddoxCampaignModel.updateOne({ _id: campaignId }, { $pull: { "turn.eligibleMemberIds": memberId } })
        await forceCloseCombatTurn(campaignId)
        return
    }
    // Personagem Opex removido na vez dele (DND-26): a vez é liberada e o turno segue para o próximo.
    await MaddoxCampaignModel.updateOne({ _id: campaignId, "turn.opexActor.memberId": memberId }, { $set: { "turn.opexActor": null } })
    const pulled = await MaddoxCampaignModel.updateOne({ _id: campaignId, status: "active" }, { $pull: { "turn.eligibleMemberIds": memberId } })
    if (pulled.modifiedCount === 0) return
    await publishGameChanged(campaignId)
    await evaluateTurn(campaignId)
}

// ── Leitura ────────────────────────────────────────────────────────────────────

/** Quem lê as mensagens: o teste pendente só chega ao jogador indicado; a declaração dos outros pode chegar oculta (DND-36). */
interface MessagesViewer extends PlayerActionsViewer {
    memberId: string | null
    showCheckDc: boolean
    /**
     * Dono da campanha: recebe o aviso (com o motivo) dos NPCs Opex que não responderam (DND-27) e o card "Sua mesa está
     * pronta" dos Personagens Opex (DND-41, a ficha deles é dele).
     */
    isOwner: boolean
}

const viewerOf = (campaign: CampaignDoc, member: MemberDoc): MessagesViewer => ({ memberId: String(member._id), showCheckDc: Boolean(campaign.showCheckDc), hidePlayerActions: Boolean(campaign.hidePlayerActions), isOwner: member.role === "owner" })

/** Sugestões de ação da narração só para o personagem de quem vê (DND-30): as dos outros nunca saem do servidor. */
const actionOptionsFor = (message: MessageDoc, viewer: MessagesViewer): string[] | null => {
    if (!viewer.memberId || !message.actionOptions?.length) return null
    const mine = message.actionOptions.find((entry) => String(entry.memberId) === viewer.memberId)
    return mine?.options.length ? [...mine.options] : null
}

const visibleTo = (viewer: MessagesViewer) => (message: MessageDoc) =>
    !(message.kind === "check" && message.check?.status === "pending" && String(message.memberId) !== viewer.memberId) &&
    !(message.kind === "combat-roll" && message.combatRoll?.status === "pending" && message.combatRoll.kind !== "enemy-initiative" && String(message.memberId) !== viewer.memberId) &&
    // DND-41: "Sua mesa está pronta" é privado do dono do personagem (o do Personagem Opex vai ao dono da campanha).
    !(message.kind === "combat-prep" && String(message.memberId) !== viewer.memberId && !(viewer.isOwner && isOpexUserId(message.userId)))

async function messagesDto(all: MessageDoc[], viewer: MessagesViewer): Promise<MaddoxGameMessageDto[]> {
    const messages = all.filter(visibleTo(viewer))
    const characterIds = [...new Set([...messages.map((message) => message.characterId), ...messages.flatMap((message) => (message.rest?.characters ?? []).map((entry) => entry.characterId))].filter((id): id is Types.ObjectId => Boolean(id)).map(String))]
    const skippers = [
        ...new Set(
            messages
                .flatMap((message) => [
                    message.skippedBy,
                    message.check?.rolledBy && message.check.rolledBy !== message.userId ? message.check.rolledBy : null,
                    message.combatRoll?.rolledBy && message.combatRoll.rolledBy !== message.userId ? message.combatRoll.rolledBy : null,
                    // DND-74: a conversa com o mestre mostra o nome do usuário (não do personagem).
                    message.kind === "reminder" && message.reminder?.talk ? message.userId : null,
                ])
                .filter((id): id is string => Boolean(id) && Types.ObjectId.isValid(id!)),
        ),
    ]
    const combatIds = messages.map((message) => message.combat?.combatId).filter((id): id is Types.ObjectId => Boolean(id))
    const [characters, users, combats] = await Promise.all([
        characterIds.length ? MaddoxCharacterModel.find({ _id: { $in: characterIds } }).select("name portraitUrl userId").lean<Pick<CharacterDoc, "_id" | "name" | "portraitUrl" | "userId">[]>() : Promise.resolve([]),
        skippers.length ? User.find({ _id: { $in: skippers } }).select("name username").lean<{ _id: Types.ObjectId; name?: string; username?: string }[]>() : Promise.resolve([]),
        combatIds.length ? import("./combat").then(({ loadCombats }) => loadCombats(combatIds)) : Promise.resolve(null),
    ])
    const { combatEventDto } = combats ? await import("./combat") : { combatEventDto: null }
    const tacticalDto = messages.some((message) => message.combatAction || message.combatRoll || message.combatReaction) ? await import("./tactical-dto") : null
    const opexNpcs = await opexNpcChips(messages, combats)
    const knownFailureNpcs = viewer.isOwner ? await knownFailureNpcIds(messages) : new Set<string>()
    const characterById = new Map(characters.map((character) => [String(character._id), character]))
    // Descanso (DND-58): balões com os retratos e o que cada um pode fazer (o jogador do personagem ou o dono pelo Opex).
    const rests = messages.some((message) => message.kind === "rest")
        ? await (await import("./rest")).restDtos(messages, { userId: "", memberId: viewer.memberId, isOwner: viewer.isOwner }, new Map(characters.map((character) => [String(character._id), character.portraitUrl ?? null])))
        : null
    const userById = new Map(users.map((user) => [String(user._id), user.name?.trim() || user.username || "Dono"]))
    // Cards "Subida de nível" (DND-56): o status de cada degrau é lido agora na campanha.
    const levelUpMessage = messages.find((message) => message.kind === "level-up" && message.levelUp)
    const levels = levelUpMessage || messages.some((message) => message.kind === "experience") ? await import("./level-ups") : null
    const levelCampaign = levelUpMessage ? await MaddoxCampaignModel.findById(levelUpMessage.campaignId).select("_id levelUps").lean<Pick<CampaignDoc, "_id" | "levelUps">>() : null
    const levelLookups = levels && levelCampaign ? await levels.levelUpLookups(levelCampaign) : null
    return messages.map((message) => {
        const character = message.characterId ? characterById.get(String(message.characterId)) : undefined
        const hiddenAction = isHiddenPlayerAction(message, viewer)
        return {
            id: String(message._id),
            turnNumber: message.turnNumber,
            phase: message.phase,
            kind: message.kind,
            memberId: message.memberId ? String(message.memberId) : null,
            characterName: character?.name ?? message.characterName ?? null,
            portraitUrl: character?.portraitUrl ?? null,
            content: hiddenAction ? "" : message.content,
            ...(hiddenAction ? { hiddenAction: true } : {}),
            ...(isOpexUserId(message.userId) || isOpexUserId(character?.userId) ? { opex: true } : {}),
            replyToId: message.replyToId ? String(message.replyToId) : null,
            skippedByName: message.skippedBy ? (userById.get(message.skippedBy) ?? "Dono") : message.offlineSkip ? "ausência (offline)" : null,
            error: message.error ?? null,
            check: message.check ? checkDto(message, viewer, userById) : null,
            combat: (() => {
                const found = message.combat && combats ? combats.get(String(message.combat.combatId)) : undefined
                return found && combatEventDto ? combatEventDto(found, message.combat!.event, opexNpcs.npcIds) : null
            })(),
            combatAction: message.combatAction && tacticalDto ? tacticalDto.combatActionDto(message.combatAction, opexNpcs.actorKeys.has(`${message.combatAction.combatId}:${message.combatAction.actorKey}`)) : null,
            combatRoll:
                message.combatRoll && tacticalDto
                    ? tacticalDto.combatRollDto(message.combatRoll, message.combatRoll.rolledBy && message.combatRoll.rolledBy !== message.userId ? (message.combatRoll.rolledBy === "server" ? "o servidor" : (userById.get(message.combatRoll.rolledBy) ?? "Dono")) : null)
                    : null,
            combatReaction: message.combatReaction && tacticalDto ? tacticalDto.combatReactionDto(message.combatReaction, String(message.memberId) === viewer.memberId) : null,
            offlineSkip: Boolean(message.offlineSkip),
            ...(message.kind === "reminder" ? { reminder: { status: message.reminder?.status ?? "pending", ...(message.reminder?.talk ? { talk: true } : {}) } } : {}),
            ...(message.kind === "reminder" && message.reminder?.talk ? { authorName: (message.userId && userById.get(message.userId)) || character?.name || message.characterName || "Jogador" } : {}),
            ...(message.kind === "master-fix" ? { masterFix: message.masterFix ? { kind: message.masterFix.kind, ...(message.masterFix.status ? { status: message.masterFix.status } : {}) } : null } : {}),
            ...(message.kind === "narration" ? { actionOptions: actionOptionsFor(message, viewer) } : {}),
            // O motivo bruto do provedor só vai ao dono; para os demais o campo nem é serializado (DND-27).
            ...opexNpcFailuresDto(message, viewer, knownFailureNpcs),
            ...(viewer.isOwner && message.memoryWarning ? { memoryWarning: true } : {}),
            ...(message.kind === "combat-prep" && message.combatPrep ? { combatPrep: { characterName: message.combatPrep.characterName, changes: message.combatPrep.changes ?? [], source: message.combatPrep.source ?? null, question: message.combatPrep.question ? { ...message.combatPrep.question, deadline: new Date(message.combatPrep.question.deadline).toISOString(), settled: message.combatPrep.question.settled !== false, halted: message.combatPrep.question.halted ?? null } : null } } : {}),
            ...(message.kind === "rest" && rests?.has(String(message._id)) ? { rest: rests.get(String(message._id))! } : {}),
            ...(message.kind === "rest-request" && message.restId ? { restId: String(message.restId) } : {}),
            ...(message.kind === "rewind" && message.rewindNotice ? { rewindNotice: { event: message.rewindNotice.event, turnNumber: message.rewindNotice.turnNumber, originTurn: message.rewindNotice.originTurn } } : {}),
            ...(message.kind === "level-up" && message.levelUp && levels && levelCampaign && levelLookups ? { levelUp: levels.levelUpCardDto(message.levelUp, levelCampaign, { memberId: viewer.memberId, isOwner: viewer.isOwner }, levelLookups) } : {}),
            ...(message.kind === "experience" && message.experience && levels ? { experience: levels.experienceCardDto(message.experience) } : {}),
            ...(message.kind === "chapter" && message.chapter ? { chapter: { title: message.chapter.title, summary: message.chapter.summary } } : {}),
            createdAt: new Date(message.createdAt).toISOString(),
        }
    })
}

/**
 * Chip "Opex" dos NPCs Opex conhecidos nos cards estruturados (DND-27): os combatentes dos cards de combate (início, fim e
 * ordem) e o autor do card de ação do combate tático. O texto da narração fica sem chip.
 */
/**
 * Falhas dos agentes dos NPCs Opex (DND-27): só o dono recebe, e só as de NPCs que os jogadores já conhecem — o dono também
 * não vê os NPCs só do mestre, então a linha de um deles fica de fora até ele ficar conhecido.
 */
function opexNpcFailuresDto(message: MessageDoc, viewer: MessagesViewer, knownNpcIds: ReadonlySet<string>): { opexNpcFailures?: { npcName: string; reason: string }[] } {
    if (!viewer.isOwner || !message.opexNpcFailures?.length) return {}
    const visible = message.opexNpcFailures.filter((item) => knownNpcIds.has(String(item.npcId)))
    return visible.length ? { opexNpcFailures: visible.map((item) => ({ npcName: item.npcName, reason: item.error })) } : {}
}

/** NPCs citados nas falhas que os jogadores conhecem (`visibility: "players"`), lidos agora: o NPC revelado depois passa a aparecer. */
async function knownFailureNpcIds(messages: readonly MessageDoc[]): Promise<Set<string>> {
    const ids = [...new Set(messages.flatMap((message) => (message.opexNpcFailures ?? []).map((item) => String(item.npcId))))].filter((id) => Types.ObjectId.isValid(id))
    if (!ids.length) return new Set()
    const rows = await MaddoxNpcModel.find({ _id: { $in: ids.map((id) => new Types.ObjectId(id)) }, visibility: "players" }).select("_id").lean<{ _id: Types.ObjectId }[]>()
    return new Set(rows.map((row) => String(row._id)))
}

async function opexNpcChips(messages: readonly MessageDoc[], combats: Map<string, import("../models").IMaddoxCombat> | null): Promise<{ npcIds: Set<string>; actorKeys: Set<string> }> {
    const actions = messages.map((message) => message.combatAction).filter((action): action is NonNullable<MessageDoc["combatAction"]> => Boolean(action && action.actorKind === "combatant"))
    if (!actions.length && !combats?.size) return { npcIds: new Set(), actorKeys: new Set() }
    try {
        const actionCombatIds = [...new Set(actions.map((action) => action.combatId))].filter((id) => Types.ObjectId.isValid(id) && !combats?.has(id))
        const extra = actionCombatIds.length ? await MaddoxCombatModel.find({ _id: { $in: actionCombatIds.map((id) => new Types.ObjectId(id)) } }).select("combatants.npcId combatants.tactical.actorKey").lean<Pick<IMaddoxCombat, "_id" | "combatants">[]>() : []
        const all = [...(combats?.values() ?? []), ...extra]
        const { knownOpexNpcIds } = await import("./opex-npcs")
        const npcIds = await knownOpexNpcIds(all.flatMap((combat) => (combat.combatants ?? []).map((item) => item.npcId)))
        const actorKeys = new Set<string>()
        for (const combat of all) {
            for (const item of combat.combatants ?? []) if (item.npcId && item.tactical?.actorKey && npcIds.has(String(item.npcId))) actorKeys.add(`${String(combat._id)}:${item.tactical.actorKey}`)
        }
        return { npcIds, actorKeys }
    } catch (error) {
        log.warn({ err: error instanceof Error ? error.message : String(error) }, "[maddox] chips dos NPCs Opex indisponíveis")
        return { npcIds: new Set(), actorKeys: new Set() }
    }
}

function checkDto(message: MessageDoc, viewer: MessagesViewer, userById: Map<string, string>): MaddoxGameCheckDto {
    const check = message.check!
    const byOwner = Boolean(check.rolledBy && check.rolledBy !== message.userId)
    return {
        status: check.status,
        round: check.round,
        kind: check.kind,
        ability: check.ability,
        skill: check.skill ?? null,
        mode: check.mode,
        reason: check.reason,
        dc: viewer.showCheckDc ? check.dc : null,
        sheetId: check.sheetId ? String(check.sheetId) : null,
        roll: check.roll ?? null,
        modifierParts: check.modifierParts ?? [],
        rolledByName: byOwner ? (userById.get(check.rolledBy!) ?? "Dono") : null,
        success: viewer.showCheckDc && check.roll ? checkSucceeded(check.roll.total, check.dc, keptD20(check.roll)) : null,
        cancelReason: check.cancelReason ?? null,
        effects: readCheckEffectEntries(check.effects),
    }
}

async function messagesPage(campaignId: Types.ObjectId, before: Types.ObjectId | null, viewer: MessagesViewer): Promise<MaddoxGameMessagesPageDto> {
    const docs = await MaddoxCampaignMessageModel.find({ campaignId, ...(before ? { _id: { $lt: before } } : {}) })
        .sort({ _id: -1 })
        .limit(MADDOX_GAME_PAGE_SIZE + 1)
        .lean<MessageDoc[]>()
    const hasMore = docs.length > MADDOX_GAME_PAGE_SIZE
    const page = docs.slice(0, MADDOX_GAME_PAGE_SIZE).reverse()
    const [messages, images] = await Promise.all([messagesDto(page, viewer), sceneImagesOf(page)])
    return { messages: images.size ? messages.map((message) => (images.has(message.id) ? { ...message, sceneImages: images.get(message.id)! } : message)) : messages, hasMore }
}

/** Imagens das cenas (Maddox 10) das narrações e cards de fim de combate da página. Falha = sem imagens (aviso no log). */
async function sceneImagesOf(page: readonly MessageDoc[]) {
    const ids = page.filter((message) => message.kind === "narration" || (message.kind === "combat" && message.combat?.event === "end")).map((message) => message._id)
    try {
        const { sceneImagesByMessage } = await import("./scene-images")
        return await sceneImagesByMessage(ids)
    } catch (error) {
        log.warn({ err: error instanceof Error ? error.message : String(error) }, "[maddox] imagens das cenas indisponíveis")
        return new Map<string, import("../game-types").MaddoxGameSceneImageDto[]>()
    }
}

async function maddoxAvatarUrl(): Promise<string | null> {
    try {
        const { loadMaddoxSettings } = await import("./settings")
        const { settings } = await loadMaddoxSettings()
        return settings.avatar?.url ?? null
    } catch (error) {
        log.warn({ err: error }, "[maddox] Falha ao carregar o avatar do Maddox")
        return null
    }
}

/** Estado da mesa (o mesmo para todos os membros; `me` é o do usuário). Retoma turno do mestre interrompido. */
export async function getGameState(campaignId: string, userId: string): Promise<MaddoxGameStateDto> {
    const loaded = await loadAsMember(campaignId, userId)
    let campaign = loaded.campaign
    if (campaign.status === "active") {
        if (await resumeMasterTurn(campaign)) campaign = await reloadCampaign(campaign._id)
        campaign = await fillEmptyTurn(campaign)
        // DND-62: combate tático em andamento num turno de jogadores sem vez: a leitura retoma a vez sozinha.
        // Falha na retomada (corrida no combate, por exemplo) não derruba a leitura: a próxima leitura tenta de novo.
        if (combatTurnMissing(campaign)) {
            const recovered = await ensureCombatTurn(campaign, "state").catch((error: unknown) => {
                log.error({ err: error instanceof Error ? error.message : String(error), campaignId: String(campaign._id), turnNumber: campaign.turn?.number }, "[maddox] falha ao retomar a vez do combate na leitura da mesa")
                return false
            })
            if (recovered) campaign = await reloadCampaign(campaign._id)
        }
        // Personagem Opex na vez (DND-26): depois de um reinício, a leitura da mesa retoma a execução (idempotente).
        if (campaign.turn?.phase === "players" && (campaign.turn.opexActor || campaign.turn.combatActor)) void import("./opex-table").then(({ driveOpex }) => driveOpex(campaign._id)).catch(() => undefined)
    }
    // DND-75: preparação da mesa de combate presa (deploy ou reinício) volta à fila na leitura, no máximo a cada 15 s. Sem
    // esperar (como as demais retomadas): a leitura também roda dentro de jobs da fila serial da campanha.
    if (campaign.status === "active") void import("./combat-prep-recovery").then(({ recoverCampaignCombatPreps }) => recoverCampaignCombatPreps(campaign._id))
    // DND-28: tarefas do mestre pelo terminal sem job (reinício) expiram; prazo vencido volta ao servidor (no máximo a cada 15 s).
    void import("./harness-recovery").then(({ recoverCampaignHarnessTasks }) => recoverCampaignHarnessTasks(campaign._id)).catch(() => undefined)
    // Descanso aberto (DND-58): preparações presas (reinício do processo) voltam à fila; a faixa mostra quem falta.
    const restModule = await import("./rest")
    const restWaiting = campaign.status === "active" ? await restModule.restWaiting(campaign._id) : []
    if (restWaiting.length) void restModule.scheduleRestPreps(campaign._id).catch(() => undefined)
    const viewer = viewerOf(campaign, loaded.member)
    // Imagens nas cenas (Maddox 10): as presas (processo reiniciado) viram falha antes da leitura.
    const sceneImages = await import("./scene-images")
    await sceneImages.expireStaleSceneImages(campaign._id).catch((error) => log.warn({ err: error instanceof Error ? error.message : String(error) }, "[maddox] falha ao expirar imagens presas"))
    const [members, page, avatarUrl, npcs, pendingChecks, activeCombat, sceneImageControl, portraitsGenerating] = await Promise.all([
        joinedMembers(campaign._id),
        messagesPage(campaign._id, null, viewer),
        maddoxAvatarUrl(),
        MaddoxNpcModel.find({ campaignId: campaign._id, visibility: "players" }).sort({ name: 1 }).select("name portraitUrl status opex.active").lean<{ _id: Types.ObjectId; name: string; portraitUrl: string | null; status?: IMaddoxNpc["status"]; opex?: { active?: boolean } | null }[]>(),
        campaign.status === "active" && campaign.turn?.phase === "master" && campaign.turn.awaitingChecks
            ? MaddoxCampaignMessageModel.find({ campaignId: campaign._id, turnNumber: campaign.turn.number, kind: "check", "check.round": campaign.turn.checkRound ?? 0, "check.status": "pending" })
                  .sort({ _id: 1 })
                  .select("memberId characterName")
                  .lean<{ _id: Types.ObjectId; memberId: Types.ObjectId; characterName: string | null }[]>()
            : Promise.resolve([]),
        MaddoxCombatModel.findOne({ campaignId: campaign._id, status: "active" }).lean<IMaddoxCombat>(),
        sceneImages.sceneImageControl(campaign, userId),
        sceneImages.generatingPortraitNpcIds(campaign._id).catch(() => new Set<string>()),
    ])
    // Combate tático (Maddox 7): ordem com os PV do grupo, a minha vez e o que o turno do mestre espera.
    const tacticalCombat = activeCombat && activeCombat.mode === "tactical" && activeCombat.tactical ? (activeCombat as import("./tactical-combat").TacticalCombat) : null
    const tacticalModule = tacticalCombat ? await import("./tactical-dto") : null
    const combatActor = campaign.status === "active" && campaign.turn?.phase === "players" ? (campaign.turn.combatActor ?? null) : null
    const pendingCombat =
        tacticalCombat && campaign.turn?.phase === "master"
            ? await MaddoxCampaignMessageModel.find({ campaignId: campaign._id, turnNumber: campaign.turn.number, $or: [{ kind: "combat-roll", "combatRoll.status": "pending", "combatRoll.kind": { $ne: "enemy-initiative" } }, { kind: "combat-reaction", "combatReaction.status": "pending" }] })
                  .sort({ _id: 1 })
                  .select("kind memberId characterName combatRoll.reason combatReaction.description")
                  .lean<{ _id: Types.ObjectId; kind: string; memberId: Types.ObjectId; characterName: string | null; combatRoll?: { reason: string }; combatReaction?: { description: string } }[]>()
            : []
    const userIds = members.map(({ member }) => member.userId).filter((id) => Types.ObjectId.isValid(id))
    const found = userIds.length ? await User.find({ _id: { $in: userIds } }).select("name username").lean<{ _id: Types.ObjectId; name?: string; username?: string }[]>() : []
    const users = new Map(found.map((user) => [String(user._id), user.name?.trim() || user.username || "Usuário"]))
    const eligible = idSet(campaign.turn?.eligibleMemberIds)
    const declared = idSet(campaign.turn?.declaredMemberIds)
    const playersTurn = campaign.status === "active" && campaign.turn?.phase === "players"
    // Barra de XP (DND-63): só no modo Experiência; da ficha saem só nível e XP.
    const { loadXpProgress } = await import("./experience-progress")
    const xpByCharacter = await loadXpProgress(campaign, members.flatMap(({ character }) => (character ? [{ _id: character._id, sheetId: character.sheetId ?? null, ready: isMemberReadyToPlay(character) }] : [])))
    // DND-66: CA de cada personagem (graus com ficha), com os bônus nomeados no tooltip do card "Na mesa".
    // DND-63: PV da ficha no mesmo card, dentro e fora do combate (o grupo vê o PV dos personagens).
    const seatSheetIds = members.map(({ character }) => (character?.sheetId ? String(character.sheetId) : null)).filter((id): id is string => Boolean(id))
    const withSheets = hasLevels(campaign.rigor)
    const seatLoadFailed = (what: string) => (error: unknown) => {
        log.warn({ err: error instanceof Error ? error.message : String(error), campaignId: String(campaign._id) }, `[maddox] ${what} da mesa indisponível`)
        return null
    }
    const viewerOwnsCampaign = campaign.ownerId === userId
    const [armorClasses, hitPoints, prepCaches] = withSheets
        ? await Promise.all([
              import("./armor-class-bonuses").then((module) => module.loadArmorClassSummaries(seatSheetIds)).catch(seatLoadFailed("CA")),
              import("./seat-hit-points").then((module) => module.loadHitPointsSummaries(seatSheetIds)).catch(seatLoadFailed("PV")),
              // DND-78: o dono vê, por personagem, se há preparação de combate guardada (e pode pedir "Repreparar ficha").
              viewerOwnsCampaign ? import("./combat-prep-cache").then((module) => module.loadPrepCacheStatus(campaign._id)).catch(seatLoadFailed("cache da preparação")) : Promise.resolve(null),
          ])
        : [null, null, null]
    const participantHitPoints = (character: CharacterDoc | null): MaddoxGameParticipantDto["hp"] => (character?.sheetId && hitPoints ? hitPoints.get(String(character.sheetId)) : undefined)
    const participantArmorClass = (character: CharacterDoc | null): MaddoxGameParticipantDto["armorClass"] => {
        const calc = character?.sheetId && armorClasses ? armorClasses.get(String(character.sheetId)) : undefined
        if (!character || !calc) return undefined
        const shield = tacticalCombat?.tactical.characters.find((state) => state.characterId === String(character._id))?.flags.shield
        if (!shield) return { value: calc.value, formula: calc.formula, parts: calc.parts ?? [] }
        return { value: calc.value + 5, formula: `${calc.formula.replace(/ = -?\d+$/, "")} + Escudo(5) = ${calc.value + 5}`, parts: [...(calc.parts ?? []), { label: "Escudo (reação)", value: "+5", color: "bonus" }] }
    }
    const participants: MaddoxGameParticipantDto[] = members
        .map(({ member, character }) => ({
            memberId: String(member._id),
            userId: member.userId,
            name: isOpexMember(member) ? MADDOX_OPEX_LABEL : (users.get(member.userId) ?? "Usuário"),
            ...(isOpexMember(member) ? { opex: true } : {}),
            characterName: character?.name ?? null,
            portraitUrl: character?.portraitUrl ?? null,
            role: member.role,
            ready: isMemberReadyToPlay(character),
            eligible: playersTurn && eligible.has(String(member._id)),
            declared: playersTurn && declared.has(String(member._id)),
            xp: character ? (xpByCharacter.get(String(character._id)) ?? null) : null,
            ...(() => {
                const armorClass = participantArmorClass(character)
                return armorClass ? { armorClass } : {}
            })(),
            ...(() => {
                const hp = participantHitPoints(character)
                return hp ? { hp } : {}
            })(),
            ...(() => {
                const cache = character && prepCaches ? prepCaches.get(String(character._id)) : undefined
                return cache ? { prepCache: { characterId: String(character!._id), ...cache } } : {}
            })(),
        }))
        .sort((a, b) => (a.role === "owner" ? 0 : a.opex ? 2 : 1) - (b.role === "owner" ? 0 : b.opex ? 2 : 1))
    // DND-28: quem está com a mesa aberta pelo terminal (MCP das campanhas).
    const { isMcpPresent } = await import("./mcp-presence")
    for (const participant of participants) if (!participant.opex && isMcpPresent(String(campaign._id), participant.userId)) participant.presence = "terminal"
    const master = await masterSeatDto(campaign, users)
    const mine = participants.find((participant) => participant.memberId === String(loaded.member._id))
    const opexActor = opexActorDto(campaign, members, combatActor, loaded.member.role === "owner")
    // Volta a um turno (DND-44): a faixa vai a todos; o botão "Turnos" só ao dono.
    const rewindModule = await import("./rewind")
    const rewindBanner = await rewindModule.rewindBanner(campaign)
    const rewindControl = campaign.ownerId === userId ? await rewindModule.rewindControl(campaign, mine?.ready ?? false) : null
    const pendingReview = !campaign.turn?.generating || Date.now() - new Date(campaign.turn.generating.startedAt).getTime() >= MADDOX_MASTER_LOCK_STALE_MS
        ? await uncertainReview(campaign) : null
    return {
        campaignId: String(campaign._id),
        name: campaign.name,
        rigor: campaign.rigor,
        status: campaign.status,
        resetAt: campaign.reset && campaign.status !== "active" ? new Date(campaign.reset.startedAt).toISOString() : null,
        ownerId: campaign.ownerId,
        maddoxAvatarUrl: avatarUrl,
        turn: {
            number: campaign.turn?.number ?? 0,
            phase: campaign.turn?.phase ?? "master",
            startedAt: campaign.turn?.startedAt ? new Date(campaign.turn.startedAt).toISOString() : null,
            generating: Boolean(campaign.turn?.generating) && !campaign.turn?.generating?.rewind,
            rewinding: Boolean(campaign.turn?.generating?.rewind),
            rewind: rewindBanner,
            masterReviewing: hasPendingReview(String(campaign._id)),
            ...(pendingReview ? { reviewRetry: campaign.ownerId === userId ? pendingReview.attempt : "waiting" } : {}),
            failed: campaign.turn?.phase === "master" && !campaign.turn?.generating && !campaign.turn?.awaitingChecks && Boolean(campaign.turn?.failedAt),
            awaitingChecks: campaign.turn?.phase === "master" && Boolean(campaign.turn?.awaitingChecks),
            pendingChecks: pendingChecks.map((check) => ({ checkId: String(check._id), memberId: String(check.memberId), characterName: check.characterName ?? "Personagem" })),
            restWaiting,
            combatActor:
                combatActor && tacticalCombat
                    ? { actorKey: combatActor.actorKey, memberId: String(combatActor.memberId), characterName: tacticalCombat.tactical.characters.find((item) => item.actorKey === combatActor.actorKey)?.name ?? "Personagem" }
                    : null,
            pendingCombat: pendingCombat.map((item) => ({
                id: String(item._id),
                kind: item.kind === "combat-reaction" ? ("reaction" as const) : ("roll" as const),
                memberId: String(item.memberId),
                characterName: item.characterName ?? "Personagem",
                label: item.combatRoll?.reason ?? item.combatReaction?.description ?? "",
            })),
            opexActor,
        },
        master,
        showCheckDc: Boolean(campaign.showCheckDc),
        npcs: npcs.map((npc) => ({ id: String(npc._id), name: npc.name, portraitUrl: npc.portraitUrl ?? null, status: npc.status ?? "active", portraitGenerating: portraitsGenerating.has(String(npc._id)), ...(npc.opex?.active ? { opex: true } : {}) })),
        canManageOpexNpcs: await (await import("./opex-npcs")).canManageOpexNpcsAs(campaign.ownerId, userId),
        sceneImages: sceneImageControl,
        combat: activeCombat ? { ...(await import("./combat")).combatDto(activeCombat, await (await import("./opex-npcs")).knownOpexNpcIds((activeCombat.combatants ?? []).map((item) => item.npcId))), ...(tacticalCombat && tacticalModule ? { tactical: await tacticalModule.loadTacticalDto(tacticalCombat, { isOwner: campaign.ownerId === userId, hpVisibility: tacticalModule.combatantHpVisibilityOf(campaign) }) } : {}) } : null,
        participants,
        me: {
            memberId: String(loaded.member._id),
            isOwner: campaign.ownerId === userId,
            ready: mine?.ready ?? false,
            eligible: mine?.eligible ?? false,
            declared: mine?.declared ?? false,
            sheet: await mySheet(members.find(({ member }) => String(member._id) === String(loaded.member._id))?.character ?? null),
            combat: tacticalCombat && tacticalModule ? await tacticalModule.myCombatDto(tacticalCombat, String(loaded.member._id), Boolean(combatActor && String(combatActor.memberId) === String(loaded.member._id)), campaign._id, campaign.ownerId === userId) : null,
            rewind: rewindControl,
            levelUps: await (await import("./level-ups")).viewerLevelUps(campaign, { memberId: String(loaded.member._id), isOwner: campaign.ownerId === userId }),
        },
        messages: page.messages,
        hasMore: page.hasMore,
    }
}

/** DND-28: o mestre da mesa (servidor ou o terminal do dono), a tarefa que ele tem aberta e a última reversão. */
async function masterSeatDto(campaign: CampaignDoc, users: Map<string, string>): Promise<MaddoxGameStateDto["master"]> {
    const engine = campaign.masterEngine === "harness" ? "harness" : "server"
    let ownerName = users.get(campaign.ownerId) ?? null
    if (!ownerName && Types.ObjectId.isValid(campaign.ownerId)) {
        const owner = await User.findById(campaign.ownerId).select("name username").lean<{ name?: string; username?: string }>()
        ownerName = owner?.name?.trim() || owner?.username || null
    }
    const open = engine === "harness" ? await (await import("./harness-tasks")).hasOpenHarnessTask(String(campaign._id)) : null
    return {
        engine,
        ownerName: ownerName ?? "Usuário",
        awaitingSince: open ? new Date(open.createdAt).toISOString() : null,
        task: open?.kind ?? null,
        revertedAt: campaign.masterSeat?.revertedAt ? new Date(campaign.masterSeat.revertedAt).toISOString() : null,
    }
}

/** Quem do Personagem Opex está agindo (ou parado com falha) neste turno dos jogadores (DND-26). */
/** O motivo bruto da falha (texto do provedor) só vai ao dono; os demais recebem a mensagem genérica. */
function opexActorDto(campaign: CampaignDoc, members: { member: MemberDoc; character: CharacterDoc | null }[], combatActor: CampaignDoc["turn"]["combatActor"] | null, viewerIsOwner: boolean): NonNullable<MaddoxGameStateDto["turn"]["opexActor"]> | null {
    if (campaign.status !== "active" || campaign.turn?.phase !== "players") return null
    if (combatActor) {
        const found = members.find(({ member }) => String(member._id) === String(combatActor.memberId))
        if (!found || !isOpexMember(found.member)) return null
        const run = found.member.opex?.run
        const failed = run?.stage === "table" && run.status === "failed"
        return { memberId: String(found.member._id), characterName: found.character?.name || MADDOX_OPEX_LABEL, failed, error: failed ? ((viewerIsOwner ? run?.error : null) ?? MADDOX_OPEX_FAILED_MESSAGE) : null, combat: true }
    }
    const actor = campaign.turn.opexActor
    if (!actor) return null
    const found = members.find(({ member }) => String(member._id) === String(actor.memberId))
    return { memberId: String(actor.memberId), characterName: found?.character?.name || MADDOX_OPEX_LABEL, failed: Boolean(actor.failedAt), error: actor.failedAt ? ((viewerIsOwner ? actor.error : null) ?? MADDOX_OPEX_FAILED_MESSAGE) : null, combat: false }
}

/** Mensagens anteriores a `before` (paginação "Carregar anteriores"). */
export async function listGameMessages(campaignId: string, before: string | null, userId: string): Promise<MaddoxGameMessagesPageDto> {
    const { campaign, member } = await loadAsMember(campaignId, userId)
    if (before !== null && !Types.ObjectId.isValid(before)) throw new DomainError(400, "Cursor inválido", "INVALID_CURSOR")
    await dbConnect()
    return messagesPage(campaign._id, before ? new Types.ObjectId(before) : null, viewerOf(campaign, member))
}

/** Ficha D&D do MEU personagem (só a minha chega à tela). */
async function mySheet(character: CharacterDoc | null): Promise<{ id: string; slug: string } | null> {
    if (!character?.sheetId) return null
    const { CharacterSheet } = await import("@/features/character-sheets/models/character-sheet")
    const sheet = await CharacterSheet.findById(character.sheetId).select("slug").lean<{ _id: Types.ObjectId; slug: string }>()
    return sheet ? { id: String(sheet._id), slug: sheet.slug } : null
}
