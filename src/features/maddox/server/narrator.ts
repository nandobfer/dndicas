import { randomUUID } from "node:crypto"
import { createStepCostMeter } from "@/lib/ai/step-cost"
import { Types } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { loggerFor } from "@/lib/logger"
import { User } from "@/features/users/models/user"
import {
    MADDOX_MASTER_GENERATION_TIMEOUT_MS,
    MADDOX_MASTER_TIMEOUT_MESSAGE,
    MADDOX_MCP_SERVER_NAME,
    MADDOX_NARRATION_CONSUMPTION_ORIGIN,
    MADDOX_NARRATOR_HISTORY_CHARS,
    MADDOX_NARRATOR_INDEX_ITEMS,
    MADDOX_NARRATOR_MAX_STEPS,
    MADDOX_COMBAT_OUTCOME_LABELS,
    MADDOX_COMBAT_DIFFICULTY_DEFAULT,
    MADDOX_DEFAULT_DENSITY,
    type MaddoxRigorLevel,
} from "../constants"
import { createMarkupFilter } from "../catalog-markup"
import { dropRewrittenParagraphs, splitOpenParagraph } from "../narration-dedupe"
import {
    MaddoxCampaignMemberModel,
    MaddoxCampaignMessageModel,
    MaddoxCampaignModel,
    MaddoxCharacterModel,
    MaddoxCombatModel,
    MaddoxNpcModel,
    type IMaddoxCampaign,
    type IMaddoxCombat,
    type IMaddoxCampaignMessage,
    type IMaddoxCharacter,
    type IMaddoxNpc,
} from "../models"
import type { MaddoxSettings } from "../schemas"
import { resolveNarratorModel, type MaddoxResolvedModel } from "../model-resolution"
import type { MaddoxAnswerContext, MaddoxMaster, MaddoxMasterSink, MaddoxNarrationContext, MaddoxRestExchangeContext } from "./game-master"
import { checkTitle, sheetSummary, type MaddoxCheckSheet } from "../check-modifier"
import { readCheckEffectEntries } from "../check-effects"
import { worldCatalogOf } from "../world-catalog"
import { restTranscriptLine } from "../rest-rules"
import { buildNarratorInstructions, checkResultLine, narratorTaskText, narratorTranscript, usesChecks, usesCombat, usesTacticalCombat, type NarratorCheckResult, type NarratorDeclaration, type NarratorPromptContext, type NarratorTacticalTask, type NarratorTask } from "./narrator-prompt"
import { isOpexUserId } from "./opex-members"
import { MADDOX_CHECK_RIGORS, MADDOX_OPEX_LABEL, MADDOX_SHEET_RIGORS, MADDOX_TACTICAL_COMBAT_RIGORS, maddoxOpexNpcFallbackNote } from "../constants"

/**
 * Maddox narrador (Maddox 4) — SOMENTE servidor. Monta as instruções com o estado gravado da campanha, gera em
 * streaming e grava o estado pelas ferramentas:
 *
 * - provedores diretos (Gemini, Anthropic, OpenAI, DeepSeek): `streamText` com as ferramentas da AI SDK;
 * - OpenCode: `streamAi` na sessão `narrator` da campanha, com as ferramentas pelo MCP do Maddox e o token de turno.
 *
 * A camada de IA e a SDK `ai` entram sob demanda.
 */

const log = loggerFor({ module: "maddox", feature: "narrator" })

export type NarratorModel = MaddoxResolvedModel

export async function publicationClassifier(campaignId: string, model: NarratorModel, endUser: string | null, signal?: AbortSignal) {
    const window = await import("@/lib/ai/catalog").then(async ({ listAiModels }) =>
        (await listAiModels(model.provider)).find(row => row.id === model.model)?.contextWindow).catch(() => null)
    const classify = async (instructions: string, prompt: string, dispatch?: () => Promise<void>) => {
        const { generateAiText } = await import("@/lib/ai/stream")
        signal?.throwIfAborted()
        const result = await generateAiText({
            provider: model.provider, model: model.model, agent: model.agent, variant: model.variant,
            instructions, prompt, title: "Maddox · sigilo da aventura", signal, endUser, dispatch,
            consumption: { origin: MADDOX_NARRATION_CONSUMPTION_ORIGIN, subject: campaignId },
        })
        return result.text
    }
    return { classify, window }
}

/**
 * Modelo do narrador (o "Maddox" da aba) para o rigor da campanha: o bloco do nível ou o padrão (DND-32);
 * indisponível = 409 `MADDOX_UNAVAILABLE` com o motivo.
 */
export async function loadNarrator(rigor?: MaddoxRigorLevel | null): Promise<{ settings: MaddoxSettings; model: NarratorModel }> {
    const [{ loadMaddoxSettings }, { availability }] = await Promise.all([import("./settings"), import("@/features/ai/server/settings")])
    const { settings } = await loadMaddoxSettings()
    const model = resolveNarratorModel(settings, rigor)
    const status = await availability({ enabled: settings.enabled, provider: model?.provider ?? null, model: model?.model ?? null }, '"Agente Maddox"')
    if (!status.available || !model) throw new DomainError(409, status.reason ?? 'O "Agente Maddox" não está disponível. Fale com um administrador.', "MADDOX_UNAVAILABLE")
    return { settings, model }
}

// ── Contexto ───────────────────────────────────────────────────────────────────

interface LoadedContext {
    campaign: IMaddoxCampaign
    prompt: Omit<NarratorPromptContext, "instructions" | "agentMemories">
    npcNames: string[]
    /** NPCs Opex vivos (DND-27), consultados nas narrações. */
    opexNpcNames: string[]
    messages: IMaddoxCampaignMessage[]
    /** Combates citados pelos cards da transcrição. */
    combats: Map<string, IMaddoxCombat>
}

