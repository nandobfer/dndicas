import type { SkillName } from "@/features/character-sheets/types/character-sheet.types"
import { computeSheetArmorClass, type ArmorClassItem, type ArmorClassSheet } from "@/features/character-sheets/utils/armor-class"
import { parseMentionsFromHtml, spellRollPurpose } from "@/features/character-sheets/utils/sheet-rules"
import { featAttributeRule } from "@/features/maddox/character-build-rules"
import {
    activeDocs,
    classRules,
    classSkillOptions,
    findSubclass,
    spellSource,
    type CatalogBackground,
    type CatalogClass,
    type CatalogFeat,
    type CatalogItem,
    type CatalogRace,
    type CatalogSpell,
} from "@/features/maddox/server/character-build"
import { attackStats, type PregenStats } from "../../pregens/balance"
import { attacksFor, combatGaps, hasRoll } from "../../pregens/combat-ready"
import { plainText } from "./context"
import type { StoredPregen } from "./marks"
import { progressionLimit } from "./sheet"

/**
 * Confere uma ficha gravada (DND-170), com o que a IA escolheu e o que o mestre mudou. `blocks` impede a aprovação: referência fora do
 * catálogo, escolha obrigatória faltando ou ficha sem ação de combate pronta. `warnings` é o que o catálogo não permite confirmar.
 */
export interface PregenCheck {
    blocks: string[]
    warnings: string[]
    stats: PregenStats
}
type CheckSpell = CatalogSpell & { baseDice?: { quantidade: number; tipo: string } | null; description?: string | null }
interface CheckCatalog {
    races: Map<string, CatalogRace>
    classes: Map<string, CatalogClass>
    origins: Map<string, CatalogBackground>
    feats: Map<string, CatalogFeat>
    spells: Map<string, CheckSpell>
    items: Map<string, CatalogItem>
}
type Row = Record<string, unknown>
const sheetOf = (doc: StoredPregen) => doc.sheet as unknown as Row
const rowsOf = (rows: unknown) => [...((rows as Row[] | undefined) ?? [])]
const html = (value: unknown) => String(value ?? "")
const label = (value: unknown) => parseMentionsFromHtml(html(value))[0]?.label ?? plainText(html(value))
/** O que está escrito na ficha vale mais que a referência guardada ao lado. */
const refOf = (sheet: Row, field: "race" | "class" | "subclass" | "origin") => parseMentionsFromHtml(html(sheet[field]))[0]?.id ?? (sheet[`${field}Ref`] ? String(sheet[`${field}Ref`]) : null)
const featIds = (doc: StoredPregen) => [
    ...parseMentionsFromHtml(html(sheetOf(doc).featuresNotes)).filter((mention) => mention.entityType === "Talento").map(({ id, label }) => ({ id, name: label })),
    ...rowsOf(doc.feats).flatMap((row) => (row.catalogFeatId ? [{ id: String(row.catalogFeatId), name: label(row.name) }] : [])),
]

type SpellRows = { spells?: unknown; attacks?: unknown }
/** As magias da ficha e as que o mestre citou só nos ataques. */
export const loadCheckSpells = (docs: readonly SpellRows[]) =>
    activeDocs<CheckSpell>("spell", docs.flatMap((doc) => [
        ...rowsOf(doc.spells).flatMap((row) => (row.catalogSpellId ? [String(row.catalogSpellId)] : [])),
        ...rowsOf(doc.attacks).flatMap((row) => parseMentionsFromHtml(html(row.name)).flatMap((mention) => (mention.entityType === "Magia" ? [mention.id] : []))),
    ]))
/** Ataques da ficha que ferem sozinhos: tira a linha de uma magia que cura, só soma dano ou não diz para que serve o dado. */
export function strikesOf(doc: SpellRows, spells: Map<string, CheckSpell>) {
    const attacks = rowsOf(doc.attacks)
    const names = new Map([...rowsOf(doc.spells).map((row) => [String(row.catalogSpellId), row.name] as const), ...[...spells].map(([id, spell]) => [id, spell.name] as const)])
    const idle = new Set([...names].flatMap(([id, name]) => {
        const spell = spells.get(id)
        return spell?.baseDice && spellRollPurpose(spell) !== "damage" ? attacksFor(attacks, "Magia", id, name) : []
    }))
    return (attack: object) => !idle.has(attack as Row)
}

