import { castStatus } from "../cast/view"
import type { CastDto, CastMemberDto } from "../cast/dto"
import type { EncounterDoc } from "../models/encounters"
import type { PlacesDto } from "../scene-prep/dto"
import { nextTab, summaryOf } from "../scene-prep/view"
import type { SessionPrepDto } from "../session-prep/dto"
import type { PrepContentOf } from "../session-prep/schema"
import { READY_STATES, SCRIPT_KEY, type ReadyLevel, type ReadyState } from "./constants"
import type { ReadyItemDto } from "./dto"

/** Como cada recurso da sessão é lido na conferência (DND-138). Módulo puro: os estados saem das telas que já existem. */

export interface DocumentState {
    /** Impressão do rascunho da entrada. */
    stamp: string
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
    encounters: ReadonlyMap<string, Pick<EncounterDoc, "sceneId" | "started" | "outcome">>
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
type Base = Omit<ReadyItemDto, "canCheck" | "canPrepare" | "detail" | "out"> & {
    detail?: string
    /** Foi escrito pela IA ou vai aos jogadores: "Pronto" só com o aceite. */
    accept?: string
    /** O aceite vale aqui mesmo com o recurso em "Aguardando conferência". */
    approve?: boolean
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
    const state = ({ choice: "blocked", working: "running", failed: "failed", todo: "missing", review: "review", ready: "ready", gone: "ready" } as const)[status]
    const detail = {
        choice: member.doubt ? "Escolha quem é ou de onde vem a ficha." : "Escolha de onde vem a ficha.",
        working: "Preparando a ficha.",
        failed: member.sheet.failure ?? member.image.failure ?? "A preparação falhou.",
        todo: "Ainda sem ficha.",
        review: "A IA escreveu a ficha. Confira.",
        ready: "Ficha pronta.",
        gone: "",
    }[status]
    const sceneIds = [...new Set(member.places.flatMap((place) => place.sceneId ?? []))]
    return { key: `cast:${member.id}`, kind: "cast", name: member.name, sceneIds, state, detail, stamp: hash(asked), approve: status === "review", prepare: ["failed", "todo"].includes(status), target: member.id, draft: null }
}

function placeBase(place: PlacesDto["places"][number], sources: ReadySources): Base {
    const { drafts, grounds } = sources
    const summary = summaryOf(place)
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
                plan: { state: "review", detail: "A planta do mapa está pronta. Aprove-a para gerar a arte." },
                approved: { state: "blocked", detail: "Planta aprovada, ainda sem a arte.", prepare: true },
                art: { state: "review", detail: "A arte do mapa está pronta. Confira e salve o mapa." },
                saved: { state: "blocked", detail: "Mapa salvo. Escolha-o como imagem deste lugar.", prepare: true },
            } as const)[draft.phase],
        }
    if (empty) return { ...base, state: "missing", detail: place.run ? "Nenhuma imagem encontrada." : "Mapa ou imagem ainda não preparado.", prepare: true }
    const tab = nextTab(place)
    return { ...base, state: tab === "review" || tab === "check" ? "review" : "blocked", detail: `${summary.text}.` }
}

function encounterBase(block: SessionPrepDto["blocks"][number], content: PrepContentOf<"encounter">, sources: ReadySources): Base {
    const plan = sources.encounters.get(block.id)
    const base = { key: `encounter:${block.id}`, kind: "encounter" as const, name: content.title || "Encontro", sceneIds: block.sceneId ? [block.sceneId] : [], stamp: sources.hash(encounterText(content)), target: block.id, draft: null }
    if (plan?.outcome || plan?.started) return { ...base, state: "ready", detail: plan.outcome ? "O encontro já aconteceu." : "O encontro já começou." }
    const waiting = sources.cast.members.filter((member) => member.listed && member.places.some((place) => place.blockId === block.id) && !member.sheets.some((sheet) => sheet.state === "ready"))
    if (waiting.length) return { ...base, state: "blocked", detail: `Falta a ficha de ${waiting.length > 2 ? `${waiting.length} participantes` : waiting.map((member) => member.name).join(" e ")}.` }
    if (content.type !== "combat") return { ...base, state: "ready", detail: "Participantes prontos." }
    if (!content.participants.length) return { ...base, state: "missing", detail: "O roteiro não diz quem está no combate." }
    const place = sources.places.places.find((row) => row.id === block.sceneId)
    // O que o encontro guardou vale mais que a cena do roteiro, como na tela dele.
    const sceneId = plan ? plan.sceneId : place?.sceneId
    if (!sceneId) return { ...base, state: "blocked", detail: "Falta a cena da mesa em que ele acontece." }
    if (!sources.scenes.has(sceneId)) return { ...base, state: "blocked", detail: "A cena da mesa deste encontro, ou o mapa dela, não existe mais. Escolha outra." }
    return { ...base, state: "ready", detail: "Conferido.", accept: "Confira criaturas, dificuldade e posições." }
}