async function loadContext(campaignId: Types.ObjectId): Promise<LoadedContext> {
    const campaign = await MaddoxCampaignModel.findById(campaignId).lean<IMaddoxCampaign>()
    if (!campaign) throw new DomainError(404, "Campanha não encontrada", "NOT_FOUND")
    const members = await MaddoxCampaignMemberModel.find({ campaignId, status: "joined" }).select("userId characterId").lean<{ userId: string; characterId: Types.ObjectId | null }[]>()
    const characterIds = members.map((member) => member.characterId).filter((id): id is Types.ObjectId => Boolean(id))
    const userIds = members.map((member) => member.userId).filter((id) => Types.ObjectId.isValid(id))
    const [characters, users, npcs, memories, recent, opexNpcs] = await Promise.all([
        characterIds.length ? MaddoxCharacterModel.find({ _id: { $in: characterIds } }).lean<IMaddoxCharacter[]>() : Promise.resolve([]),
        userIds.length ? User.find({ _id: { $in: userIds } }).select("name username").lean<{ _id: Types.ObjectId; name?: string; username?: string }[]>() : Promise.resolve([]),
        MaddoxNpcModel.find({ campaignId }).sort({ updatedAt: -1 }).limit(MADDOX_NARRATOR_INDEX_ITEMS).lean<IMaddoxNpc[]>(),
        // Memórias da campanha: só no Engramind (missões ativas sempre + as mais recentes); sem a rede, nenhuma.
        import("@/features/engramind/server/campaign-memories").then(({ narratorMemoryIndex }) => narratorMemoryIndex(String(campaignId), MADDOX_NARRATOR_INDEX_ITEMS)),
        MaddoxCampaignMessageModel.find({ campaignId }).sort({ _id: -1 }).limit(200).lean<IMaddoxCampaignMessage[]>(),
        MaddoxNpcModel.find({ campaignId, "opex.active": true, status: { $ne: "dead" } }).sort({ name: 1 }).select("name").lean<{ name: string }[]>(),
    ])
    const sheets = await loadSheetSummaries(campaign, characters)
    const tacticalCombat = usesTacticalCombat(campaign.rigor) ? await tacticalCombatBlock(campaignId) : null
    // Combate narrativo (Maddox 6): o ativo vai ao prompt; os dos cards, à transcrição.
    const combatIds = recent.map((message) => message.combat?.combatId).filter((id): id is Types.ObjectId => Boolean(id))
    const [activeCombat, cardCombats] = await Promise.all([
        usesCombat(campaign.rigor) ? MaddoxCombatModel.findOne({ campaignId, status: "active" }).lean<IMaddoxCombat>() : Promise.resolve(null),
        combatIds.length ? MaddoxCombatModel.find({ _id: { $in: combatIds } }).lean<IMaddoxCombat[]>() : Promise.resolve([]),
    ])
    const userName = new Map(users.map((user) => [String(user._id), user.name?.trim() || user.username || "Jogador"]))
    const byCharacter = new Map(members.filter((member) => member.characterId).map((member) => [String(member.characterId), member.userId]))
    const profileOf = (character: IMaddoxCharacter): Record<string, string> => (character.profile instanceof Map ? Object.fromEntries(character.profile) : { ...(character.profile ?? {}) })
    return {
        campaign,
        npcNames: npcs.map((npc) => npc.name),
        opexNpcNames: opexNpcs.map((npc) => npc.name),
        messages: recent.reverse(),
        combats: new Map(cardCombats.map((combat) => [String(combat._id), combat])),
        prompt: {
            rigor: campaign.rigor,
            campaignName: campaign.name,
            setting: campaign.setting ?? "",
            openingSituation: campaign.openingSituation ?? "",
            worldCatalog: worldCatalogOf(campaign.worldCatalog),
            state: { scene: campaign.state?.scene ?? "", location: campaign.state?.location ?? "", situation: campaign.state?.situation ?? "", pendingDecision: campaign.state?.pendingDecision ?? "" },
            characters: characters
                .filter((character) => character.interview?.status === "done")
                .map((character) => ({
                    name: character.name,
                    // Personagem Opex (DND-26): o Maddox o trata como qualquer personagem; só o rótulo do "jogador" muda.
                    playerName: userName.get(byCharacter.get(String(character._id)) ?? "") ?? (isOpexUserId(byCharacter.get(String(character._id))) ? MADDOX_OPEX_LABEL : "Jogador"),
                    profile: profileOf(character),
                    currentState: character.currentState ?? "",
                    sheet: character.sheetId ? (sheets.get(String(character.sheetId)) ?? null) : null,
                })),
            npcs: npcs.map((npc) => ({ name: npc.name, status: npc.status, visibility: npc.visibility, publicDescription: npc.publicDescription ?? "", masterNotes: npc.masterNotes ?? "", ...(npc.opex?.active ? { opex: true } : {}) })),
            memories: memories.map((memory) => ({ kind: memory.kind, title: memory.title, text: memory.text, visibility: memory.visibility, status: memory.status ?? null })),
            combat: activeCombat
                ? {
                      title: activeCombat.title,
                      location: activeCombat.location ?? "",
                      masterTurns: activeCombat.masterTurns ?? 0,
                      combatants: (activeCombat.combatants ?? []).map((item) => ({ name: item.name, side: item.side, quantity: item.quantity ?? 1, condition: item.condition ?? "", description: item.description ?? "" })),
                  }
                : null,
            tacticalCombat,
        },
    }
}

/** Bloco "Combate tático em andamento" (ordem, PV, CA, condições e quem age) para as instruções. */
async function tacticalCombatBlock(campaignId: Types.ObjectId): Promise<string | null> {
    try {
        const { tacticalView } = await import("./tactical-master")
        const view = await tacticalView(campaignId, undefined)
        if (!view) return null
        return [`## Combate tático em andamento: ${String(view.titulo)}`, "Estado (o servidor mantém; consulte de novo com get_combat):", "```json", JSON.stringify(view, null, 1), "```"].join("\n")
    } catch (error) {
        log.warn({ err: error instanceof Error ? error.message : String(error), campaignId: String(campaignId) }, "[maddox] estado do combate tático indisponível; narrando sem o bloco")
        return null
    }
}

/** Quem age nesta narração do combate tático (`null` = sem combate tático). */
async function tacticalTask(campaignId: Types.ObjectId, round: number): Promise<NarratorTacticalTask | null> {
    const tactical = await import("./tactical-combat")
    const combat = await tactical.findActiveTactical(campaignId)
    if (!combat) return null
    const nameOf = (key: string) => tactical.findActor(combat, key)?.name ?? null
    const block = combat.tactical.phase === "running" ? (combat.tactical.block ?? null) : null
    return {
        phase: combat.tactical.phase,
        queue: combat.tactical.queue.map(nameOf).filter((name): name is string => Boolean(name)),
        next: combat.tactical.nextKey ? nameOf(combat.tactical.nextKey) : null,
        enemiesDown: tactical.livingEnemies(combat).length === 0,
        charactersDown: tactical.consciousCharacters(combat).length === 0,
        ...(block
            ? {
                  block: {
                      kind: block.kind,
                      actor: block.actorKey ? nameOf(block.actorKey) : null,
                      actorKey: block.actorKey ?? null,
                      resumed: round > block.startRound,
                      waits: block.waits,
                      remaining: tactical.remainingBlocks(combat).map(nameOf).filter((name): name is string => Boolean(name)),
                  },
              }
            : {}),
    }
}

/** Faixa de PV de um adversário (sem números exatos), para o agente do NPC Opex escolher o alvo. */
function healthBand(hp: number, hpMax: number, defeated: boolean): string {
    if (defeated || hp <= 0) return "fora de combate"
    const ratio = hpMax > 0 ? hp / hpMax : 1
    if (ratio >= 1) return "ileso"
    if (ratio > 0.5) return "ferido"
    if (ratio > 0.25) return "muito ferido"
    return "quase caindo"
}

const clipLine = (value: string, max: number) => {
    const text = value.replace(/\s+/g, " ").trim()
    return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
}

/**
 * Vez de um NPC Opex no combate tático (DND-27): antes da narração do bloco dele (não retomado), o servidor consulta o
 * agente, que escolhe uma das ações da ficha (ou uma genérica). A decisão vai na tarefa; a falha vira o aviso do dono
 * (o Maddox decide como hoje). Nunca lança: nada fica pendente no banco e a mesa não trava.
 */
