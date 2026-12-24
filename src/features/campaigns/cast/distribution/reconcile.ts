import type { Token } from "../../tokens/schema"
import { newToken } from "../../tokens/schema"
import type { Point } from "../../maps/geometry"
import { DISTRIBUTION_LIMITS as L, type Note, type Reason, type Situation } from "./constants"
import { shareTokens } from "./resolve"
import type { Body, Survey } from "./spots"
import { emptyRecord, type Occurrence, type OccurrenceRecord, type Outcome, type Placed, type Proposal } from "./types"

/**
 * O que muda no rascunho de uma cena para ela seguir o roteiro. O token diferente do que gravamos é do mestre e fica como está; o que
 * sumiu, ele tirou e não volta. Repetir com o mesmo estado não muda nada. Módulo puro.
 */

export interface SceneToken {
    id: string
    /** Já está na mesa publicada: nunca muda por aqui. */
    live: boolean
    /** Como está na preparação; nulo, removido nela. */
    value: Token | null
    conflict: boolean
    /** Ficha do token publicado, mesmo que a preparação o tenha removido. */
    sheet?: string | null
}
export interface SceneInput {
    sceneId: string
    survey: Survey | null
    tokens: readonly SceneToken[]
    /** Todas as ocorrências da sessão: as de outra cena dizem o que saiu daqui. */
    occurrences: readonly Occurrence[]
    records: ReadonlyMap<string, OccurrenceRecord>
    /** Impressão do roteiro, do mapa e das paredes de agora: a proposta feita com outros não vale. */
    basis: string
    /** Nada é gravado, e por quê. */
    blocked: Extract<Reason, "open" | "playing" | "played"> | null
    /** O mestre pediu para voltar ao automático, ou para incluir quem tinha tirado: o ajuste ou a remoção dele deixa de valer. */
    renew?: ReadonlySet<string>
    newId: () => string
    /** Lado do token que já existe, em casas. */
    sideOf: (token: Token) => number
}
export interface TokenChange {
    id: string
    before: Token | null
    after: Token | null
}
export interface ScenePlan {
    changes: TokenChange[]
    outcomes: Outcome[]
    /** Só os que mudaram. */
    records: OccurrenceRecord[]
}

const stable = (value: unknown): unknown =>
    Array.isArray(value) ? value.map(stable) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).filter(([, row]) => row !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, row]) => [key, stable(row)])) : value
/** Retrato do token. A revisão muda ao publicar e a ordem, ao mexer em outro: nenhuma delas é ajuste. */
export function imprintOf(token: Token): string {
    const { revision: _revision, order: _order, ...rest } = token
    return JSON.stringify(stable(rest))
}

/** A proposta ainda é sobre esta cena, com o roteiro, o mapa e as paredes de agora. */
export const isCurrent = (proposal: Proposal, sceneId: string, basis: string) => proposal.sceneId === sceneId && proposal.basis === basis
/**
 * Tokens dele em mapas que o roteiro não usa mais para esta ficha. Os de `placed` ainda esperam: o mapa antigo pode estar aberto na mesa, onde a
 * distribuição não mexe. Calculado na hora: um mapa que voltou ao roteiro deixa de ser sobra.
 */
export const leftBehind = ({ left, placed }: OccurrenceRecord, occurrences: readonly Occurrence[]): Placed[] =>
    [...left, ...placed].filter((item) => !occurrences.some((row) => row.sceneId === item.sceneId && row.npcId === item.npcId))
/** Tokens cuja posição o encontro marcou: só mudam por lá, seja qual for a cena do roteiro pela qual se chegou a eles. */
export function pinnedTokens(occurrences: readonly Occurrence[], outcomes: readonly Outcome[]): Set<string> {
    const marked = new Set(occurrences.flatMap((row) => (row.mark ? [row.key] : [])))
    return new Set(outcomes.flatMap(({ key, tokenId }) => (tokenId && marked.has(key) ? [tokenId] : [])))
}
const absent = (presence: Proposal["presence"]): presence is "cited" | "away" => presence === "cited" || presence === "away"

