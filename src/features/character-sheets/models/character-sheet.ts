import mongoose, { Schema, Document } from "mongoose"
import type { AttributeType, SkillName } from "../types/character-sheet.types"
import type { ArmorClassBonus } from "../utils/armor-class-bonuses"

export interface ICharacterSheet extends Document {
    _id: mongoose.Types.ObjectId
    slug: string
    userId: string
    username: string
    name: string
    class: string
    classRef: mongoose.Types.ObjectId | null
    subclass: string
    subclassRef: mongoose.Types.ObjectId | null
    level: number
    experience: number
    race: string
    raceRef: mongoose.Types.ObjectId | null
    origin: string
    originRef: mongoose.Types.ObjectId | null
    inspiration: boolean
    multiclassNotes: string
    photo: string | null
    age: string
    height: string
    weight: string
    eyes: string
    skin: string
    hair: string
    appearance: string
    strength: number
    dexterity: number
    constitution: number
    intelligence: number
    wisdom: number
    charisma: number
    proficiencyBonusOverride: number | null
    savingThrows: Record<AttributeType, boolean>
    skills: Record<SkillName, { proficient: boolean; expertise: boolean; override?: number }>
    movementSpeed: string
    hpMax: number | null
    hpCurrent: number | null
    hpTemp: number
    hitDiceTotal: string
    hitDiceUsed: number
    deathSavesSuccess: number
    deathSavesFailure: number
    /**
     * Marca interna (DND-28): chaves das escritas de PV do combate tático do Maddox já aplicadas a esta ficha. A retomada de
     * uma narração aceita do terminal não regrava os PV de uma escrita já aplicada. Não aparece na tela nem na API.
     */
    maddoxHpWrites?: string[]
    exhaustion: number
    armorClassOverride: number | null
    armorClassBonuses: ArmorClassBonus[]
    /** DND-69: efeitos que somam dados aos testes pedidos pelo Maddox (gravados só pelo servidor do Maddox). */
    checkEffects?: unknown[]
    unarmoredDefense: { enabled: boolean; base: number; attributes: AttributeType[] }
    initiativeOverride: number | null
    initiativeProficiency: boolean
    passivePerceptionOverride: number | null
    spellcastingAttribute: string | null
    spellSaveDCOverride: number | null
    spellAttackBonusOverride: number | null
    spellSlots: Record<string, { total: number; used: number }>
    resourceCharges: Array<{
        id: string
        name: string
        total: number
        used: number
        source: {
            kind: "manual-name-mention" | "class-feature" | "species-trait" | "feat" | "item"
            entityType: "Habilidade" | "Talento" | "Item"
            entityId: string
        } | null
    }>
    coins: { cp: number; sp: number; ep: number; gp: number; pp: number }
    personalityTraits: string
    ideals: string
    bonds: string
    flaws: string
    history: string
    notes: string
    notePages: Array<{
        id: string
        content: string
        createdAt: string
        updatedAt: string
    }>
    // 2024 sheet fields
    classFeatures: string
    speciesTraits: string
    featuresNotes: string
    size: string
    armorTraining: { light: boolean; medium: boolean; heavy: boolean; shields: boolean }
    weaponProficiencies: string
    /** DND-49: armas cuja maestria o personagem usa (item do catálogo + chave da maestria), no limite da classe. */
    weaponMasteries: { catalogItemId: mongoose.Types.ObjectId; mastery: string }[]
    toolProficiencies: string
    createdAt: Date
    updatedAt: Date
}

