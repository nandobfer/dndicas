import mongoose, { Schema, type Model, type Types } from "mongoose"
import type { CalcPart } from "@/features/character-sheets/utils/dnd-calculations"
import type { AttributeType, SkillName } from "@/features/character-sheets/types/character-sheet.types"
import type { DiceRollResponse } from "@/features/dice-roller/types"
import {
    MADDOX_CHECK_KINDS,
    MADDOX_CHECK_MODES,
    MADDOX_CHECK_STATUSES,
    MADDOX_GAME_MESSAGE_KINDS,
    MADDOX_TURN_PHASES,
    type MaddoxCheckKind,
    type MaddoxCheckMode,
    type MaddoxCheckStatus,
    type MaddoxGameMessageKind,
    type MaddoxReminderStatus,
    type MaddoxTurnPhase,
} from "../constants"
import type { CombatPrepChange, CombatPrepSource, IMaddoxCombatAction, IMaddoxCombatReaction, IMaddoxCombatRoll } from "../combat-types"
import type { MaddoxCheckEffectEntry } from "../check-effects"
import { applyDiscardFilter, type IMaddoxDiscardMark } from "./discard-filter"
import type { MaddoxRestType, RestLine, RestMissLine } from "../rest-rules"

/**
 * Teste pedido pelo Maddox (Maddox 5) para o personagem da mensagem (`memberId`/`characterId`). A CD é sempre gravada
 * (o Maddox a recebe na continuação); a tela só a mostra se a campanha a deixar visível.
 */
export interface IMaddoxCheck {
    round: number
    status: MaddoxCheckStatus
    kind: MaddoxCheckKind
    ability: AttributeType
    skill: SkillName | null
    dc: number
    mode: MaddoxCheckMode
    /** Motivo público, curto ("Esgueirar-se entre os guardas"). */
    reason: string
    sheetId: Types.ObjectId | null
    /** Resultado oficial do motor de dados (`rollGeneralDice`). */
    roll: DiceRollResponse | null
    /** Partes do modificador usado na rolagem (calculado da ficha no servidor). */
    modifierParts: CalcPart[]
    /** Quem rolou (o jogador ou o dono, no lugar dele). */
    rolledBy: string | null
    rolledAt: Date | null
    /** Motivo do cancelamento (o jogador saiu da campanha). */
    cancelReason: string | null
    /** DND-69: efeitos de teste (prévia no pedido; entrou com os dados ou não entrou com o motivo, na rolagem). */
    effects?: MaddoxCheckEffectEntry[]
}

/** Rolagem de um dado de vida no descanso curto (DND-58): valores absolutos gravados antes de escrever a ficha. */
export interface IMaddoxRestHitDieRoll {
    roll: DiceRollResponse
    /** Total rolado (dado + Constituição) e a cura aplicada (nunca abaixo de 0). */
    total: number
    healed: number
    hpBefore: number
    hpAfter: number
    usedAfter: number
    rolledBy: string
    at: Date
}

export const MADDOX_REST_PREP_STATUSES = ["pending", "running", "applying", "ready", "failed"] as const
export type MaddoxRestPrepStatus = (typeof MADDOX_REST_PREP_STATUSES)[number]
export type MaddoxRestHitDiceStatus = "none" | "open" | "done" | "declined" | "skipped"
export type MaddoxRestExchangeStatus = "open" | "processing" | "done" | "nothing" | "skipped"

/** Um personagem do descanso (DND-58): preparação da ficha, dados de vida (curto) e trocas. */
export interface IMaddoxRestCharacter {
    characterId: Types.ObjectId
    memberId: Types.ObjectId
    userId: string
    sheetId: Types.ObjectId
    name: string
    opex: boolean
    prep: {
        status: MaddoxRestPrepStatus
        attempts: number
        /** Motivo técnico da falha (só o dono vê). */
        error: string | null
        token: string | null
        /** Plano com os valores absolutos (gravado antes de escrever a ficha: reaplicar não soma). */
        plan: { set: Record<string, unknown>; recovered: RestLine[]; notRecovered: RestMissLine[] } | null
        recovered: RestLine[]
        notRecovered: RestMissLine[]
        /** "Seguir sem" do dono: as partes do catálogo ficaram sem recuperar. */
        skippedCatalog: boolean
        appliedAt: Date | null
    }
    hitDice: { status: MaddoxRestHitDiceStatus; die: string | null; rolls: IMaddoxRestHitDieRoll[] }
    exchange: { status: MaddoxRestExchangeStatus; requests: number; applied: string[] }
    /** Personagem Opex cujo agente falhou: o dono responde por ele. */
    answeredBy: "player" | "owner"
    opexError: string | null
    /** Concluiu sem a parte dele: offline, saiu da campanha ou morreu. */
    doneReason: "offline" | "left" | "dead" | null
}

