import { isGone } from "../../coherence/context"
import type { Entry } from "../../coherence/types"
import { JOURNAL_ENTRY_KIND_LABELS, JOURNAL_STATUS_LABELS } from "../../journal/constants"
import { mentions } from "../../journal/aliases"
import { isLink, linkRefs, linkShape, rowLink, splitRow, type Fields } from "../../reconcile/patch"
import { loadEntries } from "../coherence/records"
import { catalogNames } from "../journal/catalog"

/** Os códigos com que a IA lê e troca as ligações de um item, quando o mestre pediu um ajuste (DND-143). Ela só escolhe o que está na lista. */
export interface Choices {
    lines: string[]
    /** O valor de uma ligação com códigos no lugar dos ids. */
    hide: (key: string, value: string) => string
    /** De volta. `null`: algo que não estava na lista. */
    show: (key: string, text: string) => string | null
}
const MAX = 80
/** Quem costuma ser fonte, participante ou recompensa vem primeiro. */
const FIRST = ["npc", "location", "item", "character", "faction"]

export async function choicesFor(campaignId: string, fields: readonly Fields[], texts: readonly string[], scenes: readonly { id: string; title: string }[]): Promise<Choices> {
    const refs = fields.flatMap(linkRefs)
    const entries = await loadEntries(campaignId)
    const catalog = await catalogNames(refs.flatMap((ref) => (ref.type === "catalog" ? [ref] : [])))
    const linked = new Set(refs.map((ref) => ref.id))
    const rank = (entry: Entry) => (linked.has(entry.id) ? 0 : texts.some((text) => mentions(text, entry.title)) ? 1 : 2 + (FIRST.indexOf(entry.kind) + 1 || FIRST.length + 1))
    // Quem morreu ou sumiu só aparece se já está ligado.
    const usable = [...entries.values()].filter((entry) => linked.has(entry.id) || !isGone(entry)).map((entry) => ({ entry, at: rank(entry) }))
    const chosen = usable.sort((a, b) => a.at - b.at).slice(0, Math.max(MAX, linked.size)).map((row) => row.entry)
    const rows = [
        ...chosen.map((entry, i) => ({ code: `E${i + 1}`, link: `entry:${entry.id}`, text: `${JOURNAL_ENTRY_KIND_LABELS[entry.kind]} | ${entry.title}${entry.status ? ` | ${JOURNAL_STATUS_LABELS[entry.status]}` : ""}` })),
        ...[...catalog].map(([key, row], i) => ({ code: `K${i + 1}`, link: `catalog:${key}`, text: `Catálogo | ${row.name}` })),
        ...scenes.map((scene, i) => ({ code: `S${i + 1}`, link: `node:${scene.id}`, text: `Cena | ${scene.title}` })),
    ]
    const codes = new Map(rows.map((row) => [row.link, row.code]))
    const links = new Map(rows.map((row) => [row.code, row.link]))
    const hideOne = (link: string) => (link ? (codes.get(link) ?? "?") : "")
    const showOne = (code: string, scene: boolean) => {
        const clean = code.trim().toUpperCase()
        if (!clean) return ""
        const link = links.get(clean)
        return link && link.startsWith("node:") === scene ? link : null
    }
    return {
        lines: rows.map((row) => `${row.code} | ${row.text.replace(/\s+/g, " ")}`),
        hide(key, value) {
            if (linkShape(key) === "records") return value.split(",").filter(Boolean).map(hideOne).join(", ")
            if (linkShape(key) !== "row") return hideOne(value)
            const { link, name } = splitRow(value)
            return `${hideOne(link)} | ${name}`
        },
        show(key, text) {
            if (!isLink(key)) return null
            const shape = linkShape(key)
            if (shape === "records") {
                const all = text.split(",").filter((one) => one.trim()).map((one) => showOne(one, false))
                return all.includes(null) ? null : all.join(",")
            }
            if (shape !== "row") return showOne(text, shape === "scene")
            const at = text.indexOf("|")
            const link = at < 0 ? null : showOne(text.slice(0, at), false)
            return link === null ? null : rowLink(link, text.slice(at + 1).trim())
        },
    }
}
