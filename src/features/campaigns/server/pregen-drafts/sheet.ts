import type { Types } from "mongoose"
import { resolveCatalogItemType, spellRollPurpose } from "@/features/character-sheets/utils/sheet-rules"
import { featAttributeRule, featSlots, requiresFightingStyle, spellLimits, subclassLevel } from "@/features/maddox/character-build-rules"
import { MADDOX_ABILITY_LABELS } from "@/features/maddox/check-modifier"
import { MADDOX_CATALOG_ORIGIN_RIGORS } from "@/features/maddox/constants"
import { ABILITY_BY_LABEL, ABILITY_KEYS, validateBonus, validateSubmission, type AbilityBonusParts, type AbilityScores } from "@/features/maddox/interview-scores"
import type { IMaddoxCharacterBuild } from "@/features/maddox/models"
import {
    activeCatalog,
    applyBuildInput,
    classRules,
    classSkillOptions,
    findCatalogEntity,
    loadBuildCatalog,
    MaddoxBuildToolError,
    missingItems,
    subclassRefId,
    type BuildAnswers,
    type BuildContext,
    type CatalogBackground,
    type CatalogClass,
    type CatalogFeat,
    type CatalogItem,
    type CatalogRace,
    type CatalogSpell,
} from "@/features/maddox/server/character-build"
import { computeCharacterSheet, type ComputedCharacterSheet } from "@/features/maddox/server/sheet-builder"
import type { PregenConcept } from "../../pregens/types"
import { plainText } from "./context"
import { sheetChoices, type SheetOutput } from "./outputs"

/**
 * Ficha de um personagem preparado (DND-170): a IA só escolhe entre opções do catálogo, e o servidor confere e calcula os números com o
 * montador do Maddox. Aqui não há mundo nem rolagem: atributos pelo conjunto padrão e PV pela média.
 */

/** Só entidades do catálogo: nada próprio entra numa ficha gerada. */
export const buildContext = (level: number): BuildContext => ({ rigor: MADDOX_CATALOG_ORIGIN_RIGORS[0]!, startingLevel: level, world: null, progression: null })

/** Códigos curtos no lugar dos ids: há nomes repetidos no catálogo, e um id copiado errado passaria despercebido. */
export class Codes {
    private readonly ids = new Map<string, { id: string; name: string }>()
    private readonly counts = new Map<string, number>()
    add(prefix: string, id: string, name: string) {
        const n = (this.counts.get(prefix) ?? 0) + 1
        this.counts.set(prefix, n)
        const code = `${prefix}${n}`
        this.ids.set(code, { id, name })
        return code
    }
    find = (value: string, prefix: string) => (value.trim().toUpperCase().startsWith(prefix) ? this.ids.get(value.trim().toUpperCase()) : undefined)
    /** O que não é código segue como veio, e quem confere no catálogo decide. */
    id = (value: string) => this.ids.get(value.trim().toUpperCase())?.id ?? value
}

/** Até que nível o catálogo descreve a classe. */
export function progressionLimit(cls: Pick<CatalogClass, "traits" | "progressionTable">): number {
    return Math.max(0, ...(cls.traits ?? []).map((trait) => trait.level ?? 1), ...Object.keys(cls.progressionTable?.spellSlots ?? {}).map(Number))
}