async function consultTacticalOpexNpc(campaignId: Types.ObjectId, jobId: string, tactical: NarratorTacticalTask | null): Promise<void> {
    const block = tactical?.block
    if (!tactical || !block || block.kind !== "npc" || block.resumed || !block.actorKey || tactical.enemiesDown || tactical.charactersDown) return
    const tacticalModule = await import("./tactical-combat")
    const combat = await tacticalModule.findActiveTactical(campaignId)
    const actor = combat ? tacticalModule.findActor(combat, block.actorKey) : null
    if (!combat || !actor || actor.kind !== "combatant" || !actor.combatant.npcId) return
    const npc = await MaddoxNpcModel.findOne({ _id: actor.combatant.npcId, campaignId }).lean<IMaddoxNpc>()
    if (!npc?.opex?.active || npc.status === "dead") return
    const { addDraftOpexNpcFailure, setJobOpexNpcConsult } = await import("./game-live")
    try {
        const campaign = await MaddoxCampaignModel.findById(campaignId).select("name rigor setting openingSituation state ownerId").lean<IMaddoxCampaign>()
        if (!campaign) return
        const stats = actor.state.stats
        const describe = (action: (typeof stats.actions)[number]) => {
            if (action.kind === "attack") return `ataque ${action.bonus !== null ? (action.bonus >= 0 ? `+${action.bonus}` : String(action.bonus)) : ""}${action.damage ? `, dano ${action.damage}${action.damageType ? ` ${action.damageType}` : ""}` : ""}${action.ranged ? ", à distância" : ""}`.trim()
            if (action.kind === "save") return `salvaguarda CD ${action.dc ?? "?"}${action.damage ? `, dano ${action.damage}` : ""}`
            return clipLine(action.description, 160)
        }
        const options = [
            ...(stats.multiattack > 1 ? [{ name: "Ataques Múltiplos", detail: `${stats.multiattack} ataques na mesma ação` }] : []),
            ...stats.actions.filter((action) => action.available && action.economy !== "reaction").map((action) => ({ name: action.name, detail: `${action.economy === "bonus" ? "ação bônus; " : ""}${describe(action)}` })),
            { name: "Disparada", detail: "dobra o deslocamento" },
            { name: "Esquivar", detail: "ataques contra ele têm desvantagem até a próxima vez" },
            { name: "Desengajar", detail: "move-se sem provocar ataques de oportunidade" },
            { name: "Fugir", detail: "abandona o combate" },
        ]
        const targets = [
            ...combat.combatants
                .filter((item) => item.tactical && !item.tactical.defeated && item.tactical.actorKey !== block.actorKey)
                .map((item) => ({ name: item.name, side: item.side === actor.combatant.side ? "do seu lado" : "do outro lado", health: healthBand(item.tactical!.stats.hp, item.tactical!.stats.hpMax, item.tactical!.defeated) })),
            ...combat.tactical.characters
                .filter((item) => !item.dead && !item.left)
                .map((item) => ({ name: item.name, side: actor.combatant.side === "aliado" ? "personagem, do seu lado" : "personagem, do outro lado", health: item.hpZero ? "caído (0 PV)" : "de pé" })),
        ]
        const situation = [
            `Combate: ${combat.title}${combat.location ? ` (${combat.location})` : ""}. Você está ${actor.combatant.side === "aliado" ? "do lado dos personagens" : "contra os personagens"}; os seus PV: ${healthBand(stats.hp, stats.hpMax, false)}.`,
            campaign.state?.situation ? `Situação: ${campaign.state.situation}` : null,
        ]
            .filter(Boolean)
            .join("\n")
        const { decideOpexNpcCombat } = await import("./opex-player")
        const decision = await decideOpexNpcCombat(campaign, npc, { round: combat.tactical.round, situation, options, targets })
        block.opexDecision = { npcName: npc.name, action: decision.acao, targets: decision.alvos, speech: decision.fala }
        setJobOpexNpcConsult(String(campaignId), jobId, String(npc._id), { npc: npc.name, fala: decision.fala.trim(), acao: `${decision.acao}${decision.alvos.length ? ` em ${decision.alvos.join(", ")}` : ""}`, nota: `Narre a partir desta decisão de ${npc.name}.` })
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        log.warn({ campaignId: String(campaignId), npcId: String(npc._id), err: reason }, "[maddox] o agente do NPC Opex não escolheu a ação do combate")
        addDraftOpexNpcFailure(String(campaignId), jobId, { npcId: String(npc._id), npcName: npc.name, error: reason.slice(0, 500) })
        // Já tentou nesta geração: `consultar_npc_opex` para o mesmo NPC devolve a falha, sem tentar de novo.
        setJobOpexNpcConsult(String(campaignId), jobId, String(npc._id), { npc: npc.name, falhou: true, nota: maddoxOpexNpcFallbackNote(npc.name) })
    }
}

/** Resumo das fichas D&D dos personagens (só nos graus com testes). Falha = narra sem os resumos (aviso no log). */
export async function loadSheetSummaries(campaign: IMaddoxCampaign, characters: readonly IMaddoxCharacter[]): Promise<Map<string, string>> {
    const summaries = new Map<string, string>()
    const sheetIds = characters.map((character) => character.sheetId).filter((id): id is Types.ObjectId => Boolean(id))
    if (!usesChecks(campaign.rigor) || sheetIds.length === 0) return summaries
    try {
        const { CharacterSheet } = await import("@/features/character-sheets/models/character-sheet")
        const { CharacterItem } = await import("@/features/character-sheets/models/character-item")
        const { computeSheetArmorClass } = await import("@/features/character-sheets/utils/armor-class")
        type StoredSheet = MaddoxCheckSheet & Parameters<typeof computeSheetArmorClass>[0] & { _id: Types.ObjectId }
        type StoredItem = Parameters<typeof computeSheetArmorClass>[1][number] & { sheetId: Types.ObjectId }
        const [sheets, items] = await Promise.all([
            CharacterSheet.find({ _id: { $in: sheetIds } }).lean<StoredSheet[]>(),
            CharacterItem.find({ sheetId: { $in: sheetIds }, equipped: true }).lean<StoredItem[]>(),
        ])
        // A CA não é gravada na ficha: é calculada dos itens equipados, como na listagem de fichas.
        for (const sheet of sheets) {
            const own = items.filter((item) => String(item.sheetId) === String(sheet._id))
            summaries.set(String(sheet._id), sheetSummary({ ...sheet, computedArmorClass: computeSheetArmorClass(sheet, own) }))
        }
    } catch (error) {
        log.warn({ err: error instanceof Error ? error.message : String(error), campaignId: String(campaign._id) }, "[maddox] fichas indisponíveis; narrando sem os resumos")
    }
    return summaries
}

/** Card de combate → linha da transcrição ("combate começou: …" / "combate terminou: Vitória — …"). */
export function combatTranscriptLine(message: Pick<IMaddoxCampaignMessage, "combat">, combat: IMaddoxCombat | undefined): string {
    if (!message.combat || !combat) return ""
    if (message.combat.event === "order") return `ordem de iniciativa: ${(combat.tactical?.order ?? []).map((slot) => `${slot.name} (${slot.total ?? "?"})`).join(", ")}`
    if (message.combat.event === "start") {
        const foes = combat.combatants.map((item) => `${item.name}${item.quantity > 1 ? ` (${item.quantity})` : ""}${item.side === "aliado" ? " [aliado]" : ""}`).join(", ")
        return `combate começou: ${combat.title}${combat.location ? ` (${combat.location})` : ""}${foes ? `; participantes: ${foes}` : ""}`
    }
    return `combate terminou: ${MADDOX_COMBAT_OUTCOME_LABELS[combat.outcome ?? "interrompido"]} — ${combat.summary}`
}

/** Mensagem de teste → resultado para a continuação e a transcrição. */
export function checkResultOf(message: IMaddoxCampaignMessage): NarratorCheckResult | null {
    const check = message.check
    if (message.kind !== "check" || !check) return null
    const roll = check.roll
    return {
        characterName: message.characterName ?? "Personagem",
        title: checkTitle({ kind: check.kind, ability: check.ability, skill: check.skill }),
        reason: check.reason,
        dc: check.dc,
        status: check.status,
        mode: check.mode,
        total: roll ? roll.total : null,
        d20: roll ? (roll.selectedD20?.kept ?? roll.terms[0]?.results[0] ?? null) : null,
        discarded: roll?.selectedD20?.discarded ?? null,
        modifier: roll ? roll.modifier : null,
        rolledByOwner: Boolean(check.rolledBy && check.rolledBy !== message.userId),
        cancelReason: check.cancelReason ?? null,
        effects: readCheckEffectEntries(check.effects),
    }
}