/** Descanso conduzido pelo Maddox (`kind: "rest"`, DND-58). */
export interface IMaddoxRest {
    type: MaddoxRestType
    status: "interrupted" | "running" | "closed"
    description: string
    interruption: string | null
    jobId: string | null
    closedAt: Date | null
    characters: IMaddoxRestCharacter[]
}

export interface IMaddoxReminder {
    status: MaddoxReminderStatus
    jobId: string | null
    claimedAt: Date | null
    resolvedAt: Date | null
    memoryKind: string | null
    memoryTitle: string | null
    visibility: "players" | "master" | null
    /** DND-74: mensagem do "Conversar com o Mestre" (conversa fora da mesa). Ausente nas lembranças antigas. */
    talk?: boolean
}

/**
 * Linha compacta de resultado do "Conversar com o Mestre" (`kind: "master-fix"`, DND-74): o texto pronto vem em `content`
 * ("Teste de Furtividade de Fulano atualizado: CD 15 → 10", "Lembrança injetada: …", "Teste de Atletismo de Fulano
 * cancelado"). Fica fora da transcrição do narrador, do Opex e da busca do Diário.
 */
export interface IMaddoxMasterFix {
    kind: "reminder" | "check-update" | "check-cancel"
    /** Lembrança: guardada como memória da campanha ou usada só agora. */
    status?: "saved" | "discarded"
    /** Teste alterado ou cancelado. */
    checkId?: Types.ObjectId
}

/** Sugestões de ação de um personagem numa narração (DND-30). */
export interface IMaddoxActionOptions {
    memberId: Types.ObjectId
    characterId: Types.ObjectId
    characterName: string
    options: string[]
}

/**
 * Mensagem da mesa (Maddox 3) — `maddox_campaign_messages`. Um documento por mensagem (o histórico cresce
 * sem limite). Declaração e "não fazer nada" (`turnAction: true`) são únicas por membro e turno.
 */
export interface PublicationQueue {
    known: unknown
    memories: unknown[]
    notes: unknown[]
    requests: {
        tool: string; input: Record<string, unknown>; output: string; memoryKey?: string
        sending?: string
        answers?: Record<string, string>
        verdict?: "approved" | "denied"
    }[]
}

