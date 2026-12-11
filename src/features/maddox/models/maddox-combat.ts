import mongoose, { Schema, type Model, type Types } from "mongoose"
import {
    MADDOX_COMBAT_IMAGE_STATUSES,
    MADDOX_COMBAT_OUTCOMES,
    MADDOX_COMBAT_REWARD_KINDS,
    MADDOX_COMBAT_STATUSES,
    MADDOX_COMBATANT_OUTCOMES,
    MADDOX_COMBATANT_SIDES,
    type MaddoxCoinKey,
    type MaddoxCombatImageStatus,
    type MaddoxCombatOutcome,
    type MaddoxCombatRewardKind,
    type MaddoxCombatStatus,
    type MaddoxCombatantOutcome,
    type MaddoxCombatantSide,
} from "../constants"
import type { TacticalCombatState, TacticalCombatantState } from "../combat-types"

/** Adversário ou aliado do combate (os personagens dos jogadores não entram aqui). */
export interface IMaddoxCombatant {
    name: string
    nameKey: string
    side: MaddoxCombatantSide
    quantity: number
    description: string
    /** Condição atual na luta ("ferido no ombro", "recuando"). */
    condition: string
    /** NPC ligado (nome próprio já registrado ou `registrarNpc`). */
    npcId: Types.ObjectId | null
    outcome: MaddoxCombatantOutcome | null
    /** Combate tático (Maddox 7): estatísticas e estado de luta deste adversário (um por indivíduo). */
    tactical?: TacticalCombatantState | null
}

/** Recompensa do combate. No Equilibrado, moedas e itens entram na ficha do personagem (`applied`). */
export interface IMaddoxCombatReward {
    kind: MaddoxCombatRewardKind
    description: string
    characterId: Types.ObjectId | null
    characterName: string | null
    coins: Partial<Record<MaddoxCoinKey, number>> | null
    item: { catalogItemId: Types.ObjectId | null; name: string; quantity: number } | null
    /** Aplicada na ficha (troca condicional: uma retomada nunca aplica duas vezes). */
    applied: boolean
    sheetId: Types.ObjectId | null
    /** Aviso público (ex.: item fora do catálogo gravado como item próprio). */
    warning: string | null
}

/**
 * Combate narrativo (Maddox 6) — `maddox_combats`. Um documento por encontro; no máximo um `active` por campanha (índice
 * único parcial). Aberto e encerrado pelas ferramentas do narrador (`start_combat`/`end_combat`), aplicadas depois que a
 * narração é gerada. `masterNotes` e `finalScene` nunca chegam aos jogadores.
 */
export interface IMaddoxCombat {
    _id: Types.ObjectId
    campaignId: Types.ObjectId
    status: MaddoxCombatStatus
    title: string
    location: string
    startedTurn: number
    endedTurn: number | null
    /** Narrações do turno do mestre feitas com o combate ativo. */
    masterTurns: number
    combatants: IMaddoxCombatant[]
    outcome: MaddoxCombatOutcome | null
    summary: string
    masterNotes: string
    rewards: IMaddoxCombatReward[]
    characterOutcomes: { characterId: Types.ObjectId; characterName: string; condition: string }[]
    /** Descrição visual da cena final (para a imagem de fim de batalha do Maddox 10). */
    finalScene: string
    image: { status: MaddoxCombatImageStatus; requestedAt: Date | null } | null
    /** Efeitos do fim (NPCs, personagens, memória, recompensas, imagem) já disparados — rodam depois de gravar os cards. */
    effectsApplied: boolean
    /** A decisão do marco de nível (DND-56) já rodou para este fim de combate. */
    milestoneEvaluated?: boolean
    /** A etapa automática da XP dos monstros (DND-56, modo Experiência) já rodou (claim de idempotência; não garante XP). */
    experienceGranted?: boolean
    /** DND-70: quando a etapa automática (código novo) fez o claim; combate sem o campo e com `experienceGranted` é legado. */
    experienceProcessedAt?: Date | null
    /** DND-70: adversários derrotados sem ND do catálogo; a XP deles espera a estimativa do mestre (`grant_experience` com `combate`). */
    experiencePending?: IMaddoxCombatExperiencePending | null
    /** DND-70: a concessão do mestre que liquidou a XP pendente (uma vez por combate). */
    experienceResolved?: IMaddoxCombatExperienceResolved | null
    /** Combate narrativo (Maddox 6) ou tático (Maddox 7: iniciativa e turnos, Rigoroso e Fiel ao D&D). */
    mode: "narrative" | "tactical"
    /** Estado do combate tático (ordem, rodada, personagens); `null` no narrativo. */
    tactical: TacticalCombatState | null
    /** Versão do estado tático: cada gravação é condicional a ela (clique duplo, corridas). */
    rev: number
    /**
     * DND-28: chave da última cópia de trabalho do combate tático gravada (`commitTacticalWorkspace`). Gravada junto com o
     * combate: a retomada de uma narração aceita do terminal que já gravou o combate não reaplica o dano.
     */
    workspaceCommit?: string | null
    endedAt: Date | null
    createdAt: Date
    updatedAt: Date
}

