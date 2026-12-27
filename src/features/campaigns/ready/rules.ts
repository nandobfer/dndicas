import { castStatus, optionalReview } from "../cast/view"
import { issueText } from "../cast/issues"
import type { CastDto, CastMemberDto } from "../cast/dto"
import { encounterScene } from "../encounters/lineup"
import type { EncounterDoc } from "../models/encounters"
import { needsMap } from "../scene-prep/constants"
import type { PlacesDto } from "../scene-prep/dto"
import { summaryOf as placeSummary } from "../scene-prep/view"
import type { SessionPrepDto } from "../session-prep/dto"
import type { PrepContentOf } from "../session-prep/schema"
import type { PrepAlert } from "../session-prep/constants"
import { NOTHING_FOUND, READY_STATES, SCRIPT_KEY, STEP_RESULTS, type ReadyKind, type ReadyLevel, type ReadyState, type StepResult } from "./constants"
import type { ReadyItemDto, ReadyStepDto } from "./dto"

/** Como cada recurso da sessão é lido na conferência (DND-138). Módulo puro: os estados saem das telas que já existem. */

export interface DocumentState {
    empty: boolean
}
export interface DraftState {
    id: string
    /** A planta foi feita e espera o aceite do mestre. */
    phase: "working" | "plan" | "approved" | "art" | "saved" | "failed"
    note: string
    /** A arte falhou depois de o pedido poder ter saído: só outro clique do mestre neste lugar a repete. */
    charged?: true
}
export interface ReadySources {
    prep: SessionPrepDto
    cast: CastDto
    places: PlacesDto
    encounters: ReadonlyMap<string, Pick<EncounterDoc, "sceneId" | "sceneChosen" | "started" | "outcome">>
    /** Cenas da mesa que ainda existem, com o mapa delas. */
    scenes: ReadonlySet<string>
    /** O que o roteiro diz do lugar de cada cena, como a descrição do mapa o lê. */
    grounds: ReadonlyMap<string, string>
    documents: ReadonlyMap<string, DocumentState>
    /** Rascunho do Battlemaps que "Preparar tudo" abriu para a cena. */
    drafts: ReadonlyMap<string, DraftState>
    hash: (value: unknown) => string
}
/** O aceite do mestre, ou a primeira vez em que o recurso apareceu pronto (`auto`). */
export interface Mark {
    stamp: string
    auto: boolean
}
type Base = Omit<ReadyItemDto, "canCheck" | "canPrepare" | "causes" | "optional" | "out"> & {
    causes?: string[]
    /** O que o mestre pode rever se quiser. Some quando ele já conferiu esta versão. */
    optional?: string | null
    prepare?: boolean
}

/** Sem as referências: ligar um registro não muda o que o roteiro pede. */
const encounterText = ({ ref: _ref, participants, ...content }: PrepContentOf<"encounter">) => ({ ...content, participants: participants.map(({ name, count, role }) => ({ name, count, role })) })

function castBase(member: CastMemberDto, sources: ReadySources): Base {
    const { prep, hash } = sources
    const asked = member.places.map((place) => {
        const content = prep.blocks.find((block) => block.id === place.blockId)?.content
        if (content?.kind === "npc") return { ...content, ref: null }
        if (content?.kind !== "encounter") return null
        const row = content.participants.find((other) => other.id === place.rowId)
        return row ? { name: row.name, count: row.count, role: row.role } : null
    })
    const status = castStatus(member)
    const state = ({ choice: "decide", decide: "decide", working: "running", failed: "failed", todo: "missing", ready: "ready", gone: "ready" } as const)[status]
    const detail = {
        choice: member.doubt ? "Escolha quem é ou de onde vem a ficha." : "Escolha de onde vem a ficha.",
        decide: member.issues.map(issueText).join(" "),
        working: "Preparando a ficha.",
        failed: member.sheet.failure ?? member.image.failure ?? "A preparação falhou.",
        todo: "Ainda sem ficha.",
        ready: "Ficha pronta.",
        gone: "",
    }[status]
    const sceneIds = [...new Set(member.places.flatMap((place) => place.sceneId ?? []))]
    const optional = !optionalReview(member) ? null : member.warnings.length ? `A ficha tem ${member.warnings.length === 1 ? "uma observação" : `${member.warnings.length} observações`}.` : member.review ? "A IA escreveu a ficha." : "Há uma sugestão para esta ficha."
    return { key: `cast:${member.id}`, kind: "cast", name: member.name, sceneIds, state, detail, optional, stamp: hash(asked), prepare: ["failed", "todo"].includes(status) || (status === "decide" && member.fix.available), target: member.id, draft: null }
}