const REF_KEYS = ["race", "class", "origin"] as const
export type RefKey = (typeof REF_KEYS)[number]
/** Raças, classes e origens que o grupo pode usar neste nível. `only`: as listas do que será trocado. */
export async function conceptOptions(level: number, only: readonly RefKey[] = REF_KEYS) {
    const codes = new Codes()
    const [races, classes, origins] = await Promise.all([activeCatalog<CatalogRace>("race"), activeCatalog<CatalogClass>("class"), activeCatalog<CatalogBackground>("background")])
    const line = (prefix: string, doc: { _id: unknown; name: string }, note = "") => `${codes.add(prefix, String(doc._id), doc.name)} ${doc.name}${note && ` (${note})`}`
    const lists: Record<RefKey, () => string> = {
        race: () => `Raças:\n${races.map((doc) => line("R", doc)).join("\n")}`,
        class: () => `Classes:\n${classes.filter((doc) => progressionLimit(doc) >= level).map((doc) => line("C", doc)).join("\n")}`,
        origin: () => `Origens:\n${origins.map((doc) => line("O", doc, [...doc.skillProficiencies, `atributos: ${doc.suggestedAttributes.join(", ") || "qualquer um"}`].join(", "))).join("\n")}`,
    }
    const text = only.map((key) => lists[key]()).join("\n\n")
    return { codes, text }
}

const spells = (text: string | undefined) => /\btruques?\b|\bmagias?\b|\bc[ií]rculo\b/i.test(text ?? "")
const ordinal = (circle: number) => (circle ? `${circle}º círculo` : "truque")