export interface IMaddoxCombatExperiencePending {
    adversaries: { name: string; quantity: number }[]
    turnNumber: number
    at: Date
    /** Falha no meio da XP oficial: só estes participantes ainda recebem (os demais já ganharam a parte oficial). */
    characterIds?: string[]
    /** Nomes de quem já recebeu a parte oficial antes da falha (a tarefa avisa o mestre). */
    credited?: string[]
    /**
     * Combate misto com falha no meio da XP oficial: a parte oficial que faltou (valor já calculado pela tabela) sai junto da
     * resolução do mestre, só para estes personagens; o mestre estima só a dos adversários sem ND, para todos.
     */
    owed?: { characterIds: string[]; characterNames: string[]; amount: number } | null
}

export interface IMaddoxCombatExperienceResolved {
    by: "master"
    reason: string
    amount: number
    total: number
    messageId: Types.ObjectId | null
    at: Date
    /** A gravação falhou depois de somar parte das fichas (o combate fica resolvido para não duplicar XP). */
    partial?: boolean
}

const CombatantSchema = new Schema<IMaddoxCombatant>(
    {
        name: { type: String, required: true },
        nameKey: { type: String, required: true },
        side: { type: String, enum: MADDOX_COMBATANT_SIDES, default: "inimigo" },
        quantity: { type: Number, default: 1, min: 1 },
        description: { type: String, default: "" },
        condition: { type: String, default: "" },
        npcId: { type: Schema.Types.ObjectId, ref: "MaddoxNpc", default: null },
        outcome: { type: String, enum: [...MADDOX_COMBATANT_OUTCOMES, null], default: null },
        tactical: { type: Schema.Types.Mixed, default: null },
    },
    { _id: false },
)

const RewardSchema = new Schema<IMaddoxCombatReward>(
    {
        kind: { type: String, enum: MADDOX_COMBAT_REWARD_KINDS, required: true },
        description: { type: String, default: "" },
        characterId: { type: Schema.Types.ObjectId, ref: "MaddoxCharacter", default: null },
        characterName: { type: String, default: null },
        coins: { type: Schema.Types.Mixed, default: null },
        item: { type: new Schema({ catalogItemId: { type: Schema.Types.ObjectId, default: null }, name: String, quantity: Number }, { _id: false }), default: null },
        applied: { type: Boolean, default: false },
        sheetId: { type: Schema.Types.ObjectId, default: null },
        warning: { type: String, default: null },
    },
    { _id: false },
)

const MaddoxCombatSchema = new Schema<IMaddoxCombat>(
    {
        campaignId: { type: Schema.Types.ObjectId, ref: "MaddoxCampaign", required: true },
        status: { type: String, enum: MADDOX_COMBAT_STATUSES, default: "active" },
        title: { type: String, required: true, trim: true },
        location: { type: String, default: "" },
        startedTurn: { type: Number, required: true },
        endedTurn: { type: Number, default: null },
        masterTurns: { type: Number, default: 0 },
        combatants: { type: [CombatantSchema], default: [] },
        outcome: { type: String, enum: [...MADDOX_COMBAT_OUTCOMES, null], default: null },
        summary: { type: String, default: "" },
        masterNotes: { type: String, default: "" },
        rewards: { type: [RewardSchema], default: [] },
        characterOutcomes: {
            type: [new Schema({ characterId: { type: Schema.Types.ObjectId, required: true }, characterName: String, condition: String }, { _id: false })],
            default: [],
        },
        finalScene: { type: String, default: "" },
        image: { type: new Schema({ status: { type: String, enum: MADDOX_COMBAT_IMAGE_STATUSES }, requestedAt: Date }, { _id: false }), default: null },
        effectsApplied: { type: Boolean, default: false },
        milestoneEvaluated: { type: Boolean, default: false },
        experienceGranted: { type: Boolean, default: false },
        experienceProcessedAt: { type: Date, default: null },
        experiencePending: { type: Schema.Types.Mixed, default: null },
        experienceResolved: { type: Schema.Types.Mixed, default: null },
        mode: { type: String, enum: ["narrative", "tactical"], default: "narrative" },
        tactical: { type: Schema.Types.Mixed, default: null },
        rev: { type: Number, default: 0 },
        workspaceCommit: { type: String, default: null },
        endedAt: { type: Date, default: null },
    },
    // `minimize: false`: o estado tático guarda objetos vazios de propósito (flags, economia).
    { collection: "maddox_combats", timestamps: true, versionKey: false, minimize: false },
)

// No máximo um combate ativo por campanha: dois `start_combat` concorrentes abrem um só.
MaddoxCombatSchema.index({ campaignId: 1 }, { unique: true, partialFilterExpression: { status: "active" }, name: "campaignId_active_unique" })
MaddoxCombatSchema.index({ campaignId: 1, startedTurn: -1 })

export const MaddoxCombatModel: Model<IMaddoxCombat> = (mongoose.models.MaddoxCombat as Model<IMaddoxCombat>) || mongoose.model<IMaddoxCombat>("MaddoxCombat", MaddoxCombatSchema)