function placeBase(place: PlacesDto["places"][number], sources: ReadySources): Base {
    const { drafts, grounds } = sources
    const summary = placeSummary(place)
    const draft = place.linked ? undefined : drafts.get(place.id)
    const base = { key: `place:${place.id}`, kind: "place" as const, name: place.title, sceneIds: [place.id], stamp: grounds.get(place.id) ?? "", target: place.id, draft: draft?.id ?? null }
    if (place.sceneId && !place.linked) return { ...base, state: "missing", detail: "A cena da mesa ligada foi excluída.", prepare: true }
    if (summary.state === "ready") return { ...base, state: "ready", detail: summary.text }
    if (summary.state === "queued") return { ...base, state: "running", detail: summary.text }
    if (summary.state === "failed") return { ...base, state: "failed", detail: summary.text, prepare: true }
    const origin = place.run?.origin
    const empty = !place.run || (origin?.state !== "queued" && !origin?.candidates.length && !place.run.source)
    if (empty && draft)
        return {
            ...base,
            ...({
                working: { state: "running", detail: draft.note },
                failed: { state: "failed", detail: draft.note, prepare: true },
                plan: { state: "decide", detail: "A planta do mapa está pronta. Aprove-a para gerar a arte." },
                approved: { state: "missing", detail: "Planta aprovada, ainda sem a arte.", prepare: true },
                art: { state: "decide", detail: "A arte do mapa está pronta. Confira e salve o mapa." },
                saved: { state: "missing", detail: "Mapa salvo. Escolha-o como imagem deste lugar.", prepare: true },
            } as const)[draft.phase],
        }
    if (empty) return { ...base, state: "missing", detail: place.run ? "Nenhuma imagem encontrada." : "Mapa ou imagem ainda não preparado.", prepare: true }
    // Escolher a imagem, calibrar a grade e dizer o que os jogadores veem são decisões dele.
    return { ...base, state: "decide", detail: `${summary.text}.` }
}

function encounterBase(block: SessionPrepDto["blocks"][number], content: PrepContentOf<"encounter">, sources: ReadySources): Base {
    const plan = sources.encounters.get(block.id)
    const base = { key: `encounter:${block.id}`, kind: "encounter" as const, name: content.title || "Encontro", sceneIds: block.sceneId ? [block.sceneId] : [], stamp: sources.hash(encounterText(content)), target: block.id, draft: null }
    if (plan?.outcome || plan?.started) return { ...base, state: "ready", detail: plan.outcome ? "O encontro já aconteceu." : "O encontro já começou." }
    const waiting = sources.cast.members.filter((member) => member.listed && member.places.some((place) => place.blockId === block.id) && !member.sheets.some((sheet) => sheet.state === "ready"))
    if (waiting.length) return { ...base, state: "blocked", causes: waiting.map((member) => `cast:${member.id}`), detail: `Falta a ficha de ${waiting.length > 2 ? `${waiting.length} participantes` : waiting.map((member) => member.name).join(" e ")}.` }
    if (content.type !== "combat") return { ...base, state: "ready", detail: "Participantes prontos." }
    if (!content.participants.length) return { ...base, state: "missing", detail: "O roteiro não diz quem está no combate." }
    const place = sources.places.places.find((row) => row.id === block.sceneId)
    const sceneId = encounterScene(plan ?? null, place?.sceneId ?? null)
    if (sceneId && sources.scenes.has(sceneId)) return { ...base, state: "ready", detail: "Participantes e mapa prontos.", optional: "Reveja a dificuldade e as posições." }
    // Iniciar o encontro exige uma cena da mesa (`requireLive`), mesmo num lugar que o mestre marcou como sem mapa: só ele diz qual.
    if (!sceneId && place?.run?.kind && !needsMap(place.run.kind)) return { ...base, state: "decide", detail: "O lugar não usa mapa, mas o combate precisa de uma cena da mesa. Escolha uma." }
    // Sem cena por escolha dele, ou com outra que não é a do lugar: só ele resolve, e aqui mesmo.
    if (!place || plan?.sceneChosen || sceneId !== (place.sceneId ?? null)) return { ...base, state: "decide", detail: sceneId ? "A cena da mesa deste encontro, ou o mapa dela, não existe mais. Escolha outra." : "Escolha a cena da mesa em que ele acontece." }
    return { ...base, state: "blocked", causes: [`place:${place.id}`], detail: `Falta o mapa de “${place.title}”.` }
}