function documentBases(block: SessionPrepDto["blocks"][number], content: PrepContentOf<"reward">, sources: ReadySources): Base[] {
    return content.items.flatMap((item): Base[] => {
        if (item.type !== "document") return []
        const entry = item.ref?.type === "entry" ? item.ref.id : null
        const known = entry ? sources.documents.get(entry) : undefined
        const base = { key: `document:${block.id}:${item.id}`, kind: "document" as const, name: item.name, sceneIds: block.sceneId ? [block.sceneId] : [], stamp: sources.hash([item.name, content.text, known?.stamp ?? null]), target: known ? entry : null, draft: null }
        if (!known) return [{ ...base, state: "missing", detail: entry ? "O documento foi excluído do diário." : "Ainda não foi escrito.", prepare: !entry }]
        if (known.empty) return [{ ...base, state: "missing", detail: "O documento está em branco." }]
        return [{ ...base, state: "ready", detail: "Conferido. Continua privado até você revelar.", accept: "Confira o que os jogadores vão ler." }]
    })
}

function scriptBase({ prep, hash }: ReadySources): Base {
    const { run, blocks, session } = prep
    const base = { key: SCRIPT_KEY, kind: "script" as const, name: "Roteiro da sessão", sceneIds: [], stamp: hash([session.title, session.summary]), target: null, draft: null }
    if (run?.state === "running") return { ...base, state: "running", detail: "Preparando o roteiro." }
    if (run?.state === "failed") return { ...base, state: "failed", detail: run.failure ?? "A preparação parou.", prepare: true }
    if (!blocks.length) return { ...base, state: "missing", detail: "A sessão ainda não tem roteiro.", prepare: true }
    const doubts = blocks.filter((block) => block.alerts.length || block.suggestion).length
    if (doubts) return { ...base, state: "review", detail: doubts === 1 ? "Um trecho tem aviso ou sugestão." : `${doubts} trechos têm aviso ou sugestão.` }
    return { ...base, state: "ready", detail: "Roteiro escrito.", ...(run && !run.manual ? { accept: "A IA escreveu o roteiro. Leia antes de jogar." } : {}) }
}

/** O estado final, já com o que o mestre conferiu. */
export function settle({ accept, approve, prepare, detail = "", ...item }: Base, mark: Mark | undefined, canEdit: boolean): Omit<ReadyItemDto, "out"> {
    const done = { ...item, detail, canPrepare: canEdit && !!prepare }
    if (item.state === "review") return { ...done, canCheck: canEdit && !!approve }
    if (item.state !== "ready") return { ...done, canCheck: false }
    if (mark && mark.stamp !== item.stamp) return { ...done, state: "adjust", detail: "O roteiro mudou depois que isto ficou pronto. Nada foi refeito.", canCheck: canEdit }
    if (accept && (!mark || mark.auto)) return { ...done, state: "review", detail: accept, canCheck: canEdit }
    return { ...done, canCheck: false }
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
    return bases.filter((item) => !item.sceneIds.length || item.sceneIds.some((id) => !played.has(id))).map((item) => ({ ...settle(item, marks.get(item.key), prep.canEdit), out: item.sceneIds.length > 0 && item.sceneIds.every((id) => skipped.has(id) || played.has(id)) }))
}

/** Prontos que ainda não têm marca: a primeira leitura guarda de que roteiro eles saíram. */
export const unmarked = (items: readonly ReadyItemDto[], marks: ReadonlyMap<string, Mark>) => items.filter((item) => item.state === "ready" && !marks.has(item.key))

export const countStates = (items: readonly ReadyItemDto[]) => READY_STATES.map((state) => ({ state, count: items.filter((item) => !item.out && item.state === state).length })).filter((row) => row.count > 0)
export const pendingOf = (items: readonly ReadyItemDto[]) => items.filter((item) => !item.out && item.state !== "ready")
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