const CharacterSheetSchema = new Schema<ICharacterSheet>(
    {
        slug: { type: String, required: true, unique: true, trim: true },
        userId: { type: String, required: true, trim: true, index: true },
        username: { type: String, default: "", trim: true, index: true },
        name: { type: String, default: "", trim: true, maxlength: 100 },
        class: { type: String, default: "", trim: true, maxlength: 2000 },
        classRef: { type: Schema.Types.ObjectId, ref: "Class", default: null },
        subclass: { type: String, default: "", trim: true, maxlength: 2000 },
        subclassRef: { type: Schema.Types.ObjectId, ref: "Subclass", default: null },
        level: { type: Number, default: 1, min: 1, max: 20 },
        experience: { type: Number, default: 0, min: 0 },
        race: { type: String, default: "", trim: true, maxlength: 2000 },
        raceRef: { type: Schema.Types.ObjectId, ref: "Race", default: null },
        origin: { type: String, default: "", trim: true, maxlength: 2000 },
        originRef: { type: Schema.Types.ObjectId, ref: "Background", default: null },
        inspiration: { type: Boolean, default: false },
        multiclassNotes: { type: String, default: "" },
        photo: { type: String, default: null },
        age: { type: String, default: "" },
        height: { type: String, default: "" },
        weight: { type: String, default: "" },
        eyes: { type: String, default: "" },
        skin: { type: String, default: "" },
        hair: { type: String, default: "" },
        appearance: { type: String, default: "" },
        strength: { type: Number, default: 10, min: 1, max: 30 },
        dexterity: { type: Number, default: 10, min: 1, max: 30 },
        constitution: { type: Number, default: 10, min: 1, max: 30 },
        intelligence: { type: Number, default: 10, min: 1, max: 30 },
        wisdom: { type: Number, default: 10, min: 1, max: 30 },
        charisma: { type: Number, default: 10, min: 1, max: 30 },
        proficiencyBonusOverride: { type: Number, default: null },
        savingThrows: {
            type: Map,
            of: Boolean,
            default: () => ({
                strength: false,
                dexterity: false,
                constitution: false,
                intelligence: false,
                wisdom: false,
                charisma: false,
            }),
        },
        skills: {
            type: Map,
            of: new Schema({ proficient: { type: Boolean, default: false }, expertise: { type: Boolean, default: false }, override: { type: Number } }, { _id: false }),
            default: () => ({}),
        },
        movementSpeed: { type: String, default: "" },
        hpMax: { type: Number, default: null },
        hpCurrent: { type: Number, default: null },
        hpTemp: { type: Number, default: 0, min: 0 },
        hitDiceTotal: { type: String, default: "" },
        hitDiceUsed: { type: Number, default: 0, min: 0 },
        deathSavesSuccess: { type: Number, default: 0, min: 0, max: 3 },
        deathSavesFailure: { type: Number, default: 0, min: 0, max: 3 },
        maddoxHpWrites: { type: [String], default: undefined, select: false },
        exhaustion: { type: Number, default: 0, min: 0, max: 6 },
        armorClassOverride: { type: Number, default: null },
        // DND-66: bônus de CA nomeados (validados por `armorClassBonusSchema` em quem grava).
        armorClassBonuses: { type: Schema.Types.Mixed, default: () => [] },
        // DND-69: efeitos de teste do Maddox (validados por `checkEffectSchema` em `maddox/check-effects.ts`).
        checkEffects: { type: Schema.Types.Mixed, default: undefined },
        unarmoredDefense: {
            type: new Schema(
                {
                    enabled: { type: Boolean, default: false },
                    base: { type: Number, default: 10, min: 1, max: 30 },
                    attributes: { type: [String], enum: ["strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma"], default: [] },
                },
                { _id: false }
            ),
            default: () => ({ enabled: false, base: 10, attributes: [] }),
        },
        initiativeOverride: { type: Number, default: null },
        initiativeProficiency: { type: Boolean, default: false },
        passivePerceptionOverride: { type: Number, default: null },
        spellcastingAttribute: { type: String, default: null },
        spellSaveDCOverride: { type: Number, default: null },
        spellAttackBonusOverride: { type: Number, default: null },
        spellSlots: { type: Map, of: new Schema({ total: { type: Number, default: 0, min: 0 }, used: { type: Number, default: 0, min: 0 } }, { _id: false }), default: () => ({}) },
        resourceCharges: {
            type: [
                new Schema(
                    {
                        id: { type: String, required: true, trim: true },
                        name: { type: String, default: "", trim: true, maxlength: 2000 },
                        total: { type: Number, default: 0, min: 0 },
                        used: { type: Number, default: 0, min: 0 },
                        source: {
                            type: new Schema(
                                {
                                    kind: { type: String, enum: ["manual-name-mention", "class-feature", "species-trait", "feat", "item"], required: true },
                                    entityType: { type: String, enum: ["Habilidade", "Talento", "Item"], required: true },
                                    entityId: { type: String, required: true, trim: true },
                                },
                                { _id: false }
                            ),
                            default: null,
                        },
                    },
                    { _id: false }
                ),
            ],
            default: () => [],
        },
        coins: {
            type: new Schema({ cp: { type: Number, default: 0, min: 0 }, sp: { type: Number, default: 0, min: 0 }, ep: { type: Number, default: 0, min: 0 }, gp: { type: Number, default: 0, min: 0 }, pp: { type: Number, default: 0, min: 0 } }, { _id: false }),
            default: () => ({ cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 }),
        },
        personalityTraits: { type: String, default: "" },
        ideals: { type: String, default: "" },
        bonds: { type: String, default: "" },
        flaws: { type: String, default: "" },
        history: { type: String, default: "" },
        notes: { type: String, default: "" },
        notePages: {
            type: [
                new Schema(
                    {
                        id: { type: String, required: true, trim: true },
                        content: { type: String, default: "" },
                        createdAt: { type: String, required: true },
                        updatedAt: { type: String, required: true },
                    },
                    { _id: false }
                ),
            ],
            default: () => [],
        },
        classFeatures: { type: String, default: "" },
        speciesTraits: { type: String, default: "" },
        featuresNotes: { type: String, default: "" },
        size: { type: String, default: "" },
        armorTraining: {
            type: new Schema(
                {
                    light: { type: Boolean, default: false },
                    medium: { type: Boolean, default: false },
                    heavy: { type: Boolean, default: false },
                    shields: { type: Boolean, default: false },
                },
                { _id: false }
            ),
            default: () => ({ light: false, medium: false, heavy: false, shields: false }),
        },
        weaponProficiencies: { type: String, default: "" },
        weaponMasteries: { type: [{ _id: false, catalogItemId: { type: Schema.Types.ObjectId, required: true }, mastery: { type: String, required: true } }], default: () => [] },
        toolProficiencies: { type: String, default: "" },
    },
    { timestamps: true }
)

CharacterSheetSchema.index({ updatedAt: -1 })

export const CharacterSheet = (mongoose.models.CharacterSheet as mongoose.Model<ICharacterSheet>) || mongoose.model<ICharacterSheet>("CharacterSheet", CharacterSheetSchema)