function documentBases(block: SessionPrepDto["blocks"][number], content: PrepContentOf<"reward">, sources: ReadySources): Base[] {
    return content.items.flatMap((item): Base[] => {
        if (item.type !== "document") return []
        const entry = item.ref?.type === "entry" ? item.ref.id : null
        const known = entry ? sources.documents.get(entry) : undefined
        const base = { key: `document:${block.id}:${item.id}`, kind: "document" as const, name: item.name, sceneIds: block.sceneId ? [block.sceneId] : [], stamp: sources.hash([item.name, content.text]), target: known ? entry : null, draft: null }
        if (!known) return [{ ...base, state: "missing", detail: entry ? "O documento foi excluído do diário." : "Ainda não foi escrito.", prepare: !entry }]
        if (known.empty) return [{ ...base, state: "missing", detail: "O documento está em branco." }]
        return [{ ...base, state: "ready", detail: "Escrito. Continua privado até você revelar.", optional: "Reveja o que os jogadores vão ler." }]
    })
}

/** Avisos que deixam um trecho sem uso na mesa. Uma pista com um caminho só ainda funciona. */
const BLOCKING: ReadonlySet<PrepAlert> = new Set(["reference", "ambiguous", "scene"])
const passages = (count: number, one: string, many: string) => (count === 1 ? `Um trecho ${one}.` : `${count} trechos ${many}.`)

function scriptBase({ prep, hash }: ReadySources): Base {
    const { run, blocks, session } = prep
    const base = { key: SCRIPT_KEY, kind: "script" as const, name: "Roteiro da sessão", sceneIds: [], stamp: hash([session.title, session.summary]), target: null, draft: null }
    if (run?.state === "running") return { ...base, state: "running", detail: "Preparando o roteiro." }
    if (run?.state === "failed") return { ...base, state: "failed", detail: run.failure ?? "A preparação parou.", prepare: true }
    if (!blocks.length) return { ...base, state: "missing", detail: "A sessão ainda não tem roteiro.", prepare: true }
    const broken = blocks.filter((block) => block.alerts.some((alert) => BLOCKING.has(alert))).length
    if (broken) return { ...base, state: "decide", detail: passages(broken, "cita algo que não foi reconhecido", "citam algo que não foi reconhecido") }
    const notes = blocks.filter((block) => block.alerts.length || block.suggestion).length
    return { ...base, state: "ready", detail: "Roteiro escrito.", optional: notes ? passages(notes, "tem aviso ou sugestão", "têm aviso ou sugestão") : run && !run.manual ? "A IA escreveu o roteiro." : null }
}

/** O estado final, já com o que o mestre conferiu. */
export function settle({ causes = [], optional = null, prepare, ...item }: Base, mark: Mark | undefined, canEdit: boolean): Omit<ReadyItemDto, "out"> {
    const done = { ...item, causes, optional: null, canPrepare: canEdit && !!prepare, canCheck: false }
    if (item.state !== "ready") return done
    if (mark && mark.stamp !== item.stamp) return { ...done, state: "adjust", detail: "O roteiro mudou depois que isto ficou pronto. Nada foi refeito.", canCheck: canEdit }
    return { ...done, optional: mark && !mark.auto ? null : optional }
}