/** Raça, classe ou origem que não serve mais. */
export interface GoneRef {
    key: RefKey
    text: string
}
const ROLLS = { damage: ", causa dano", extra: ", só soma dano a outro ataque", heal: ", cura", self: "" }
const rollText = (spell: Parameters<typeof spellRollPurpose>[0]) => ROLLS[spellRollPurpose(spell) ?? "self"]
export async function sheetOptions(concept: PregenConcept, level: number) {
    const codes = new Codes()
    const [race, cls, origin, feats, allSpells, items] = await Promise.all([
        findCatalogEntity<CatalogRace>("race", concept.race.id),
        findCatalogEntity<CatalogClass>("class", concept.class.id),
        findCatalogEntity<CatalogBackground>("background", concept.origin.id),
        activeCatalog<CatalogFeat & { description?: string }>("feat"),
        activeCatalog<CatalogSpell & { baseDice?: { quantidade: number; tipo: string } | null; description?: string | null }>("spell"),
        activeCatalog<CatalogItem>("item"),
    ])
    const gone: GoneRef[] = []
    if (!race) gone.push({ key: "race", text: `A raça “${concept.race.name}” saiu do catálogo.` })
    if (!cls) gone.push({ key: "class", text: `A classe “${concept.class.name}” saiu do catálogo.` })
    else if (progressionLimit(cls) < level) gone.push({ key: "class", text: `O catálogo descreve ${cls.name} só até o nível ${progressionLimit(cls)}.` })
    if (!origin) gone.push({ key: "origin", text: `A origem “${concept.origin.name}” saiu do catálogo.` })
    if (!race || !cls || !origin || gone.length) return { gone }

    const base = classRules({ race, cls, subclass: null, background: origin, originFeat: null, feats: new Map(), spells: new Map(), items: new Map() }, level)
    const slots = featSlots(cls.traits, level)
    const originFeat = feats.find((feat) => String(feat._id) === String(origin.featId ?? ""))
    const subclasses = level >= subclassLevel(cls.traits) ? cls.subclasses : []
    const casting = subclasses.map((sub) => ({ sub, limits: Object.keys(sub.progressionTable?.spellSlots ?? {}).length ? spellLimits(sub.progressionTable, level) : null }))
    const limitText = (limits: { cantrips: number; prepared: number; maxCircle: number }) => `${limits.cantrips} truque(s) e ${limits.prepared} magia(s), até o ${limits.maxCircle}º círculo`

    const featLine = (feat: CatalogFeat) => {
        const rule = featAttributeRule(feat)
        const bonus = rule.kind === "asi" ? "+2 em um atributo ou +1 em dois" : rule.kind === "one-of" ? `+1 em um: ${rule.options.map((key) => MADDOX_ABILITY_LABELS[key]).join(", ")}` : "sem atributo"
        return `${codes.add("T", String(feat._id), feat.name)} ${feat.name} (${[feat.category, `nível ${feat.level ?? 1}`, bonus].filter(Boolean).join("; ")})`
    }
    const wanted = feats.filter((feat) => {
        if (feat.category === "Estilo de Luta") return requiresFightingStyle(cls.traits, level)
        if (feat.category === "Dádiva Épica") return slots.some((slot) => slot.kind === "epic")
        return slots.length > 0 && (feat.level ?? 1) <= level
    })

    const own = new Set([...(cls.spells ?? []), ...casting.flatMap(({ sub, limits }) => (limits ? (sub.spells ?? []) : []))].map((spell) => String(spell.id)))
    const top = Math.max(base.spells?.maxCircle ?? 0, ...casting.map(({ limits }) => limits?.maxCircle ?? 0))
    const conjures = Boolean(base.spells) || casting.some(({ limits }) => limits)
    const raceText = race.traits.map((trait) => plainText(trait.description)).join("\n")
    // Espécie e talento podem dar magias de fora da lista da classe.
    const extra = spells(raceText) || spells(plainText(originFeat?.description)) || wanted.some((feat) => spells(plainText(feat.description)))
    const listed = allSpells.filter((spell) => (conjures && own.has(String(spell._id)) && spell.circle <= top) || (conjures && !own.size && spell.circle <= top) || (extra && spell.circle <= 1))
    const item = (doc: CatalogItem) => [resolveCatalogItemType(doc), doc.armorType && `armadura ${doc.armorType}`, doc.ac && `CA ${doc.ac}`, doc.damageDice && `${doc.damageDice.quantidade}${doc.damageDice.tipo} ${doc.damageType ?? ""}`.trim()].filter(Boolean).join(", ")

    const text = [
        `Nível: ${level}\nRaça: ${race.name}\n${raceText}`,
        [
            `Classe: ${cls.name}`,
            `Perícias da classe: escolha exatamente ${cls.skillCount} entre ${classSkillOptions(cls).filter((skill) => !origin.skillProficiencies.includes(skill)).join(", ")}.`,
            `Armaduras: ${cls.armorProficiencies.join(", ") || "nenhuma"}. Armas: ${cls.weaponProficiencies.map(plainText).join(", ") || "nenhuma"}.`,
            base.expertise ? `Especialista: escolha ${base.expertise} perícias em que ele seja proficiente.` : "Sem Especialista: não envie `especialista`.",
            base.fightingStyle ? "Estilo de luta: escolha 1 talento da categoria Estilo de Luta." : "Sem estilo de luta: não envie `estiloLuta`.",
            slots.length ? `Talentos: um em cada nível: ${slots.map((slot) => `${slot.level}${slot.kind === "epic" ? " (Dádiva Épica)" : ""}`).join(", ")}.` : "Sem talentos de classe neste nível: não envie `talentos`.",
            base.spells ? `Magias: exatamente ${limitText(base.spells)}.` : casting.some(({ limits }) => limits) ? "Só conjura com a subclasse indicada abaixo." : "Não conjura pela classe: não envie `truques` nem `magias`.",
        ].join("\n"),
        subclasses.length ? `Subclasses (escolha 1):\n${casting.map(({ sub, limits }) => `${codes.add("U", subclassRefId(cls, sub), sub.name)} ${sub.name}${limits ? ` (conjura: ${limitText(limits)})` : ""}`).join("\n")}` : "Sem subclasse neste nível: não envie `subclasse`.",
        `Origem: ${origin.name}\nPerícias da origem: ${origin.skillProficiencies.join(", ") || "nenhuma"}\nBônus de atributos só em: ${origin.suggestedAttributes.join(", ") || "qualquer atributo"}\nTalento da origem, já incluído: ${originFeat ? `${originFeat.name}. ${plainText(originFeat.description)}` : "nenhum"}\n${plainText((origin as CatalogBackground & { description?: string }).description)}`,
        wanted.length ? `Talentos:\n${wanted.map(featLine).join("\n")}` : "",
        listed.length ? `Magias:\n${listed.map((spell) => `${codes.add("S", String(spell._id), spell.name)} ${spell.name} (${ordinal(spell.circle)}${rollText(spell)}${own.has(String(spell._id)) ? "" : "; fora da lista da classe, só em `magiasExtras`"})`).join("\n")}` : "",
        `Itens:\n${items.map((doc) => `${codes.add("I", String(doc._id), doc.name)} ${doc.name}${item(doc) && ` (${item(doc)})`}`).join("\n")}`,
    ].filter(Boolean)
    return { codes, text: text.join("\n\n"), origin }
}