export function arrangeScene({ sceneId, survey, tokens, occurrences, records, basis, blocked, renew = new Set(), newId, sideOf }: SceneInput): ScenePlan {
    const changes: TokenChange[] = []
    const outcomes: Outcome[] = []
    const next = new Map<string, OccurrenceRecord>()
    const recordOf = (key: string) => next.get(key) ?? records.get(key) ?? emptyRecord(key)
    const save = (record: OccurrenceRecord) => void next.set(record.key, record)
    const now = new Map(tokens.map((row) => [row.id, row]))
    const sheetOf = ({ value }: SceneToken) => (value?.kind === "npc" ? value.npcId : null)
    const byId = (id: string | undefined) => (id === undefined ? undefined : now.get(id))
    const intact = (row: SceneToken | undefined, placed: Placed | undefined) => !!row?.value && !row.live && !row.conflict && !!placed && imprintOf(row.value) === placed.imprint
    const write = (row: SceneToken | undefined, after: Token | null) => {
        const id = after?.id ?? row!.id
        changes.push({ id, before: row?.value ?? null, after })
        now.set(id, { id, live: false, value: after, conflict: false })
    }
    const bodies = (except?: string): Body[] =>
        [...now.values()].flatMap(({ id, value }) => (value && id !== except && (value.kind === "npc" || value.kind === "character") ? [{ position: value.position, size: sideOf(value), shape: value }] : []))

    const groups = shareTokens(occurrences).filter((group) => group[0]!.sceneId === sceneId)
    const here = new Set(groups.flatMap((group) => (group[0]!.npcId ? [group[0]!.npcId] : [])))

    // Primeiro quem saiu: o lugar dele já conta como livre.
    // A mesma ficha segue nesta cena por outro trecho do roteiro: o token passa para ele.
    const heirs = new Map<string, Placed>()
    for (const before of records.values()) {
        const stays = occurrences.find((row) => row.key === before.key)
        const home = (row: Placed) => stays?.sceneId === sceneId && stays.npcId === row.npcId
        const gone = before.placed.filter((row) => row.sceneId === sceneId && !home(row))
        // O que ficou para trás e já se resolveu: o mestre o tirou, ou o roteiro voltou a usá-lo aqui.
        const solved = before.left.filter((row) => row.sceneId === sceneId && (home(row) || here.has(row.npcId) || !byId(row.tokenId)?.value))
        if (blocked || !(gone.length || solved.length)) continue
        const record = { ...recordOf(before.key) }
        for (const placed of gone) {
            const row = byId(placed.tokenId)
            // Ele já tinha tirado: continua fora no mapa novo.
            if (!row?.value) record.decision = "out"
            else if (intact(row, placed) && !here.has(placed.npcId)) write(row, null)
            else if (here.has(placed.npcId)) heirs.set(placed.npcId, placed)
            else record.left = [...record.left, placed]
        }
        record.placed = [...record.placed.filter((row) => !gone.includes(row)), ...solved.filter((row) => home(row) && byId(row.tokenId)?.value)]
        record.left = record.left.filter((row) => !solved.includes(row))
        save(record)
    }

    for (const group of groups) {
        const proposalOf = (row: Occurrence) => {
            const { proposal } = recordOf(row.key)
            return proposal && isCurrent(proposal, sceneId, basis) ? proposal : null
        }
        // Quem ainda pede o token neste mapa. O encontro vale mais que a IA; o mestre, mais que os dois.
        const verdicts = group.map((row) => {
            const { decision } = recordOf(row.key), proposal = proposalOf(row)
            if (decision === "out") return { row, no: { situation: "out", reason: "master" } as const }
            if (row.held && !(row.held.situation === "out" && decision === "in")) return { row, no: row.held }
            if (decision !== "in" && !row.encounterId && proposal?.sure && absent(proposal.presence)) return { row, no: { situation: "out", reason: proposal.presence } as const }
            return { row, no: null }
        })
        const wanted = verdicts.find(({ no }) => !no)
        const say = (situation: Situation, reason: Reason | null = null, tokenId: string | null = null, notes: readonly Note[] = []) => {
            for (const { row, no } of verdicts) {
                const behind = leftBehind(recordOf(row.key), occurrences).length ? ["left" as const] : []
                // O token pode ficar por causa de outra cena do roteiro: quem saiu desta diz isso, e por quê.
                if (no && (wanted || !tokenId)) outcomes.push({ key: row.key, ...no, tokenId: null, notes: behind })
                else outcomes.push({ key: row.key, situation, reason, tokenId, notes: [...notes, ...(row.speaks && row.encounterId ? ["reserved" as const] : []), ...behind] })
            }
        }
        const reads = group.map((row) => recordOf(row.key))
        const kept = reads.flatMap((row) => row.placed).find((row) => row.sceneId === sceneId && row.npcId === group[0]!.npcId)
        const placed = kept ?? heirs.get(group[0]!.npcId ?? "")
        if (placed && !kept) save({ ...recordOf(group[0]!.key), placed: [...recordOf(group[0]!.key).placed, placed] })
        const found = group[0]!.npcId ? ([...now.values()].find((row) => row.id === placed?.tokenId && row.value) ?? [...now.values()].find((row) => sheetOf(row) === group[0]!.npcId)) : undefined
        if (found?.live) {
            say("present", null, found.id)
            continue
        }
        if (found?.conflict) {
            say("review", "conflict", found.id)
            continue
        }
        // Quem saiu não solta o ajuste do token que outra cena do roteiro ainda usa.
        const renewed = verdicts.some(({ row, no }) => renew.has(row.key) && !(no && wanted))
        const mine = renewed ? !!found : intact(found, placed)
        const clearPlaced = () => {
            for (const row of group) {
                const record = recordOf(row.key)
                if (record.placed.some((item) => item.sceneId === sceneId)) save({ ...record, placed: record.placed.filter((item) => item.sceneId !== sceneId) })
            }
        }
        if (!wanted) {
            const { situation, reason } = verdicts[0]!.no!
            if (!found?.value) say(situation, reason)
            else if (mine && !blocked) {
                write(found, null)
                clearPlaced()
                say(situation, reason)
            } else say(mine ? "placed" : "present", null, found.id)
            continue
        }
        const lead = wanted.row, decision = recordOf(lead.key).decision
        // Sem certeza, a proposta só aparece para o mestre: nada muda por ela até ele confirmar.
        const read = proposalOf(lead), proposal = read?.sure || decision === "in" ? read : null
        const unsure = !!read && !proposal && !lead.encounterId
        const dropped = tokens.some((row) => row.live && !row.value && row.sheet === lead.npcId)
        // Nem a escolha antiga de incluir o traz de volta: só um pedido novo.
        if (!found && (dropped || placed) && !renewed) {
            say("out", "removed")
            continue
        }
        if (found && !mine) {
            say("present", null, found.id, placed ? ["adjusted"] : [])
            continue
        }
        if (blocked) {
            if (found) say("placed", null, found.id)
            else say("review", blocked)
            continue
        }
        const notes: Note[] = []
        if (!survey) {
            say("review", "grid", found?.id ?? null)
            continue
        }
        if (!lead.encounterId && !proposal && !unsure) notes.push("script")
        const { side } = lead
        const others = bodies(found?.id)
        // A forma que vai ser gravada: o token que já existe mantém a rotação e o contorno.
        const { rotation, circle } = found?.value ?? newToken({ kind: "npc", npcId: lead.npcId!, name: lead.name }, "", 1, survey.middle, 1)
        const shape = { rotation, circle, size: { width: side, height: side } }
        const body = (position: Point): Body => ({ position, size: side, shape })
        const fresh = proposal && placed?.proposal !== proposal.id
        const settle = (): Point | null => {
            if (lead.mark) {
                const free = survey.fits(body(lead.mark.position), others)
                if (free || lead.mark.checked) {
                    if (!free) notes.push("tight")
                    return lead.mark.position
                }
            }
            // Já está bem posto e nada novo foi pedido: fica.
            if (found?.value && !fresh && !renewed && survey.fits(body(found.value.position), others)) return found.value.position
            // O reforço chega pela entrada que o mestre marcou.
            if (proposal?.position && !lead.entry) {
                const near = survey.fits(body(proposal.position), others) ? proposal.position : survey.nearest(proposal.position, side, others, true, shape)
                if (near) return near
            }
            return survey.nearest(lead.entry ?? survey.middle, side, others, false, shape)
        }
        const position = settle()
        if (!position) {
            say("review", "space", found?.id ?? null)
            continue
        }
        if (proposal?.position && !lead.entry && !lead.mark && survey.gap(position, proposal.position) > L.nudge + 1) notes.push("moved")
        // As regras do encontro prevalecem sobre a proposta.
        const hidden = lead.encounterId || !proposal ? lead.hidden : proposal.hidden || proposal.presence === "later"
        const order = 1 + Math.max(0, ...[...now.values()].map(({ value }) => value?.order ?? 0))
        const after: Token = found?.value ? { ...found.value, name: lead.name, size: { width: side, height: side }, position, hidden } : { ...newToken({ kind: "npc", npcId: lead.npcId!, name: lead.name }, newId(), 1, position, order), size: { width: side, height: side }, hidden }
        const imprint = imprintOf(after)
        if (!found?.value || imprintOf(found.value) !== imprint) write(found, after)
        const mark: Placed = { sceneId, tokenId: after.id, npcId: lead.npcId!, imprint, proposal: proposal?.id ?? null }
        if (!placed || placed.imprint !== imprint || placed.proposal !== mark.proposal || placed.tokenId !== mark.tokenId) {
            clearPlaced()
            const record = recordOf(lead.key)
            save({ ...record, placed: [...record.placed, mark] })
        }
        if (unsure) say("review", "unsure", after.id, notes)
        else say("placed", null, after.id, notes)
    }
    return { changes, outcomes, records: [...next.values()] }
}

/** Quem não tem cena da mesa: o motivo já veio do roteiro. */
export const outcomesWithoutScene = (occurrences: readonly Occurrence[], records: ReadonlyMap<string, OccurrenceRecord>): Outcome[] =>
    occurrences.flatMap((row) => (row.sceneId || !row.held ? [] : [{ key: row.key, tokenId: null, notes: leftBehind(records.get(row.key) ?? emptyRecord(row.key), occurrences).length ? ["left" as const] : [], ...(records.get(row.key)?.decision === "out" ? { situation: "out" as const, reason: "master" as const } : row.held) }]))