/** Memórias do agente (canal `dndicas/maddox` no Engramind); sem elas, o Maddox narra assim mesmo. */
async function agentMemories(): Promise<string> {
    try {
        const { memoryBlock } = await import("@/features/ai/server/memory-block")
        return await memoryBlock("maddox")
    } catch (error) {
        log.warn({ err: error instanceof Error ? error.message : String(error) }, "[maddox] memórias do agente indisponíveis; narrando sem elas")
        return ""
    }
}

// ── Geração ────────────────────────────────────────────────────────────────────

interface GenerateArgs {
    campaignId: string
    jobId: string
    turnNumber: number
    task: NarratorTask
    /** Mensagens que já estão na tarefa e não entram na transcrição. */
    excludeIds: Set<string>
    title: string
    signal?: AbortSignal
    /** DND-28: `harness` = a geração vai ao terminal do dono (cai no servidor se a campanha voltar a ele). */
    engine?: "server" | "harness"
    /**
     * Quem enviou o pedido que esta geração responde (pergunta, conversa, lembrete, trocas do descanso). Ausente =
     * geração coletiva (narração): o usuário final é o dono da campanha (DND-80, `maddoxEndUser`).
     */
    actorUserId?: string | null
}

/**
 * Stream de texto com a marcação do catálogo segurada (nunca crua ao vivo). A cada trecho com quebra de linha, os parágrafos
 * já fechados (nunca o que ainda está em escrita) passam
 * pela mesma defesa da gravação (DND-52): se a reescrita depois das ferramentas repetir a primeira versão, o texto ao vivo
 * é trocado pela versão sem repetição (`sink.replace`), igual ao que vai ser gravado.
 */
function liveText(sink: MaddoxMasterSink) {
    const markup = createMarkupFilter()
    let text = ""
    let shown = ""
    // Só os parágrafos fechados entram na comparação; no fim (`final`), todos estão fechados.
    const settle = (final: boolean) => {
        if (!sink.replace) return
        const { closed, open } = final ? { closed: shown, open: "" } : splitOpenParagraph(shown)
        const clean = dropRewrittenParagraphs(closed)
        if (!clean.dropped) return
        shown = clean.text + open
        sink.replace(shown)
    }
    const show = (visible: string) => {
        if (!visible) return
        shown += visible
        sink.delta(visible)
    }
    return {
        push(chunk: string) {
            text += chunk
            show(markup.push(chunk))
            if (chunk.includes("\n")) settle(false)
        },
        finish() {
            show(markup.flush())
            settle(true)
            return text
        },
    }
}