export interface IMaddoxCampaignMessage {
    pendingPublications?: PublicationQueue
    pendingReminders?: import("../server/game-live").MaddoxDraftReminder[]
    memoryWarning?: boolean
    planEvent?: { version: string; chapter?: string; reached: string[]; closing?: { title: string; summary: string } | null }
    _id: Types.ObjectId
    campaignId: Types.ObjectId
    turnNumber: number
    phase: MaddoxTurnPhase
    kind: MaddoxGameMessageKind
    /** Autor jogador (`null` nas falas do Maddox). */
    memberId: Types.ObjectId | null
    userId: string | null
    characterId: Types.ObjectId | null
    /** Nome do personagem no momento da mensagem. */
    characterName: string | null
    content: string
    /** Resposta do mestre → pergunta respondida. */
    replyToId: Types.ObjectId | null
    /** Dono que registrou o "não fez nada" no lugar do jogador ("Pular jogador"). */
    skippedBy: string | null
    /** Declaração ou "não fazer nada": conta para fechar o turno (única por membro e turno). */
    turnAction: boolean
    /** Resposta do mestre que falhou (Maddox 4): o texto de aviso vai em `error`, `content` fica vazio. */
    error: string | null
    /** Narração: rodada de testes do turno do mestre (0 = narração das declarações; Maddox 5). */
    segment: number
    /** Teste pedido pelo Maddox (`kind: "check"`). */
    check: IMaddoxCheck | null
    /** Card de início ou fim de combate (`kind: "combat"`, Maddox 6). */
    combat: { event: "start" | "end" | "order"; combatId: Types.ObjectId } | null
    /** Combate tático (Maddox 7): ação de um combatente, rolagem avulsa e janela de reação. */
    combatAction: IMaddoxCombatAction | null
    combatRoll: IMaddoxCombatRoll | null
    combatReaction: IMaddoxCombatReaction | null
    /** "Não fez nada" registrado porque o jogador estava offline na própria vez (combate tático). */
    offlineSkip: boolean
    /** Declaração que é o resumo da vez no combate tático ("Encerrar turno", DND-36): nunca fica oculta para os outros. */
    combatTurn: boolean
    /**
     * Lembrança injetada (`kind: "reminder"`, DND-25): `jobId` = geração do Maddox que a considerou (reivindicada no começo
     * da narração; volta a `null` se a geração falhar); `status` muda depois de a narração ser gravada.
     */
    reminder: IMaddoxReminder | null
    /** DND-74: linha de resultado do "Conversar com o Mestre" (`kind: "master-fix"`). */
    masterFix?: IMaddoxMasterFix | null
    /**
     * Sugestões de ação pedidas pelo Maddox na narração (`suggest_actions`, DND-30), por personagem. Cada jogador só recebe
     * a lista do próprio personagem.
     */
    actionOptions: IMaddoxActionOptions[] | null
    /**
     * NPCs Opex (DND-27) cujo agente não respondeu nesta narração (o Maddox decidiu por eles). O motivo bruto só chega ao
     * dono da campanha; para os demais o campo nem é serializado.
     */
    opexNpcFailures?: IMaddoxOpexNpcFailure[] | null
    /**
     * Card privado "Sua mesa está pronta" (`kind: "combat-prep"`, DND-41): só o dono do personagem (`memberId`) o recebe.
     * `content` fica vazio (fora da transcrição do narrador e do Diário).
     */
    combatPrep: { combatId: Types.ObjectId; actorKey: string; characterName: string; changes: CombatPrepChange[]; source?: CombatPrepSource | null; question?: { prepId: string; text: string; status: "awaiting" | "answered" | "expired"; answer: string | null; deadline: Date; settled?: boolean; halted?: "discarded" | "failed" | null } | null } | null
    /** Descanso (`kind: "rest"`, DND-58). */
    rest?: IMaddoxRest | null
    /** Pedido de troca após o descanso (`kind: "rest-request"`, DND-58): o descanso a que pertence. */
    restId?: Types.ObjectId | null
    /** Linha de aviso da volta a um turno (DND-44, `kind: "rewind"`): ida ao turno X ou retomada do turno N. */
    rewindNotice?: { event: "goto" | "resume"; turnNumber: number; originTurn: number } | null
    /**
     * Card "Subida de nível" (`kind: "level-up"`, DND-56): os degraus vivem em `campaign.levelUps` (status e ganhos lidos
     * na hora); o card só guarda quais são, o nível e o motivo. `content` fica vazio.
     */
    levelUp?: IMaddoxLevelUpCard | null
    /** Card de XP (`kind: "experience"`, DND-56): total e quanto cada personagem ganhou. */
    experience?: IMaddoxExperienceCard | null
    /** Linha de capítulo encerrado (`kind: "chapter"`, DND-56). */
    chapter?: { chapterId: Types.ObjectId; title: string; summary: string } | null
    /** Descartada por uma volta pendente (DND-44): some de todas as leituras (`discard-filter.ts`). */
    discardedBy?: IMaddoxDiscardMark | null
    createdAt: Date
    updatedAt: Date
}

export interface IMaddoxLevelUpCard {
    declarationId: string | null
    source: "marco" | "experiencia"
    toLevel: number
    reason: string
    levelUpIds: Types.ObjectId[]
}

export interface IMaddoxExperienceCard {
    source: "combat" | "grant"
    reason: string
    total: number
    entries: { characterId: Types.ObjectId; characterName: string; amount: number; total: number }[]
    /** DND-70: o combate desta XP (automática ou estimada pelo mestre). */
    combatId?: Types.ObjectId | null
    /** DND-70: XP estimada pelo mestre para adversários fora do catálogo. */
    estimated?: boolean
    /** DND-70: card de pendência — adversários sem ND cuja XP o mestre ainda vai estimar (`total: 0`, sem `entries`). */
    pending?: { name: string; quantity: number }[] | null
}

export interface IMaddoxOpexNpcFailure {
    npcId: Types.ObjectId
    npcName: string
    error: string
}

