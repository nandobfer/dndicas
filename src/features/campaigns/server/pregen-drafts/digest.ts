import { ABILITY_KEYS } from "@/features/maddox/interview-scores"
import { MADDOX_ABILITY_LABELS } from "@/features/maddox/check-modifier"
import { computeSheetArmorClass, type ArmorClassItem, type ArmorClassSheet } from "@/features/character-sheets/utils/armor-class"
import { parseMentionsFromHtml } from "@/features/character-sheets/utils/sheet-rules"
import { diceText } from "../../pregens/balance"
import type { PregenConcept } from "../../pregens/types"
import { plainText } from "./context"
import type { StoredPregen } from "./marks"

type Row = Record<string, unknown>
const text = (value: unknown) => plainText(String(value ?? ""))
/** Nomes citados num campo da ficha, ou o texto dele quando o mestre escreveu à mão. */
const named = (value: unknown) => parseMentionsFromHtml(String(value ?? "")).map((mention) => mention.label).join(", ") || text(value)

/** Quem o personagem é agora: o que a IA decidiu, com o que o mestre mudou na ficha e no bloco público. */
export function currentConcept(concept: PregenConcept, { sheet, brief }: StoredPregen): PregenConcept {
    const row = sheet as unknown as Row
    const { concept: line, role, hook, relations } = brief?.public ?? {}
    const ref = (key: "race" | "class" | "origin") => ({ ...concept[key], name: named(row[key]) || concept[key].name })
    return { ...concept, name: text(row.name) || concept.name, race: ref("race"), class: ref("class"), origin: ref("origin"), concept: line || concept.concept, role: role ?? concept.role, hook: hook || concept.hook, relations: relations ?? concept.relations }
}

/** O que a ficha gravada diz agora, com o que o mestre mudou (DND-170). É o que as etapas de texto leem. */
export function sheetDigest(doc: StoredPregen): string {
    const sheet = doc.sheet as unknown as Row
    const rows = (list: unknown) => [...((list as Row[] | undefined) ?? [])]
    const skills = Object.entries((sheet.skills ?? {}) as Record<string, { proficient?: boolean; expertise?: boolean }>).flatMap(([name, skill]) => (skill?.proficient ? [skill.expertise ? `${name} (especialista)` : name] : []))
    const slots = Object.entries((sheet.spellSlots ?? {}) as Record<string, { total?: number }>).flatMap(([circle, slot]) => (slot?.total ? [`${circle}º: ${slot.total}`] : []))
    const items = rows(doc.items)
    const line = (label: string, value: unknown) => (value ? [`${label}: ${value}`] : [])
    return [
        ...line("Raça", named(sheet.race)),
        ...line("Classe", named(sheet.class)),
        ...line("Subclasse", named(sheet.subclass)),
        ...line("Origem", named(sheet.origin)),
        ...line("Nível", sheet.level),
        ...line("Atributos", ABILITY_KEYS.map((key) => `${MADDOX_ABILITY_LABELS[key]} ${sheet[key]}`).join(", ")),
        ...line("Pontos de vida", sheet.hpMax),
        ...line("Classe de Armadura", computeSheetArmorClass(sheet as unknown as ArmorClassSheet, items as unknown as ArmorClassItem[])),
        ...line("Perícias", skills.join(", ")),
        ...line("Características da classe", named(sheet.classFeatures)),
        ...line("Características da raça", named(sheet.speciesTraits)),
        ...line("Talentos", [named(sheet.featuresNotes), ...rows(doc.feats).map((row) => named(row.name))].filter(Boolean).join(", ")),
        ...line("Outras características", rows(doc.traits).map((row) => named(row.name)).filter(Boolean).join(", ")),
        ...line("Recursos", rows(sheet.resourceCharges).map((row) => named(row.name)).filter(Boolean).join(", ")),
        ...line("Magias", rows(doc.spells).map((row) => `${named(row.name)} (${row.circle ? `${row.circle}º círculo` : "truque"})`).join(", ")),
        ...line("Espaços de magia", slots.join(", ")),
        ...line("Equipamento", items.map((row) => `${named(row.name)}${Number(row.quantity) > 1 ? ` x${row.quantity}` : ""}${row.equipped ? " (em uso)" : ""}`).join(", ")),
        ...line("Ataques", rows(doc.attacks).map((row) => [named(row.name), text(row.attackBonus), diceText(row.damageType as string)].filter(Boolean).join(" ")).join("; ")),
    ].join("\n")
}
