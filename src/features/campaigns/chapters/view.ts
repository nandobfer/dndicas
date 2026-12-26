import type { JournalMentionDto } from "../journal/types"
import { PLAN_SECTION_LABELS, type PlanSection } from "../plan/constants"
import type { PlanTree } from "../plan/tree"
import type { PlanNode } from "../plan/types"
import type { StructureContent } from "../structure/types"
import { formEdit, STRUCTURE_FIELD_LABELS, type ProposalForm } from "../structure/view"
import type { ChapterTab } from "../world/links"
import { CHAPTER_LIMITS, CHAPTER_PART_LABELS, isCast, type ChapterPartKind } from "./constants"
import type { ChapterDto, ChapterPartDto, ChapterRunDto } from "./dto"
import type { PartEdit } from "./schema"
import type { PartContent } from "./types"
import { hasHappened, type LivedEntries } from "../plan/view"

/** O que a revisão de um capítulo mostra e o que o mestre pode mudar nela (DND-129). Módulo puro. */

export const CHAPTER_TAB_LABELS: Record<ChapterTab, string> = { situacoes: "Situações", elenco: "Elenco e pistas", sessoes: "Sessões", impactos: "Impactos" }

/** Uma parte só: a seção é plural, a parte não. */
const ONE: Record<PlanSection, string> = { ...PLAN_SECTION_LABELS, goal: "Objetivo", conflict: "Conflito", spotlight: "Chance para um personagem", situation: "Situação", role: "Papel no capítulo", revelation: "Descoberta" }

export type PartField = Exclude<keyof PartContent, "order" | "stop" | "levels" | "arcs" | "time" | "outcome" | "beat">
/** Os campos da estruturação e os que só existem aqui. */
export type SharedField = Extract<PartField, keyof StructureContent>
export const isShared = (field: PartField): field is SharedField => field in STRUCTURE_FIELD_LABELS

const SHEET = ["title", "aliases", "segments"] as const
const KIND_FIELDS: Record<Exclude<ChapterPartKind, "block">, readonly PartField[]> = {
    milestone: ["title", "segments", "parent", "minutes", "involved", "requires", "conditions", "choices", "consequences"],
    npc: [...SHEET, "motivation", "location", "relations"],
    faction: [...SHEET, "motivation", "relations"],
    location: [...SHEET, "relations"],
    item: [...SHEET, "relations"],
    quest: ["title", "aliases", "scope", "segments", "steps", "reward", "relations"],
    clue: ["title", "segments", "relations"],
    secret: ["title", "segments", "relations"],
    encounter: ["title", "segments", "participants", "relations"],
}

/** `timed`: o grupo disse quanto joga. Sem isso, nenhum tempo aparece. */
export function fieldsOf({ kind, section, content }: Pick<ChapterPartDto, "kind" | "section"> & { content?: Pick<PartContent, "required"> }, timed: boolean): PartField[] {
    const fields: readonly PartField[] =
        kind !== "block"
            ? KIND_FIELDS[kind]
            : section === "situation"
              ? ["title", "segments", "ways", "minutes", "requires"]
              : section === "revelation"
                ? ["title", "segments", "ways", "entry"]
                : section === "role"
                  ? ["segments", "entry"]
                  : section === "goal" || section === "conflict" || section === "spotlight"
                    ? ["title", "segments"]
                    : ["segments"]
    // A prioridade só existe no que a one-shot soma.
    return fields.filter((field) => timed || field !== "minutes").concat(content?.required === undefined ? [] : ["required"])
}

export function fieldLabel(field: PartField, { kind, section }: Pick<ChapterPartDto, "kind" | "section">): string {
    switch (field) {
        case "ways":
            return section === "revelation" ? "Formas de descobrir" : "Abordagens"
        case "entry":
            return section === "revelation" ? "O que é descoberto" : "Quem ou o quê"
        case "minutes":
            return "Tempo de mesa"
        case "required":
            return "Prioridade"
        case "scope":
            return "Importância"
        case "participants":
            return "Participantes"
        case "parent":
            return "Encerra a situação"
        case "title":
            return isCast(kind) ? "Nome" : "Título"
        default:
            return STRUCTURE_FIELD_LABELS[field]
    }
}

export type PartForm = ProposalForm & Pick<PartEdit, "ways" | "entry" | "minutes" | "required" | "scope" | "participants">

/** Mudanças ainda não salvas de uma parte. Ficam na linha do tempo: trocar de parte, de aba ou de tela não as apaga. */
export interface PartDraft {
    chapterId: string
    form: PartForm
    /** Registros da campanha escolhidos agora, que a proposta salva ainda não cita. */
    picked: readonly JournalMentionDto[]
    /** A parte como o mestre a via ao começar a escrever. */
    base: string
}