export interface SettledSheet {
    build: IMaddoxCharacterBuild
    answers: BuildAnswers
}
/** As escolhas da IA conferidas no catálogo, ou os motivos da recusa. */
export async function settleSheet(concept: PregenConcept, level: number, output: SheetOutput, { codes, origin }: { codes: Codes; origin: CatalogBackground }): Promise<SettledSheet | { problems: string[] }> {
    const parsed = sheetChoices.safeParse(output.escolhas)
    if (!parsed.success) return { problems: parsed.error.issues.slice(0, 8).map((issue) => `Campo ${issue.path.join(".") || "escolhas"}: ${issue.message}`) }
    const { id } = codes
    const raw = parsed.data
    const problems: string[] = []

    const keyed = <T,>(row: Record<string, T>) => Object.fromEntries(Object.entries(row).map(([label, value]) => [ABILITY_BY_LABEL[label]!, value]))
    const base = keyed(output.atributos as Record<string, number>) as AbilityScores
    const parts = Object.fromEntries(Object.entries(keyed(output.bonus as Record<string, number | null | undefined>)).filter(([, value]) => value)) as AbilityBonusParts
    const suggested = origin.suggestedAttributes.map((label) => ABILITY_BY_LABEL[label]).filter((key): key is (typeof ABILITY_KEYS)[number] => Boolean(key))
    for (const problem of [validateSubmission("standard", base, null), validateBonus(parts, suggested)]) if (problem) problems.push(problem)

    const ctx = buildContext(level)
    const cls = await findCatalogEntity<CatalogClass>("class", concept.class.id)
    const answers: BuildAnswers = { abilities: { base, bonus: { background: origin.name, parts } as NonNullable<BuildAnswers["abilities"]>["bonus"] }, hitPoints: cls ? { level, hitDie: cls.hitDice, choices: null } : null }
    try {
        const { build } = await applyBuildInput(
            { build: null, answers },
            {
                ...raw,
                raca: concept.race.id,
                classe: concept.class.id,
                origem: concept.origin.id,
                subclasse: raw.subclasse && id(raw.subclasse),
                estiloLuta: raw.estiloLuta && id(raw.estiloLuta),
                talentos: raw.talentos?.map((row) => ({ ...row, talento: id(row.talento) })),
                truques: raw.truques?.map(id),
                magias: raw.magias?.map(id),
                magiasExtras: raw.magiasExtras?.map((row) => ({ fonte: id(row.fonte), magia: id(row.magia) })),
                semMagiasExtras: raw.semMagiasExtras?.map(id),
                equipamento: raw.equipamento?.map((row) => ({ ...row, item: id(row.item) })),
            },
            ctx,
        )
        const left = missingItems({ build, answers }, await loadBuildCatalog(build), ctx)
        if (left.length) problems.push(...left.map((text) => `Falta: ${text}.`))
        return problems.length ? { problems } : { build, answers }
    } catch (error) {
        if (!(error instanceof MaddoxBuildToolError)) throw error
        return { problems: [...problems, error.message.replace(/^Nada foi gravado\. /, "")] }
    }
}

export const computeSheet = (sheetId: Types.ObjectId, name: string, level: number, doc: SettledSheet): Promise<ComputedCharacterSheet> =>
    computeCharacterSheet({ sheetId, name, portraitUrl: null, doc, seed: null, ctx: buildContext(level), reserved: [], rollSpells: true })