async function generate(args: GenerateArgs, sink: MaddoxMasterSink): Promise<string> {
    const campaignId = new Types.ObjectId(args.campaignId)
    const [context, memories] = await Promise.all([loadContext(campaignId), agentMemories()])
    // O modelo depende do rigor da campanha (DND-32): bloco do nível ou a seleção padrão.
    const { settings, model } = await loadNarrator(context.campaign.rigor)
    const { maddoxEndUser } = await import("./ai-end-user")
    const endUser = maddoxEndUser(context.campaign, args.actorUserId)
    const transcript = narratorTranscript(
        context.messages
            .filter((message) => !args.excludeIds.has(String(message._id)) && !message.error && message.kind !== "reminder" && message.kind !== "master-fix" && message.kind !== "rewind")
            .map((message) => {
                const check = checkResultOf(message)
                if (message.kind === "combat") return { turnNumber: message.turnNumber, kind: message.kind, characterName: null, content: combatTranscriptLine(message, context.combats.get(String(message.combat?.combatId))) }
                if (message.combatAction) return { turnNumber: message.turnNumber, kind: message.kind, characterName: null, content: message.combatAction.status === "cancelled" ? "" : message.combatAction.summary }
                if (message.combatRoll) return { turnNumber: message.turnNumber, kind: message.kind, characterName: null, content: `${message.characterName ?? "Personagem"} — ${message.combatRoll.reason}: ${message.combatRoll.outcome ?? message.combatRoll.status}` }
                if (message.levelUp) return { turnNumber: message.turnNumber, kind: message.kind, characterName: null, content: `Subida de nível para o nível ${message.levelUp.toLevel}: ${message.levelUp.reason}` }
                if (message.experience?.pending?.length) return { turnNumber: message.turnNumber, kind: message.kind, characterName: null, content: `Experiência pendente (${message.experience.reason}): ${message.experience.pending.map((item) => item.name).join(", ")} sem ND do catálogo — o mestre estima e concede` }
                if (message.experience) return { turnNumber: message.turnNumber, kind: message.kind, characterName: null, content: `Experiência${message.experience.estimated ? " estimada pelo mestre" : ""} (${message.experience.reason}): ${message.experience.entries.map((entry) => `${entry.characterName} +${entry.amount} XP (total ${entry.total})`).join(", ")}` }
                if (message.chapter) return { turnNumber: message.turnNumber, kind: message.kind, characterName: null, content: `Capítulo encerrado: ${message.chapter.title}` }
                if (message.kind === "rest" && message.rest) return { turnNumber: message.turnNumber, kind: message.kind, characterName: null, content: restTranscriptLine(message.rest) }
                if (message.combatReaction) return { turnNumber: message.turnNumber, kind: message.kind, characterName: null, content: `${message.characterName ?? "Personagem"} — reação (${message.combatReaction.description}): ${message.combatReaction.outcome ?? message.combatReaction.status}` }
                return { turnNumber: message.turnNumber, kind: message.kind, characterName: message.characterName, content: check ? checkResultLine(check) : message.content }
            }),
        MADDOX_NARRATOR_HISTORY_CHARS,
    )
    const { mentionsToMarkup } = await import("./catalog-mentions")
    // DND-58: as trocas depois do descanso são como uma resposta (sem testes, combate, imagens nem sugestões).
    const task = args.task
    const narrating = task.kind === "narration" || task.kind === "continuation"
    // Injetar Lembrança (DND-25): as pendentes valem para esta narração (as enviadas durante ela, para a próxima).
    let remindersText = ""
    if (narrating) {
        const { claimReminders, remindersTaskSection } = await import("./reminders")
        remindersText = remindersTaskSection(await claimReminders(campaignId, args.jobId), usesTacticalCombat(context.campaign.rigor))
    }
    // Sugestões de ação (DND-30): só nas narrações fora do combate tático (lá a vez é pelos botões).
    const actionOptions = narrating && !task.tactical
    // Dificuldade dos combates (DND-42): só nos graus táticos e nas narrações (não nas respostas); com o combate tático em
    // andamento, a tarefa leva a versão curta, para os reforços.
    const combatDifficulty = narrating && usesTacticalCombat(context.campaign.rigor) ? (context.campaign.combatDifficulty ?? MADDOX_COMBAT_DIFFICULTY_DEFAULT) : null
    // NPCs Opex (DND-27): a consulta ao agente só existe nas narrações (nas respostas, o Maddox decide sozinho).
    const opexNpcs = narrating && context.opexNpcNames.length > 0
    // No bloco de um adversário do combate tático, o servidor já consultou o agente (a decisão ou a falha vêm na tarefa): a
    // seção que manda consultar fica de fora.
    // Progressão de nível (DND-56): ferramentas pelo modo e pela geração; o marco pendente e as subidas por XP a narrar vão
    // na tarefa desta narração (saem depois de a fala ser gravada, em `commitProgression`).
    const levels = await import("./level-ups")
    const progressionMode = levels.progressionModeOf(context.campaign)
    const { progressionToolNames } = await import("./master-tools")
    const progression = progressionToolNames({ mode: progressionMode, answer: args.task.kind === "answer" })
    let progressionText: string | null = null
    // DND-70: XP pendente de combate (adversário fora do catálogo) vai na tarefa da narração e da resposta.
    const { taskTakesPendingCombatXp } = await import("./narrator-prompt")
    const pendingCombatXp = taskTakesPendingCombatXp(progressionMode, task) ? await (await import("./combat-experience")).pendingCombatExperience(campaignId) : []
    if (args.task.kind === "answer" && pendingCombatXp.length) {
        const { progressionTaskLines } = await import("./narrator-prompt")
        progressionText = progressionTaskLines({ milestone: null, levelUps: [], pendingCombatXp, answer: true })
    }
    if (args.task.kind !== "answer" && progressionMode) {
        const { jobDraftProgression } = await import("./game-live")
        const draft = jobDraftProgression(String(campaignId), args.jobId)
        // Durante o combate tático a declaração é recusada: o marco pendente espera a primeira narração depois dele.
        const pending = progressionMode === "marco" && context.campaign.progression?.pendingMilestone && !(await levels.tacticalCombatActive(campaignId)) ? context.campaign.progression.pendingMilestone : null
        const narrate = progressionMode === "experiencia" ? levels.unnarratedLevelUps(context.campaign) : []
        if (draft) {
            if (pending) draft.claimedMilestoneAt = pending.at
            draft.claimedLevelUps = narrate.map((step) => String(step._id))
        }
        const { progressionTaskLines } = await import("./narrator-prompt")
        progressionText = progressionTaskLines({ milestone: pending ? { trigger: pending.trigger, reason: pending.reason } : null, levelUps: narrate, pendingCombatXp: narrating ? pendingCombatXp : [] })
    }
    const npcBlock = narrating && task.tactical?.block?.kind === "npc"
    const userText = [
        transcript ? `# Últimos acontecimentos\n\n${mentionsToMarkup(transcript)}` : null,
        narratorTaskText(args.task, { density: context.campaign.density ?? MADDOX_DEFAULT_DENSITY, combatDifficulty, actionOptions, opexNpcs: opexNpcs && !npcBlock && args.engine !== "harness" ? context.opexNpcNames : [] }),
        remindersText || null,
        progressionText,
    ]
        .filter(Boolean)
        .join("\n\n")
    const promptContext: NarratorPromptContext = { instructions: settings.instructions, agentMemories: memories, ...context.prompt }
    if (progressionMode) promptContext.progression = { mode: progressionMode, level: levels.groupLevel(await levels.partyOf(campaignId), context.campaign) }
    // Testes só nas narrações do turno do mestre dos graus com ficha (respostas a perguntas nunca pedem teste).
    const checks = usesChecks(context.campaign.rigor) && narrating
    // Combate narrativo (Maddox 6): ferramentas só nas narrações dos graus com combate registrado.
    const tactical = usesTacticalCombat(context.campaign.rigor) && narrating
    const combat = (usesCombat(context.campaign.rigor) || tactical) && narrating
    // Imagens nas cenas (Maddox 10): só nas narrações; respostas a perguntas não pedem imagem.
    if (narrating) {
        const { narratorSceneImageContext } = await import("./scene-images")
        promptContext.sceneImages = await narratorSceneImageContext(context.campaign, args.turnNumber)
    }
    const sceneImages = Boolean(promptContext.sceneImages?.situations.length)
    // DND-51: leitura e correção da ficha só na resposta a uma pergunta dos graus com ficha.
    const sheetFix = (task.kind === "answer" && Boolean(task.sheetFix)) || task.kind === "rest-exchange"
    // DND-59: correção do combate tático (condição, card, adversário, economia) na resposta a uma pergunta ou a um lembrete.
    const combatFix = task.kind === "answer" && Boolean(task.combatFix)
    // DND-74: alterar/cancelar um teste pendente, na resposta do "Conversar com o Mestre" (e das perguntas do Opex).
    const checkFix = task.kind === "answer" && Boolean(task.checkFix)
    // DND-58: o descanso só é iniciado nas narrações dos graus com ficha.
    const rest = narrating && MADDOX_SHEET_RIGORS.includes(context.campaign.rigor)
    const flags = { checks, combat, tactical, sceneImages, actionOptions, opexNpcs, sheetFix, combatFix, checkFix, progression, rest }

    // DND-28: com o mestre no terminal, a mesma tarefa (instruções e texto) vai ao harness do dono; sem resultado (a
    // campanha voltou ao servidor), o Maddox do servidor gera aqui mesmo, com o teto de duração de sempre.
    let finished: string | null = null
    if (args.engine === "harness") {
        const released = {
            ...promptContext, agentMemories: "",
            state: (await import("./journal")).stateDto(context.campaign.state),
            npcs: promptContext.npcs.filter(n => n.visibility === "players").map(n => ({ ...n, masterNotes: "" })),
            memories: promptContext.memories.filter(m => m.visibility === "players"),
        }
        finished = await harnessGeneration(args, released, userText, flags, sink)
        if (finished === null) {
            // Volta ao servidor: o teto de duração de sempre, com rejeição independente do provedor (um stream que ignore o
            // abort não segura a fila da campanha).
            const { withGenerationTimeout } = await import("./game")
            finished = await withGenerationTimeout(
                (timeoutSignal) => serverGeneration({ args, model, settings, context, promptContext, userText, flags, endUser, signal: AbortSignal.any([...(args.signal ? [args.signal] : []), timeoutSignal]) }, sink),
                args.signal ?? null,
                MADDOX_MASTER_GENERATION_TIMEOUT_MS,
            )
        }
    }
    if (finished === null) finished = await serverGeneration({ args, model, settings, context, promptContext, userText, flags, endUser, signal: args.signal }, sink)
    if (!finished) {
        // DND-74: na conversa com o mestre, o pedido resolvido por correção dispensa o texto (quem chama confere a correção).
        if (args.task.kind === "answer" && args.task.talk) return ""
        throw new Error("O Maddox não respondeu.")
    }
    // Defesa da gravação (DND-52): a primeira versão de um trecho reescrito depois das ferramentas não chega ao diário.
    const { text: raw, dropped } = dropRewrittenParagraphs(finished)
    if (dropped) log.warn({ campaignId: args.campaignId, turnNumber: args.turnNumber, kind: args.task.kind, dropped }, "[maddox] narração reescrita depois das ferramentas: primeira versão descartada")
    const [{ linkCatalogMentions }, { campaignReservedNames }] = await Promise.all([import("./catalog-mentions"), import("./interviews")])
    const reserved = [...(await campaignReservedNames(context.campaign)), ...context.npcNames]
    return linkCatalogMentions(raw, { reserved })
}

type GenerationFlags = { checks: boolean; combat: boolean; tactical: boolean; sceneImages: boolean; actionOptions: boolean; opexNpcs: boolean; sheetFix: boolean; combatFix: boolean; checkFix: boolean; progression: string[]; rest: boolean }

const HARNESS_TASK_KIND: Record<NarratorTask["kind"], import("../constants").MaddoxHarnessTaskKind> = { narration: "narration", continuation: "continuation", answer: "answer", "rest-exchange": "rest-exchange" }

/**
 * DND-28: a geração vira tarefa do terminal (mesmas instruções, com o bloco de ferramentas do MCP das campanhas). Devolve o
 * texto enviado pelo harness, ou `null` quando a campanha voltou ao Maddox do servidor (os rascunhos do job voltam ao que
 * eram antes da tarefa: o servidor gera do zero).
 */
