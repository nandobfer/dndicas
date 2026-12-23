import { nameKey } from "../journal/aliases"
import { verifyQuote, type Passage } from "../structure/provenance"
import type { CastSheetOutput } from "./schema"
import { sameValue } from "./merge"
import type { CastTrace } from "./types"

/** De onde saiu cada parte da ficha. A IA diz o que cita; quem decide é a conferência com a fonte e com a ficha de base. Módulo puro. */

const SCALARS = ["description", "type", "size", "alignment", "armorClass", "hitPointsFormula", "speed", "flySpeed", "swimSpeed", "climbSpeed", "attributes", "savingThrows", "skills", "senses", "languages", "challengeRating", "damageVulnerabilities", "damageResistances", "damageImmunities", "conditionImmunities"] as const
const LISTS = ["traits", "actions", "bonusActions", "reactions", "legendaryActions", "lairActions", "regionalEffects"] as const
const empty = (value: unknown) => value === undefined || value === null || value === "" || (typeof value === "object" && !Object.keys(value).length)

export function traceSheet(sheet: Record<string, unknown>, origins: CastSheetOutput["origins"], passages: ReadonlyMap<string, Passage>, base: Record<string, unknown> | null): CastTrace[] {
    const claimed = (field: string, label: string | null) =>
        origins
            .filter((row) => row.field === field && (label === null || (row.label && nameKey(row.label) === nameKey(label))))
            .map((row) => verifyQuote(passages.get(row.from.trim().toUpperCase()), row.quote))
            .filter((fact) => fact.origin !== "ai")
    const row = (field: string, label: string | null, inherited: boolean): CastTrace => {
        if (inherited) return { field, label, origin: "catalog", sources: [] }
        const facts = claimed(field, label)
        const best = facts.find((fact) => fact.origin === "material") ?? facts[0]
        return { field, label, origin: best?.origin === "material" ? "material" : best?.origin === "master" ? "master" : "ai", sources: best?.sources ?? [] }
    }
    const items = (from: Record<string, unknown> | null, field: string) => (Array.isArray(from?.[field]) ? (from[field] as { label?: unknown }[]) : [])
    return [
        ...SCALARS.filter((field) => !empty(sheet[field])).map((field) => row(field, null, base !== null && sameValue(base[field], sheet[field]))),
        ...LISTS.flatMap((field) =>
            items(sheet, field).map((item) => row(field, String(item.label ?? ""), items(base, field).some((other) => sameValue(other, item)))),
        ),
    ]
}