export function readyItems(sources: ReadySources, marks: ReadonlyMap<string, Mark>): ReadyItemDto[] {
    const { prep, cast, places } = sources
    const skipped = new Set(prep.route?.scenes.flatMap((scene) => (scene.out ? [scene.id] : [])))
    const played = new Set(prep.scenes.filter((scene) => scene.played).map((scene) => scene.id))
    const passage = new Set(prep.blocks.flatMap(({ content, sceneId }) => (sceneId && content.kind === "pace" && content.type === "transition" ? [sceneId] : [])))
    const bases = [
        scriptBase(sources),
        // Uma passagem não pede mapa, a não ser que alguém já tenha começado um.
        ...places.places.filter((place) => !passage.has(place.id) || place.run || place.linked).map((place) => placeBase(place, sources)),
        ...cast.members.filter((member) => member.listed).map((member) => castBase(member, sources)),
        ...prep.blocks.flatMap((block) => (block.content.kind === "encounter" ? [encounterBase(block, block.content, sources)] : block.content.kind === "reward" ? documentBases(block, block.content, sources) : [])),
    ]
    // O que só aparece em cenas já jogadas não precisa mais ficar pronto.
    const items = bases.filter((item) => !item.sceneIds.length || item.sceneIds.some((id) => !played.has(id))).map((item) => ({ ...settle(item, marks.get(item.key), prep.canEdit), out: item.sceneIds.length > 0 && item.sceneIds.every((id) => skipped.has(id) || played.has(id)) }))
    const open = new Set(items.filter((item) => item.state !== "ready").map((item) => item.key))
    return items.map((item) => {
        if (item.state !== "blocked") return item
        const causes = item.causes.filter((key) => open.has(key))
        // Nada na lista resolveria: a pendência é dele mesmo.
        return causes.length ? { ...item, causes } : { ...item, causes, state: "decide" }
    })
}

/** Prontos que ainda não têm marca: a primeira leitura guarda de que roteiro eles saíram. */
export const unmarked = (items: readonly ReadyItemDto[], marks: ReadonlyMap<string, Mark>) => items.filter((item) => item.state === "ready" && !marks.has(item.key))

export const countStates = (items: readonly ReadyItemDto[]) => READY_STATES.map((state) => ({ state, count: items.filter((item) => !item.out && item.state === state).length })).filter((row) => row.count > 0)
export const pendingOf = (items: readonly ReadyItemDto[]) => items.filter((item) => !item.out && item.state !== "ready")