async function harnessGeneration(args: GenerateArgs, promptContext: NarratorPromptContext, userText: string, flags: GenerationFlags, sink: MaddoxMasterSink): Promise<string | null> {
    const [{ runHarnessTask, HarnessRevertedError, HARNESS_SUBMIT_TOOL }, { snapshotJobDrafts, restoreJobDrafts }, { jobCatalogRunId }, { MADDOX_CAMPAIGN_MCP_SERVER_NAME, MADDOX_HARNESS_TEXT_MAX }] = await Promise.all([
        import("./harness-tasks"),
        import("./game-live"),
        import("./question-runs"),
        import("../constants"),
    ])
    const narrating = args.task.kind === "narration" || args.task.kind === "continuation"
    const submitTool = narrating ? HARNESS_SUBMIT_TOOL.narration : HARNESS_SUBMIT_TOOL.answer
    const instructions = buildNarratorInstructions(promptContext, { kind: "harness", server: MADDOX_CAMPAIGN_MCP_SERVER_NAME, campaignId: args.campaignId, submitTool, ...flags })
    const talk = args.task.kind === "answer" && Boolean(args.task.talk)
    const snapshot = snapshotJobDrafts(args.campaignId, args.jobId)
    // Identidade estável da narração na mesa: turno, rodada e início do turno (uma volta de turno ou reinício abre outro
    // início). A retomada de uma narração aceita e não gravada a encontra por ela.
    let slot: string | null = null
    if (narrating) {
        const turn = (await MaddoxCampaignModel.findById(args.campaignId).select("turn.startedAt").lean<{ turn?: { startedAt?: Date | null } }>())?.turn
        const round = args.task.kind === "continuation" ? args.task.round : 0
        slot = `${args.turnNumber}:${round}:${turn?.startedAt ? new Date(turn.startedAt).getTime() : 0}`
    }
    sink.tool(true)
    try {
        const text = await runHarnessTask(args.campaignId, {
            kind: HARNESS_TASK_KIND[args.task.kind],
            title: args.title,
            instructions,
            prompt: userText,
            output: "markdown",
            flags,
            catalogRunId: jobCatalogRunId(args.jobId),
            jobId: args.jobId,
            turnNumber: args.turnNumber,
            slot,
            signal: args.signal ?? null,
            validate: (value) => {
                if (!value.trim() && !talk) return "o texto não pode ficar vazio."
                if (value.length > MADDOX_HARNESS_TEXT_MAX) return `o texto passou de ${MADDOX_HARNESS_TEXT_MAX.toLocaleString("pt-BR")} caracteres.`
                return null
            },
        })
        // O texto chega inteiro (sem deltas): a marcação do catálogo nunca aparece crua ao vivo.
        const markup = createMarkupFilter()
        const visible = markup.push(text) + markup.flush()
        sink.tool(false)
        if (visible) sink.delta(visible)
        return text.trim()
    } catch (error) {
        sink.tool(false)
        if (!(error instanceof HarnessRevertedError)) throw error
        if (snapshot) restoreJobDrafts(args.campaignId, args.jobId, snapshot)
        log.warn({ campaignId: args.campaignId, turnNumber: args.turnNumber, kind: args.task.kind }, "[maddox] o mestre do terminal não respondeu: o Maddox do servidor gera")
        return null
    }
}

interface ServerGeneration {
    args: GenerateArgs
    model: NarratorModel
    settings: MaddoxSettings
    context: LoadedContext
    promptContext: NarratorPromptContext
    userText: string
    flags: GenerationFlags
    endUser: string | null
    signal?: AbortSignal
}

/** Geração pelo Maddox do servidor (OpenCode pelo MCP do turno ou AI SDK com as ferramentas). Devolve o texto final. */
async function serverGeneration(input: ServerGeneration, sink: MaddoxMasterSink): Promise<string> {
    const { args, model, settings, context, promptContext, userText, endUser, signal } = input
    const { checks, combat, tactical, sceneImages, actionOptions, opexNpcs, sheetFix, combatFix, checkFix, progression, rest } = input.flags
    const campaignId = new Types.ObjectId(args.campaignId)
    const version = context.campaign.plan?.current
    let bindSession: ((id: string) => Promise<void>) | undefined
    let privateIds: string[] = []
    let review: ((output: string, tool?: { narration?: string }) => Promise<void>) | undefined
    if (version) {
        const { narrative, planInstructions, publicationReview, discoveryEvidence, reviewSources } = await import("./plan/context")
        const privateMemories: unknown[] = promptContext.memories.filter(m => m.visibility !== "players")
        const sources = reviewSources(args.campaignId, version, privateMemories)
        bindSession = sources.bind
        const { classify, window } = await publicationClassifier(args.campaignId, model, endUser, signal)
        const decision = await narrative(context.campaign)
        const { protectedIds, ...part } = decision
        const evidence = discoveryEvidence(args.task, context.campaign.rigor)
        const known = {
            setting: promptContext.setting, opening: promptContext.openingSituation,
            npcs: promptContext.npcs.filter(n => n.visibility === "players").map(n => ({ ...n, masterNotes: "" })),
            memories: promptContext.memories.filter(m => m.visibility === "players"),
        }
        const notes = await MaddoxNpcModel.find({ campaignId: args.campaignId }).select("name visibility publicDescription masterNotes").lean()
        review = await publicationReview(args.campaignId, version, decision, known, classify, evidence, privateMemories, window, notes)
        privateIds = protectedIds
        const job = (await import("./game-live")).maddoxJobMeta(args.campaignId, args.jobId)
        if (job) {
            job.reviewPublication = review
            if (evidence.some(e => "semRolagem" in e)) job.publicDrafts = { requests: [], known, memories: privateMemories, notes }
            job.recordPrivateMemories = sources.record
        }
        if (args.task.kind === "narration" || args.task.kind === "continuation") {
            if (job) job.plan = { version, chapter: part.chapter?.id, marks: part.marks.map(mark => mark.id), reached: [], protectedIds }
            promptContext.instructions += `\n${planInstructions}\n${JSON.stringify({ ...part, marks: part.marks.slice(0,10) })}`
        }
    }
    // Com contexto privado o texto só sai depois da conferência, inclusive para o stream.
    let visible = ""
    const stream = liveText(version ? { delta: text => { visible += text }, replace: text => { visible = text }, tool: running => sink.tool(running) } : sink)
    let failure: string | null = null
    if (model.provider === "opencode") {
        const [{ ensureMaddoxMcp }, { ensureMaddoxSession }, { createMaddoxTurnToken }, { streamAi }] = await Promise.all([import("./opencode-mcp"), import("./opencode-sessions"), import("./master-turn-token"), import("@/lib/ai/stream")])
        await ensureMaddoxMcp(settings)
        const sessionId = await ensureMaddoxSession({ campaignId: args.campaignId, purpose: "narrator", agent: model.agent, model: model.model, variant: model.variant, title: `Maddox · narrador · ${context.campaign.name}` })
        await bindSession?.(sessionId)
        const turnToken = createMaddoxTurnToken({ campaignId: args.campaignId, jobId: args.jobId, turnNumber: args.turnNumber })
        const instructions = buildNarratorInstructions(promptContext, { kind: "mcp", server: MADDOX_MCP_SERVER_NAME, turnToken, checks, combat, tactical, sceneImages, actionOptions, opexNpcs, sheetFix, combatFix, checkFix, progression, rest })
        for await (const event of streamAi({
            provider: "opencode",
            model: model.model,
            agent: model.agent,
            variant: model.variant,
            instructions,
            prompt: userText,
            opencodeSessionId: sessionId,
            title: args.title,
            consumption: { origin: MADDOX_NARRATION_CONSUMPTION_ORIGIN, subject: args.campaignId },
            endUser,
            signal,
        })) {
            if (event.type === "delta") stream.push(event.text)
            else if (event.type === "tool") sink.tool(event.state === "running")
            else if (event.type === "error") failure = event.message
        }
    } else {
        failure = await generateWithTools(
            { model, instructions: buildNarratorInstructions(promptContext, { kind: "ai-sdk" }), userText, campaignId, turnNumber: args.turnNumber, jobId: args.jobId, checks, combat, tactical, sceneImages, actionOptions, opexNpcs, sheetFix, combatFix, checkFix, progression, rest, signal, endUser },
            stream,
            sink,
        )
    }
    // Abortada pelo teto de duração: o texto parcial nunca vira narração gravada.
    if (signal?.aborted) throw new Error(MADDOX_MASTER_TIMEOUT_MESSAGE)
    sink.tool(false)
    const finished = stream.finish().trim()
    if (failure) throw new Error(version ? "Falha ao gerar a narração da aventura." : failure)
    if (version) {
        const { checkPublicText } = await import("./plan/context")
        checkPublicText(finished, version, privateIds)
        checkPublicText(visible, version, privateIds)
        if (review) await review(visible === finished ? finished : JSON.stringify({ finished, visible }))
        if (signal?.aborted) throw new Error(MADDOX_MASTER_TIMEOUT_MESSAGE)
        if (visible) sink.delta(visible)
    }
    return finished
}

