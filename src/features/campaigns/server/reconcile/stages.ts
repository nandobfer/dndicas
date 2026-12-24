import { HOLD_LABELS, type ReconcileAction } from "../../reconcile/constants"
import { hideLinks, showLinks } from "../../reconcile/links"
import { fieldLabels, isLink, readFields, subjectLabel, textsIn, usable, type Fields } from "../../reconcile/patch"
import { adaptOutput, type AdaptRow } from "../../reconcile/schema"
import type { CauseInfo, Target } from "../../reconcile/types"
import { planTree } from "../../plan/tree"
import { withoutJournalLinks } from "../journal/markdown"
import { isAsked, type View } from "./board"
import { choicesFor } from "./choices"
import { asks, type ReconcileJob } from "./job"
import { adaptInstructions, adaptPrompt, anotherInstructions, type AdaptRequest } from "./prompts"
import type { ReconcileSource } from "./source"

/** Propostas de um lugar por vez (DND-134). Nada é gravado aqui, e o que a IA citar fora da lista é descartado. */
export interface Proposal {
    view: View
    action: ReconcileAction
    fields: Fields
    reason: string
    evidence: string[]
}

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)
const plain = (text: string, max: number) => cut(withoutJournalLinks(text).replace(/\s+/g, " ").trim(), max)
/** Itens por pedido: mais que isto, a resposta corre o risco de vir cortada. */
export const PER_CALL = 16

const textOf = (target: Target) => plain(Object.entries(textsIn(readFields(target.subject))).flatMap(([key, text]) => (key === "title" || !text ? [] : [text])).join(" "), 400)