export function partEdit({ ways, entry, minutes, required, scope, participants, ...form }: PartForm, content: PartContent): PartEdit {
    const own = Object.fromEntries(Object.entries({ ways, entry, minutes, required, scope, participants }).filter(([, value]) => value !== undefined))
    return { ...formEdit(form, content), ...own }
}

const HIDDEN: readonly string[] = ["order", "stop", "levels", "arcs", "time", "outcome", "beat"]
/** Campos em que duas versões diferem, para a comparação. */
export const differing = (a: PartContent, b: PartContent) => (Object.keys(a) as (keyof PartContent)[]).filter((key): key is PartField => !HIDDEN.includes(key) && JSON.stringify(a[key]) !== JSON.stringify(b[key]))

export function partTitle({ kind, section, content }: Pick<ChapterPartDto, "kind" | "section" | "content">): string {
    return content.title || (kind === "block" && section ? ONE[section] : CHAPTER_PART_LABELS[kind])
}
export const partKindLabel = ({ kind, section }: Pick<ChapterPartDto, "kind" | "section">) => (kind === "block" && section ? ONE[section] : CHAPTER_PART_LABELS[kind])

/** A aba da revisão em que a parte mora. */
export const tabOf = ({ kind, section }: Pick<ChapterPartDto, "kind" | "section">): ChapterTab => (isCast(kind) || section === "role" ? "elenco" : "situacoes")

/** Fichas da proposta e registros da campanha, como o texto os cita. */
export function chapterMentions({ parts, records }: Pick<ChapterDto, "parts" | "records">): JournalMentionDto[] {
    const own = parts.flatMap((part) => (isCast(part.kind) ? [{ id: part.id, kind: part.kind, title: part.content.title, status: null, portraitUrl: null }] : []))
    const ids = new Set(own.map((entry) => entry.id))
    return [...own, ...records.flatMap((record) => (record.entryId && !ids.has(record.entryId) ? [{ id: record.entryId, kind: record.kind, title: record.title, status: null, portraitUrl: null }] : []))]
}

/** Quantas partes de uma aba esperam uma escolha ou um olhar do mestre. */
export const waiting = (parts: readonly ChapterPartDto[], tab: ChapterTab) =>
    parts.filter((part) => tabOf(part) === tab && part.status === "pending" && ((isCast(part.kind) && part.target === null) || part.news || part.alerts.length > 0)).length

/** 220 → “3h40”, 45 → “45 min”. */
export function durationText(minutes: number): string {
    const [hours, rest] = [Math.floor(minutes / 60), Math.round(minutes % 60)]
    if (!hours) return `${rest} min`
    return `${hours}h${rest ? String(rest).padStart(2, "0") : ""}`
}

/** Lê “3h40”, “3:40”, “3,5” ou “4”, em horas. `null` quando não é uma duração aceita. */
export function parseDuration(text: string): number | null {
    const value = text.trim().toLowerCase().replace(/\s+/g, "")
    const clock = /^(\d{1,2})(?:h|:)(\d{1,2})?(?:m|min)?$/.exec(value)
    const plain = /^(\d{1,2})(?:[.,](\d{1,2}))?$/.exec(value)
    const only = /^(\d{1,3})min$/.exec(value)
    const minutes = clock ? Number(clock[1]) * 60 + Number(clock[2] ?? 0) : plain ? Math.round(Number(`${plain[1]}.${plain[2] ?? 0}`) * 60) : only ? Number(only[1]) : null
    if (minutes === null || (clock?.[2] && Number(clock[2]) > 59)) return null
    return minutes >= CHAPTER_LIMITS.minutes.min && minutes <= CHAPTER_LIMITS.minutes.max ? minutes : null
}

/** O que a linha do tempo diz de uma preparação; nulo quando não há o que fazer nela. */
export function runNotice(run: Pick<ChapterRunDto, "state" | "appliedAt" | "finishedAt">): "running" | "stopped" | "ready" | null {
    if (run.state === "running") return "running"
    if (run.state === "failed" || run.state === "canceled") return "stopped"
    return run.appliedAt && (!run.finishedAt || run.appliedAt >= run.finishedAt) ? null : "ready"
}

/** O mestre pode preparar: é um capítulo que ainda não aconteceu. */
export const canPrepare = (node: Pick<PlanNode, "kind" | "entryId"> | undefined, lived: LivedEntries) => node?.kind === "chapter" && !hasHappened(node, lived)

export const chapterOf = (tree: PlanTree, id: string) => [tree.byId.get(id), ...tree.ancestorsOf(id)].find((node) => node?.kind === "chapter")

/** O que nasceu ou mudou de lugar dentro de um capítulo, comparado com onde cada item estava. */
export const grownIn = (tree: PlanTree, chapterId: string, before: ReadonlyMap<string, string | null>) => new Set(tree.subtreeOf(chapterId).flatMap((node) => (node.id !== chapterId && before.get(node.id) !== node.parentId ? [node.id] : [])))