interface ToolGeneration {
    model: NarratorModel
    instructions: string
    userText: string
    campaignId: Types.ObjectId
    turnNumber: number
    jobId: string
    checks: boolean
    combat: boolean
    tactical: boolean
    sceneImages: boolean
    actionOptions: boolean
    opexNpcs: boolean
    sheetFix: boolean
    combatFix: boolean
    checkFix: boolean
    progression: string[]
    rest: boolean
    signal?: AbortSignal
    endUser: string | null
}

/** Laço de ferramentas na AI SDK. Devolve a mensagem de falha (`null` = ok). */
async function generateWithTools(input: ToolGeneration, stream: ReturnType<typeof liveText>, sink: MaddoxMasterSink): Promise<string | null> {
    const [{ streamText, stepCountIs }, { prepareModel, samplingOptions, describeAiError }, { buildMaddoxAiTools }, { recordAiConsumption }] = await Promise.all([
        import("ai"),
        import("@/lib/ai/stream"),
        import("./master-tools"),
        import("@/lib/ai/consumption"),
    ])
    const { model } = input
    const prepared = await prepareModel({ provider: model.provider, model: model.model, variant: model.variant, sessionKey: `maddox:${input.campaignId}:narrator`, endUser: input.endUser, consumption: { origin: MADDOX_NARRATION_CONSUMPTION_ORIGIN, subject: String(input.campaignId) } })
    let failure: string | null = null
    let stepHasText = false
    const meter = createStepCostMeter(prepared)
    try {
        const result = streamText({
            model: prepared.model,
            instructions: input.instructions,
            messages: [{ role: "user", content: input.userText }],
            tools: await buildMaddoxAiTools({ campaignId: input.campaignId, turnNumber: input.turnNumber, jobId: input.jobId }, { checks: input.checks, combat: input.combat, tactical: input.tactical, sceneImages: input.sceneImages, actionOptions: input.actionOptions, opexNpcs: input.opexNpcs, sheetFix: input.sheetFix, combatFix: input.combatFix, checkFix: input.checkFix, progression: input.progression, rest: input.rest }),
            stopWhen: stepCountIs(MADDOX_NARRATOR_MAX_STEPS),
            abortSignal: input.signal,
            providerOptions: prepared.providerOptions,
            ...(prepared.reasoning ? { reasoning: prepared.reasoning } : {}),
            ...samplingOptions({ provider: model.provider, variant: model.variant, temperature: model.temperature, maxOutputTokens: model.maxOutputTokens }),
        })
        let written = ""
        for await (const part of result.fullStream) {
            switch (part.type) {
                case "start-step":
                    stepHasText = false
                    break
                case "text-delta":
                    if (!part.text) break
                    // Texto de um passo novo depois de ferramentas: separa do anterior por parágrafo.
                    if (!stepHasText && written && !written.endsWith("\n")) {
                        stream.push("\n\n")
                        written += "\n\n"
                    }
                    stepHasText = true
                    written += part.text
                    stream.push(part.text)
                    break
                case "tool-call":
                    sink.tool(true)
                    break
                case "tool-result":
                case "tool-error":
                    sink.tool(false)
                    break
                case "finish-step": {
                    meter.add(part.providerMetadata)
                    break
                }
                case "error":
                    failure = describeAiError(part.error, model)
                    break
                case "abort":
                    failure = MADDOX_MASTER_TIMEOUT_MESSAGE
                    break
                case "finish":
                    if (part.finishReason === "error" && !failure) failure = "O modelo terminou com erro"
                    if (!failure) {
                        const usage = part.totalUsage
                        const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null)
                        await recordAiConsumption({
                            dedupKey: `maddox-narration:${randomUUID()}`,
                            provider: model.provider,
                            origin: MADDOX_NARRATION_CONSUMPTION_ORIGIN,
                            subject: String(input.campaignId),
                            model: model.model,
                            inputTokens: num(usage.inputTokens),
                            outputTokens: num(usage.outputTokens),
                            totalTokens: num(usage.totalTokens),
                            ...meter.consumption(),
                        })
                    }
                    break
            }
        }
    } catch (error) {
        failure = describeAiError(error)
    } finally {
        await prepared.dispose().catch(() => undefined)
    }
    if (failure) log.warn({ campaignId: String(input.campaignId), provider: model.provider, err: failure }, "[maddox] falha na geração do narrador")
    return failure
}

const declarationsOf = (actions: readonly IMaddoxCampaignMessage[]): NarratorDeclaration[] =>
    actions.map((action) => ({ characterName: action.characterName ?? "Personagem", kind: action.kind === "pass" ? "pass" : "declaration", content: action.content, skipped: Boolean(action.skippedBy) }))

/**
 * O mestre com as mesmas preparações (tarefa tática, consulta ao NPC Opex, conversa da pergunta, progressão) para os dois
 * motores: `server` gera pelo Maddox do servidor; `harness` (DND-28) entrega a geração ao terminal do dono e cai no
 * servidor se a campanha voltar a ele.
 */