export async function proposeFor(job: ReconcileJob, state: ReconcileSource, placeId: string, views: readonly View[], another?: { guidance: string }): Promise<Proposal[]> {
    const tree = planTree(state.board.content)
    const place = tree.byId.get(placeId)!
    const chapter = place.kind === "session" ? tree.byId.get(place.parentId ?? "") : undefined
    const marks = [...new Set(views.flatMap((view) => view.pending.map((cause) => cause.mark)))]
    const causes = marks.map((mark, i) => ({ code: `C${i + 1}`, info: state.affects.info.get(mark)! }))
    const codeOf = new Map(causes.map((row) => [row.info.mark, row.code]))
    // As ligações só entram para quem o mestre pediu um ajuste: o que aconteceu continua pedindo só texto.
    const now = new Map(views.map((view) => [view, isAsked(view) ? view.now : textsIn(view.now)]))
    const wanted = causes.flatMap(({ info }) => (info.request ? [info.request.text] : []))
    const choices = wanted.length ? await choicesFor(job.doc._id, [...now.values()], wanted, place.kind === "session" ? tree.sequence.filter((node) => node.kind === "scene" && node.parentId === place.id) : []) : null
    const asked = views.map((view, i) => {
        const known: string[] = []
        const labels = fieldLabels(view.target.subject)
        const keys = Object.keys(now.get(view)!)
        const hidden = (fields: Fields) => Object.entries(fields).map(([key, text]) => ({ field: String(keys.indexOf(key) + 1), text: isLink(key) ? (choices?.hide(key, text) ?? "") : hideLinks(text, known) }))
        const fields = hidden(now.get(view)!).map((row, at) => ({ field: row.field, label: labels[keys[at]!]!, text: row.text }))
        const earlier = another && view.item ? [...view.item.earlier, view.item.fields].map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => keys.includes(key)))).filter((row) => Object.keys(row).length).map(hidden) : undefined
        return { code: `T${i + 1}`, view, known, keys, fields, earlier }
    })
    const mine = new Set(views.map((view) => view.target.id))
    const near = [...state.targets.values()].filter((target) => target.placeId === placeId && !mine.has(target.id))
    const line = (info: CauseInfo) => ({ title: info.title, cause: info.cause, effect: info.effect, facts: info.facts.map((fact) => `${fact.night} | ${fact.title} | ${plain(fact.text, 500)}`) })
    const request: AdaptRequest = {
        place: [`${place.kind === "session" ? "Sessão" : "Capítulo"} “${place.title}”`, plain(place.summary, 600), chapter && `No capítulo “${chapter.title}”: ${plain(chapter.summary, 600)}`].filter(Boolean).join(". "),
        causes: causes.flatMap(({ code, info }) => (info.request ? [] : [{ code, ...line(info) }])),
        requests: causes.flatMap(({ code, info }) => (info.request ? [{ code, text: info.request.text }] : [])),
        choices: choices?.lines ?? [],
        fixed: near.filter((target) => target.hold).map((target) => ({ kind: subjectLabel(target.subject), title: target.title, why: HOLD_LABELS[target.hold!], text: textOf(target) })),
        around: near.filter((target) => !target.hold).map((target) => ({ kind: subjectLabel(target.subject), title: target.title, text: cut(textOf(target), 160) })),
        items: asked.map(({ code, view, fields, earlier }) => ({
            item: code,
            kind: subjectLabel(view.target.subject),
            place: view.target.scene && view.target.scene.id !== view.target.id ? `Cena “${view.target.scene.title}”` : place.title,
            causes: view.pending.map((cause) => ({ code: codeOf.get(cause.mark)!, how: cause.how })),
            canArchive: view.target.archivable,
            fields,
            ...(earlier ? { earlier } : {}),
        })),
        ...(another?.guidance ? { guidance: another.guidance } : {}),
    }
    const own = job.settings.structurer.instructions
    const asking = request.requests.length > 0
    const { items } = await asks(job)(another ? "reconcile-another" : "reconcile-adapt", adaptOutput, { instructions: another ? anotherInstructions(own, asking) : adaptInstructions(own, asking), prompt: adaptPrompt(request) })
    const rows = new Map<string, AdaptRow>()
    for (const row of items) if (!rows.has(row.item.trim().toUpperCase())) rows.set(row.item.trim().toUpperCase(), row)

    const read = asked.map(({ code, view, known, keys, fields: sent }): Proposal => {
        const nothing: Proposal = { view, action: "none", fields: {}, reason: "", evidence: [] }
        const row = rows.get(code)
        if (!row) return nothing
        const cited = new Set(row.causes.map((value) => value.trim().toUpperCase()))
        const evidence = view.pending.flatMap((cause) => (cited.has(codeOf.get(cause.mark)!) ? [cause.mark] : []))
        const said = { view, reason: row.why, evidence }
        if (row.action === "keep") return { ...said, action: "keep", fields: {} }
        // Mudar ou arquivar sem dizer que acontecimento justifica não é uma proposta.
        if (!evidence.length) return nothing
        if (row.action === "archive") return view.target.archivable ? { ...said, action: "archive", fields: {} } : nothing
        const proposed: Fields = {}
        for (const { field, text } of row.fields) {
            const at = Number(field) - 1
            const key = keys[at]
            if (!key) continue
            if (!isLink(key)) proposed[key] = showLinks(text, known).trim()
            else if (text.trim() !== sent[at]!.text.trim()) {
                const link = choices?.show(key, text) ?? null
                // Sem a ligação, o texto diria uma coisa e o item continuaria apontando para outra.
                if (link === null) return nothing
                proposed[key] = link
            }
        }
        const fields = usable(view.target.subject, proposed)
        return fields && Object.keys(fields).length ? { ...said, action: "adapt", fields } : nothing
    })
    // Uma cena arquivada leva o que está nela: os trechos não têm ajuste próprio.
    const archived = new Map(read.flatMap((row) => (row.action === "archive" && row.view.target.kind === "node" ? [[row.view.target.id, row] as const] : [])))
    return read.map((row) => {
        const scene = row.view.target.scene && row.view.target.scene.id !== row.view.target.id ? archived.get(row.view.target.scene.id) : undefined
        return scene ? { ...row, action: "keep", fields: {}, reason: "A proposta é arquivar a cena inteira, e este trecho vai junto com ela.", evidence: scene.evidence } : row
    })
}