/** O catálogo de todas as fichas de uma vez. */
export async function loadCheckCatalog(docs: readonly StoredPregen[]): Promise<CheckCatalog> {
    const [races, classes, origins, spells, items] = await Promise.all([
        activeDocs<CatalogRace>("race", docs.map((doc) => refOf(sheetOf(doc), "race"))),
        activeDocs<CatalogClass>("class", docs.map((doc) => refOf(sheetOf(doc), "class"))),
        activeDocs<CatalogBackground>("background", docs.map((doc) => refOf(sheetOf(doc), "origin"))),
        loadCheckSpells(docs),
        activeDocs<CatalogItem>("item", docs.flatMap((doc) => rowsOf(doc.items).map((row) => row.catalogItemId && String(row.catalogItemId)) as string[])),
    ])
    const feats = await activeDocs<CatalogFeat>("feat", [...docs.flatMap((doc) => featIds(doc).map((feat) => feat.id)), ...[...origins.values()].map((origin) => origin.featId && String(origin.featId))])
    return { races, classes, origins, feats, spells, items }
}

const short = (count: number, one: string, many: string) => `Falta${count === 1 ? "" : "m"} ${count} ${count === 1 ? one : many}.`

export function checkSheet(doc: StoredPregen, catalog: CheckCatalog): PregenCheck {
    const sheet = sheetOf(doc)
    const blocks: string[] = []
    const warnings: string[] = []
    const level = Number(sheet.level) || 1
    const items = rowsOf(doc.items)
    const attacks = rowsOf(doc.attacks)
    const skills = (sheet.skills ?? {}) as Partial<Record<SkillName, { proficient?: boolean; expertise?: boolean }>>
    const proficient = (Object.keys(skills) as SkillName[]).filter((skill) => skills[skill]?.proficient)

    const pick = <T,>(field: "race" | "class" | "origin", name: string, from: Map<string, T>): T | null => {
        const id = refOf(sheet, field)
        const found = id ? from.get(id) : undefined
        if (!found) blocks.push(plainText(html(sheet[field])) ? `${name} “${label(sheet[field])}” não está no catálogo.` : `Falta escolher ${name.toLowerCase()}.`)
        return found ?? null
    }
    if (!plainText(html(sheet.name))) blocks.push("Falta o nome.")
    pick("race", "A raça", catalog.races)
    const cls = pick("class", "A classe", catalog.classes)
    const origin = pick("origin", "A origem", catalog.origins)
    if (!Number(sheet.hpMax)) blocks.push("Faltam os pontos de vida.")
    if (!items.length) blocks.push("Falta o equipamento inicial.")
    const strikes = strikesOf(doc, catalog.spells)
    blocks.push(...combatGaps(items, attacks, strikes))

    const feats = featIds(doc)
    for (const feat of feats) if (!catalog.feats.has(feat.id)) blocks.push(`O talento “${feat.name}” não está no catálogo.`)
    const originFeat = origin?.featId ? String(origin.featId) : null
    if (originFeat && catalog.feats.has(originFeat) && !feats.some((feat) => feat.id === originFeat)) blocks.push(`Falta o talento da origem: ${catalog.feats.get(originFeat)!.name}.`)

    const spells = rowsOf(doc.spells)
    for (const row of spells) {
        if (!row.catalogSpellId) warnings.push(`A magia “${label(row.name)}” não vem do catálogo.`)
        else if (!catalog.spells.has(String(row.catalogSpellId))) blocks.push(`A magia “${label(row.name)}” não está no catálogo.`)
        else {
            const spell = catalog.spells.get(String(row.catalogSpellId))!
            const purpose = spellRollPurpose(spell)
            const rolled = hasRoll(attacksFor(attacks, "Magia", row.catalogSpellId, row.name))
            if (purpose === "heal" && rolled) warnings.push(`A magia “${label(row.name)}” cura, mas está nos ataques da ficha: a mesa rola essa linha como dano.`)
            if (spell.baseDice && purpose !== "heal" && purpose !== "self" && !rolled) warnings.push(`A magia “${label(row.name)}” tem dado no catálogo, mas não tem rolagem nos ataques da ficha.`)
        }
    }
    for (const row of items) {
        if (!row.catalogItemId) warnings.push(`O item “${label(row.name)}” não vem do catálogo.`)
        else if (!catalog.items.has(String(row.catalogItemId))) blocks.push(`O item “${label(row.name)}” não está no catálogo.`)
    }

    if (cls) {
        const chosen = refOf(sheet, "subclass")
        const subclass = chosen ? findSubclass(cls, chosen) : null
        const rules = classRules({ race: null, cls, subclass, background: origin, originFeat: null, feats: new Map(), spells: new Map(), items: new Map() }, level)
        if (chosen && !subclass) blocks.push(`A subclasse “${label(sheet.subclass)}” não é de ${cls.name}.`)
        else if (!subclass && cls.subclasses.length && rules.subclassLevel !== null && level >= rules.subclassLevel) blocks.push("Falta escolher a subclasse.")
        if (progressionLimit(cls) < level) warnings.push(`O catálogo descreve ${cls.name} só até o nível ${progressionLimit(cls)}.`)

        const fromOrigin = new Set<string>(origin?.skillProficiencies ?? [])
        const options = classSkillOptions(cls)
        const left = cls.skillCount - proficient.filter((skill) => !fromOrigin.has(skill) && options.includes(skill)).length
        if (left > 0) blocks.push(short(left, "perícia da classe", "perícias da classe"))
        const expertise = rules.expertise - proficient.filter((skill) => skills[skill]?.expertise).length
        if (expertise > 0) blocks.push(short(expertise, "perícia de Especialista", "perícias de Especialista"))

        const known = feats.flatMap((feat) => catalog.feats.get(feat.id) ?? [])
        if (rules.fightingStyle && !known.some((feat) => feat.category === "Estilo de Luta")) blocks.push("Falta o estilo de luta.")
        const taken = known.filter((feat) => String(feat._id) !== originFeat && feat.category !== "Estilo de Luta")
        // O Aumento de Atributo pode ser escolhido mais de uma vez, e a ficha o mostra uma vez só.
        const missing = taken.some((feat) => featAttributeRule(feat).kind === "asi") ? 0 : rules.featSlots.length - taken.length
        if (missing > 0) blocks.push(short(missing, "talento", "talentos"))

        const source = spellSource({ cls, subclass })
        if (rules.spells && source) {
            const own = new Set(source.list.map((spell) => String(spell.id)))
            const listed = spells.flatMap((row) => catalog.spells.get(String(row.catalogSpellId)) ?? []).filter((spell) => !own.size || own.has(String(spell._id)))
            const cantrips = rules.spells.cantrips - listed.filter((spell) => spell.circle === 0).length
            const prepared = rules.spells.prepared - listed.filter((spell) => spell.circle > 0).length
            if (cantrips > 0) blocks.push(short(cantrips, "truque", "truques"))
            if (prepared > 0) blocks.push(short(prepared, "magia preparada", "magias preparadas"))
            const high = listed.filter((spell) => spell.circle > rules.spells!.maxCircle)
            if (high.length) blocks.push(`Acima do ${rules.spells.maxCircle}º círculo, o máximo neste nível: ${high.map((spell) => spell.name).join(", ")}.`)
        }

        const training = (sheet.armorTraining ?? {}) as Record<string, boolean>
        const equipped = items.filter((row) => row.equipped)
        for (const row of equipped) {
            const kind = row.catalogItemType === "escudo" ? "shields" : ({ leve: "light", média: "medium", pesada: "heavy" } as const)[html(row.catalogArmorType) as "leve"]
            if (kind && !training[kind]) warnings.push(`${cls.name} não tem treino com ${label(row.name)}, que está em uso.`)
        }
        const weapons = equipped.filter((row) => row.catalogItemType === "arma").map((row) => label(row.name))
        // O catálogo não marca quais armas são simples ou marciais.
        if (weapons.length && !cls.weaponProficiencies.some((text) => /marciais\s*$/i.test(plainText(text)))) warnings.push(`Confira se ${cls.name} pode usar ${weapons.join(", ")}: o catálogo não diz quais armas são simples ou marciais.`)
    }

    return {
        blocks,
        warnings,
        stats: {
            level,
            hp: Number(sheet.hpMax) || 0,
            armor: computeSheetArmorClass(sheet as unknown as ArmorClassSheet, items as unknown as ArmorClassItem[]),
            ...attackStats(attacks.filter(strikes) as { attackBonus?: string; damageType?: string }[]),
            skills: proficient,
        },
    }
}