function narratorMaster(engine: "server" | "harness"): MaddoxMaster {
    return {
    engine,
    async narrate(context: MaddoxNarrationContext, sink) {
        const campaignId = new Types.ObjectId(context.campaignId)
        const round = context.round ?? 0
        const previous = await MaddoxCampaignMessageModel.find({ campaignId, turnNumber: context.turnNumber - 1, turnAction: true }).select("_id").lean<{ _id: Types.ObjectId }[]>()
        // Continuação (Maddox 5): os testes da rodada anterior vão na tarefa, não na transcrição.
        const checks = round > 0 ? await MaddoxCampaignMessageModel.find({ campaignId, turnNumber: context.turnNumber, kind: "check", "check.round": round - 1 }).sort({ _id: 1 }).lean<IMaddoxCampaignMessage[]>() : []
        const results = checks.map(checkResultOf).filter((result): result is NarratorCheckResult => Boolean(result))
        // Combate tático (Maddox 7): quem age agora e o resultado das rolagens/reações da espera anterior.
        const campaignDoc = await MaddoxCampaignModel.findById(campaignId).select("rigor").lean<Pick<IMaddoxCampaign, "rigor">>()
        const tacticalRigor = Boolean(campaignDoc && usesTacticalCombat(campaignDoc.rigor))
        const tactical = tacticalRigor ? await tacticalTask(campaignId, round) : null
        // NPC Opex na vez (DND-27): o agente escolhe a ação antes da narração do bloco dele.
        if (tactical) await consultTacticalOpexNpc(campaignId, context.jobId, tactical)
        const waitDocs = tacticalRigor && round > 0 ? await MaddoxCampaignMessageModel.find({ campaignId, turnNumber: context.turnNumber, $or: [{ "combatRoll.waitRound": round - 1 }, { "combatReaction.waitRound": round - 1 }, { "combatAction.waitRound": round - 1 }] }).select("_id").lean<{ _id: Types.ObjectId }[]>() : []
        const combatResults = tacticalRigor && round > 0 ? await (await import("./combat-reactions")).waitRoundResults(campaignId, context.turnNumber, round - 1) : []
        const { MADDOX_COMBAT_WAIT_ROUNDS_MAX } = await import("../constants")
        const task: NarratorTask =
            round > 0
                ? { kind: "continuation", turnNumber: context.turnNumber, round, declarations: context.declarations, results, combatResults, tactical, ...(tactical ? { lastRound: tactical.block ? tactical.block.waits >= MADDOX_COMBAT_WAIT_ROUNDS_MAX - 1 : round >= MADDOX_COMBAT_WAIT_ROUNDS_MAX - 1 } : {}) }
                : { kind: "narration", turnNumber: context.turnNumber, declarations: context.declarations, combatHint: context.combatHint ?? null, tactical }
        return generate(
            {
                campaignId: context.campaignId,
                jobId: context.jobId,
                turnNumber: context.turnNumber,
                task,
                excludeIds: new Set([...previous.map((item) => String(item._id)), ...checks.map((item) => String(item._id)), ...waitDocs.map((item) => String(item._id))]),
                title: round > 0 ? `Maddox · narração · turno ${context.turnNumber} · testes ${round}` : `Maddox · narração · turno ${context.turnNumber}`,
                signal: context.signal,
                engine,
            },
            sink,
        )
    },
    async answer(context: MaddoxAnswerContext, sink) {
        const campaignId = new Types.ObjectId(context.campaignId)
        const questionId = new Types.ObjectId(context.questionId)
        const [actions, question, campaign, runs] = await Promise.all([
            MaddoxCampaignMessageModel.find({ campaignId, turnNumber: context.turnNumber, turnAction: true }).sort({ _id: 1 }).lean<IMaddoxCampaignMessage[]>(),
            MaddoxCampaignMessageModel.findById(questionId).select("userId characterId").lean<Pick<IMaddoxCampaignMessage, "userId" | "characterId">>(),
            MaddoxCampaignModel.findById(campaignId).select("ownerId rigor").lean<Pick<IMaddoxCampaign, "ownerId" | "rigor">>(),
            import("./question-runs"),
        ])
        // DND-51: a conversa da pergunta (réplicas seguem `replyToId`) e, nos graus com ficha, a correção da ficha.
        // DND-59: o lembrete (Injetar Lembrança) corrigido na hora não tem conversa: é uma mensagem só. DND-74: a conversa
        // com o mestre tem (segue `replyToId` como a pergunta).
        const thread = context.reminderId && !context.talk ? [] : (await runs.questionThread(campaignId, questionId)).slice(0, -1)
        const sheetFix = Boolean(campaign && MADDOX_SHEET_RIGORS.includes(campaign.rigor))
        // DND-74: alterar/cancelar o teste pendente nos graus com testes, só na conversa com o mestre (não nas perguntas do
        // Personagem Opex); a tarefa lista os testes do turno.
        const checkFix = Boolean(context.talk && campaign && MADDOX_CHECK_RIGORS.includes(campaign.rigor))
        const checks = checkFix ? await (await import("./check-fixes")).talkChecks(campaignId) : []
        // DND-59: com o combate tático em andamento, a resposta corrige o combate na hora (condição, card, adversário, economia).
        const combatFix = Boolean(campaign && MADDOX_TACTICAL_COMBAT_RIGORS.includes(campaign.rigor) && (await (await import("./tactical-combat")).findActiveTactical(campaignId)))
        const characterId = question?.characterId ?? null
        const playerTexts = [...thread.filter((entry) => entry.role === "player").map((entry) => entry.content), context.question, ...(await runs.interviewPlayerTexts(campaignId, characterId))]
        runs.openQuestionRun({
            campaignId: context.campaignId,
            jobId: context.jobId,
            turnNumber: context.turnNumber,
            questionId: context.questionId,
            askerUserId: question?.userId ?? null,
            askerCharacterId: characterId ? String(characterId) : null,
            askerIsOwner: Boolean(campaign && question?.userId && campaign.ownerId === question.userId),
            playerTexts,
        })
        try {
            const text = await generate(
                {
                    campaignId: context.campaignId,
                    jobId: context.jobId,
                    turnNumber: context.turnNumber,
                    task: { kind: "answer", turnNumber: context.turnNumber, characterName: context.characterName, question: context.question, declarations: declarationsOf(actions), thread: thread.map(({ role, characterName, content }) => ({ role, characterName, content })), sheetFix, combatFix, checkFix, checks, ...(context.reminderId ? { reminderRef: context.reminderId.slice(-6) } : {}), ...(context.talk ? { talk: true } : {}) },
                    excludeIds: new Set([context.questionId, ...thread.map((entry) => entry.id), ...actions.map((action) => String(action._id))]),
                    actorUserId: question?.userId ?? null,
                    title: context.talk ? `Maddox · conversa · turno ${context.turnNumber}` : context.reminderId ? `Maddox · lembrete · turno ${context.turnNumber}` : `Maddox · pergunta · turno ${context.turnNumber}`,
                    signal: context.signal,
                    engine,
                },
                sink,
            )
            // DND-59 (diagnóstico): a resposta afirma uma condição que nenhuma ferramenta gravou nesta resposta.
            if (combatFix) {
                const { unbackedConditionClaims } = await import("../combat-rules")
                const claimed = unbackedConditionClaims(text, runs.questionRun(context.jobId)?.conditionWrites ?? 0)
                if (claimed.length) log.warn({ campaignId: context.campaignId, jobId: context.jobId, questionId: context.questionId, conditions: claimed }, "[maddox] resposta afirma condição do combate que não foi gravada")
            }
            return text
        } finally {
            runs.closeQuestionRun(context.jobId)
        }
    },
    async restExchange(context: MaddoxRestExchangeContext, sink) {
        // DND-58: a execução da troca (ferramentas da ficha presas ao personagem e à lista das trocas) é aberta por quem
        // chama (`runRestExchange`); aqui só a geração.
        return generate(
            {
                campaignId: context.campaignId,
                jobId: context.jobId,
                turnNumber: context.turnNumber,
                task: { kind: "rest-exchange", turnNumber: context.turnNumber, characterName: context.characterName, restType: context.restType, request: context.request, thread: context.thread.map(({ role, characterName, content }) => ({ role, characterName, content })), sheetFix: true },
                excludeIds: new Set([context.requestId, ...context.thread.map((entry) => entry.id)]),
                title: `Maddox · trocas do descanso · turno ${context.turnNumber}`,
                actorUserId: context.requesterUserId,
                signal: context.signal,
                engine,
            },
            sink,
        )
    },
    }
}

export const aiMaddoxMaster: MaddoxMaster = narratorMaster("server")
/** DND-28: o mestre é a IA do terminal do dono (campanha `masterEngine: "harness"`). */
export const harnessMaddoxMaster: MaddoxMaster = narratorMaster("harness")