const MaddoxCampaignMessageSchema = new Schema<IMaddoxCampaignMessage>(
    {
        campaignId: { type: Schema.Types.ObjectId, ref: "MaddoxCampaign", required: true },
        turnNumber: { type: Number, required: true },
        phase: { type: String, enum: MADDOX_TURN_PHASES, required: true },
        kind: { type: String, enum: MADDOX_GAME_MESSAGE_KINDS, required: true },
        memberId: { type: Schema.Types.ObjectId, ref: "MaddoxCampaignMember", default: null },
        userId: { type: String, default: null },
        characterId: { type: Schema.Types.ObjectId, ref: "MaddoxCharacter", default: null },
        characterName: { type: String, default: null },
        content: { type: String, default: "" },
        replyToId: { type: Schema.Types.ObjectId, default: null },
        skippedBy: { type: String, default: null },
        turnAction: { type: Boolean, default: false },
        error: { type: String, default: null },
        segment: { type: Number, default: 0 },
        planEvent: { type: Schema.Types.Mixed, select: false },
        pendingPublications: { type: Schema.Types.Mixed, select: false },
        pendingReminders: { type: Schema.Types.Mixed, select: false },
        memoryWarning: Boolean,
        check: {
            type: new Schema<IMaddoxCheck>(
                {
                    round: { type: Number, required: true },
                    status: { type: String, enum: MADDOX_CHECK_STATUSES, default: "pending" },
                    kind: { type: String, enum: MADDOX_CHECK_KINDS, required: true },
                    ability: { type: String, required: true },
                    skill: { type: String, default: null },
                    dc: { type: Number, required: true },
                    mode: { type: String, enum: MADDOX_CHECK_MODES, default: "normal" },
                    reason: { type: String, default: "" },
                    sheetId: { type: Schema.Types.ObjectId, ref: "CharacterSheet", default: null },
                    roll: { type: Schema.Types.Mixed, default: null },
                    modifierParts: { type: Schema.Types.Mixed, default: () => [] },
                    rolledBy: { type: String, default: null },
                    rolledAt: { type: Date, default: null },
                    cancelReason: { type: String, default: null },
                    effects: { type: Schema.Types.Mixed, default: () => [] },
                },
                { _id: false },
            ),
            default: null,
        },
        combat: {
            type: new Schema({ event: { type: String, enum: ["start", "end", "order"], required: true }, combatId: { type: Schema.Types.ObjectId, ref: "MaddoxCombat", required: true } }, { _id: false }),
            default: null,
        },
        combatAction: { type: Schema.Types.Mixed, default: null },
        combatRoll: { type: Schema.Types.Mixed, default: null },
        combatReaction: { type: Schema.Types.Mixed, default: null },
        offlineSkip: { type: Boolean, default: false },
        combatTurn: { type: Boolean, default: false },
        reminder: { type: Schema.Types.Mixed, default: null },
        masterFix: { type: Schema.Types.Mixed, default: null },
        combatPrep: { type: Schema.Types.Mixed, default: null },
        levelUp: { type: Schema.Types.Mixed, default: null },
        experience: { type: Schema.Types.Mixed, default: null },
        chapter: { type: Schema.Types.Mixed, default: null },
        rest: { type: Schema.Types.Mixed, default: null },
        restId: { type: Schema.Types.ObjectId, default: null },
        rewindNotice: { type: new Schema({ event: { type: String, enum: ["goto", "resume"], required: true }, turnNumber: Number, originTurn: Number }, { _id: false }), default: null },
        actionOptions: {
            type: [
                new Schema<IMaddoxActionOptions>(
                    {
                        memberId: { type: Schema.Types.ObjectId, ref: "MaddoxCampaignMember", required: true },
                        characterId: { type: Schema.Types.ObjectId, ref: "MaddoxCharacter", required: true },
                        characterName: { type: String, required: true },
                        options: { type: [String], default: () => [] },
                    },
                    { _id: false },
                ),
            ],
            default: null,
        },
        opexNpcFailures: {
            type: [
                new Schema<IMaddoxOpexNpcFailure>(
                    {
                        npcId: { type: Schema.Types.ObjectId, ref: "MaddoxNpc", required: true },
                        npcName: { type: String, required: true },
                        error: { type: String, default: "" },
                    },
                    { _id: false },
                ),
            ],
            default: null,
        },
    },
    { collection: "maddox_campaign_messages", timestamps: true, versionKey: false },
)

applyDiscardFilter(MaddoxCampaignMessageSchema)

// Paginação da mesa (mais recentes primeiro, `_id` como cursor).
MaddoxCampaignMessageSchema.index({ campaignId: 1, _id: -1 })
// Uma declaração (ou "não fazer nada") por membro em cada turno: resolve envios simultâneos.
MaddoxCampaignMessageSchema.index({ campaignId: 1, turnNumber: 1, memberId: 1 }, { unique: true, partialFilterExpression: { turnAction: true } })

// Um teste por personagem em cada rodada do turno do mestre (Maddox 5).
MaddoxCampaignMessageSchema.index({ campaignId: 1, turnNumber: 1, "check.round": 1, memberId: 1 }, { unique: true, partialFilterExpression: { kind: "check" } })

// Combate tático (Maddox 7): uma janela de reação pendente por personagem; a lista das pendências da espera.
MaddoxCampaignMessageSchema.index({ campaignId: 1, memberId: 1 }, { unique: true, partialFilterExpression: { kind: "combat-reaction", "combatReaction.status": "pending" }, name: "combat_reaction_pending_unique" })
MaddoxCampaignMessageSchema.index({ campaignId: 1, turnNumber: 1, kind: 1 })

export const MaddoxCampaignMessageModel: Model<IMaddoxCampaignMessage> =
    (mongoose.models.MaddoxCampaignMessage as Model<IMaddoxCampaignMessage>) || mongoose.model<IMaddoxCampaignMessage>("MaddoxCampaignMessage", MaddoxCampaignMessageSchema)