type Counted = Pick<ReadyItemDto, "kind" | "state"> & { count?: number }
export interface ReadySummary {
    /** O que pede uma ação, por tipo. */
    open: { kind: ReadyKind; count: number }[]
    /** Total de `open`. */
    solve: number
    /** Só esperam os outros: resolvem-se com eles. */
    blocked: number
    running: number
    /** Nada impede de jogar. */
    ready: boolean
}
/** A conta única da Conferência, da one-shot e dos avisos: causa e efeito nunca se somam. */
export function summaryOf(rows: readonly Counted[]): ReadySummary {
    const open = new Map<ReadyKind, number>()
    const total = { blocked: 0, running: 0 }
    for (const { kind, state, count = 1 } of rows) {
        if (state === "blocked" || state === "running") total[state] += count
        else if (state !== "ready") open.set(kind, (open.get(kind) ?? 0) + count)
    }
    const solve = [...open.values()].reduce((sum, count) => sum + count, 0)
    return { open: [...open].map(([kind, count]) => ({ kind, count })), solve, ...total, ready: !solve && !total.blocked && !total.running }
}
const NOUNS: Record<ReadyKind, readonly [string, string]> = { script: ["roteiro", "roteiros"], cast: ["ficha", "fichas"], place: ["mapa ou cena", "mapas ou cenas"], document: ["documento", "documentos"], encounter: ["encontro", "encontros"] }
export const countText = (kind: ReadyKind, count: number) => `${count} ${NOUNS[kind][count === 1 ? 0 : 1]}`
/** "9 mapas ou cenas e 3 fichas para resolver · 9 itens esperam por eles". Vazio: nada pendente. */
export function summaryText({ open, solve, blocked, running }: ReadySummary): string {
    const names = open.map(({ kind, count }) => countText(kind, count))
    const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} e ${names.at(-1)}` : names[0]
    return [list && `${list} para resolver`, blocked && `${blocked} ${blocked === 1 ? "item espera" : "itens esperam"} ${solve || running ? "por isso" : "outros"}`, running && `${running} em preparo`].filter(Boolean).join(" · ")
}

/** Lugares sem nada, que o nível Completo pode desenhar. Com rascunho aberto, a arte já pode ter sido cobrada. */
export const drawable = (items: readonly ReadyItemDto[]) => items.filter((item) => !item.out && item.kind === "place" && item.state === "missing" && item.canPrepare && !item.draft)

/** O que uma etapa deixou. As rodadas de antes da DND-181 só dizem o estado e o motivo. */
export function resultOf({ key, state, note, result }: Pick<ReadyStepDto, "key" | "state" | "note"> & { result?: StepResult | null }, level: ReadyLevel): StepResult | null {
    if (state !== "done" && state !== "skipped" && state !== "failed") return null
    if (result) return result
    if (state === "failed") return "failed"
    if (state === "skipped") return note === NOTHING_FOUND ? "none" : "skipped"
    return key.startsWith("place:") && level !== "full" ? "reused" : "made"
}
/** O resultado de cada etapa que já terminou, pela chave dela. */
export const stepResults = ({ steps, level }: { steps: readonly (Pick<ReadyStepDto, "key" | "state" | "note"> & { result?: StepResult | null })[]; level: ReadyLevel }): Record<string, StepResult> =>
    Object.fromEntries(
        steps.flatMap((step) => {
            const result = resultOf(step, level)
            return result ? [[step.key, result] as const] : []
        }),
    )
const RESULT_NOUNS: Record<StepResult, readonly [string, string]> = { made: ["feito", "feitos"], reused: ["reutilizado", "reutilizados"], none: ["sem resultado", "sem resultado"], skipped: ["ficou de fora", "ficaram de fora"], failed: ["falha", "falhas"] }
/** "17 reutilizados · 9 sem resultado": o que uma rodada deixou, e não só que ela acabou. */
export const resultsText = (results: readonly StepResult[]) =>
    STEP_RESULTS.flatMap((result) => {
        const count = results.filter((other) => other === result).length
        return count ? [`${count} ${RESULT_NOUNS[result][count === 1 ? 0 : 1]}`] : []
    }).join(" · ")
export const inScenes = (item: Pick<ReadyItemDto, "sceneIds">, scenes: readonly string[] | null) => !scenes || !item.sceneIds.length || item.sceneIds.some((id) => scenes.includes(id))

/** O que está fora do caminho em uso só é preparado quando o mestre pede por ele ou pela cena dele. */
export const asked = (item: Pick<ReadyItemDto, "key" | "sceneIds" | "out">, { scenes, only }: { scenes: readonly string[] | null; only?: readonly string[] }) => inScenes(item, scenes) && (!only || only.includes(item.key)) && (!item.out || !!only || !!scenes)

const LEVEL_KINDS: Record<ReadyLevel, ReadonlySet<ReadyItemDto["kind"]>> = {
    narrative: new Set(["script", "cast", "document"]),
    reuse: new Set(["script", "cast", "document", "place"]),
    full: new Set(["script", "cast", "document", "place"]),
}
/** O que uma rodada vai pedir. O que está pronto, em revisão ou à espera de uma escolha não entra: nada aprovado é refeito. */
export function wanted(items: readonly ReadyItemDto[], scope: { level: ReadyLevel; scenes: readonly string[] | null; only?: readonly string[] }): ReadyItemDto[] {
    return items.filter((item) => item.canPrepare && LEVEL_KINDS[scope.level].has(item.kind) && asked(item, scope))
}
export const isAttention = (state: ReadyState) => state !== "ready" && state !== "running"
