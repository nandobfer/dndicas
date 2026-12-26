"use client"

import { AlertTriangle, ArrowRight } from "lucide-react"
import { JOURNAL_ENTRY_KIND_LABELS } from "../../journal/constants"
import { KIND_ICONS } from "../../journal/entity-visuals"
import { RATING_LABELS } from "../../encounters/constants"
import { recordBody } from "../../improvisation/rules"
import type { ImprovisedBlock, ImprovisedRecord } from "../../improvisation/schema"
import type { EncounterEstimate, ImprovisationDto } from "../../improvisation/types"
import { JournalMentionBadge } from "../journal/entity/JournalMentionBadge"
import { JournalBody } from "../journal/JournalBody"
import { BlockHeading } from "../preparation/sessions/BlockCard"
import { BlockText, type Known } from "../preparation/sessions/BlockText"
import { TimePlanView } from "./TimePlanView"

const NONE: never[] = []
const section = "min-w-0 space-y-2 rounded-xl border border-white/10 bg-zinc-950/60 p-3"

/** O que os textos do improviso citam, com os registros que nascem junto com ele. */
export const knownOf = (dto: ImprovisationDto): Known => ({
    campaignId: dto.campaignId,
    entries: dto.entries,
    catalog: dto.catalog,
    images: dto.images,
    catalogImages: dto.catalogImages,
    scenes: dto.scenes,
    fresh: dto.result ? NONE : dto.content.records.map(({ id, title }) => ({ id, title })),
})

/** Conteúdo do improviso, só para ler. O texto de um registro aparece como vai ficar no diário. */
export function ImprovisationView({ dto }: { dto: ImprovisationDto }) {
    const { records, blocks, difficulty } = dto.content
    const known = knownOf(dto)
    return (
        <div className="space-y-2">
            <TimePlanView dto={dto} known={known} />
            {records.map((record) => (
                <RecordView key={record.id} record={record} dto={dto} known={known} />
            ))}
            {blocks.map((block) => (
                <BlockView key={block.id} block={block} known={known} estimate={dto.estimates.find((row) => row.blockId === block.id)} />
            ))}
            {difficulty && (
                <section className={section} aria-label={`Dificuldade de ${difficulty.title}`}>
                    <h5 className="break-words text-sm font-semibold text-white">{difficulty.title}</h5>
                    <p className="flex flex-wrap items-center gap-1.5 text-sm text-white/85">
                        <span>{difficulty.before}</span>
                        <ArrowRight className="size-4 text-primary" aria-label="passa para" />
                        <strong>{difficulty.after}</strong>
                    </p>
                    <p className="break-words text-xs text-white/70">
                        {difficulty.out ? "Ficam fora: " : "Voltam: "}
                        {difficulty.names.map(({ name, count }) => (count > 1 ? `${count}× ${name}` : name)).join(", ")}
                    </p>
                </section>
            )}
        </div>
    )
}

function RecordView({ record, dto, known }: { record: ImprovisedRecord; dto: ImprovisationDto; known: Known }) {
    const Icon = KIND_ICONS[record.kind]
    const body = recordBody(record)
    return (
        <section className={section} aria-label={record.title}>
            <h5 className="flex min-w-0 items-start gap-1.5 text-sm font-semibold text-white">
                <Icon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                <span className="min-w-0 break-words">
                    {record.title} <span className="font-normal text-white/60">· {JOURNAL_ENTRY_KIND_LABELS[record.kind]}</span>
                </span>
            </h5>
            {body && (
                <div className="min-w-0 overflow-x-auto text-sm text-white/85">
                    <JournalBody campaignId={known.campaignId} mentions={known.entries} images={known.images} catalogImages={known.catalogImages}>
                        {body}
                    </JournalBody>
                </div>
            )}
            {record.relations.length > 0 && (
                <ul aria-label="Relações" className="flex flex-wrap gap-x-3 gap-y-1.5 text-xs text-white/70">
                    {record.relations.map(({ entryId, label }) => {
                        const inside = dto.content.records.find((row) => row.id === entryId)
                        const entry = dto.entries.find((row) => row.id === entryId)
                        return (
                            <li key={entryId} className="inline-flex max-w-full flex-wrap items-center gap-1">
                                <span>{label}</span>
                                {inside ? <strong className="break-words text-white">{inside.title}</strong> : entry ? <JournalMentionBadge campaignId={dto.campaignId} id={entry.id} kind={entry.kind} label={entry.title} /> : <span>registro removido</span>}
                            </li>
                        )
                    })}
                </ul>
            )}
        </section>
    )
}

function BlockView({ block, known, estimate }: { block: ImprovisedBlock; known: Known; estimate?: EncounterEstimate }) {
    return (
        <section className={section} aria-label={block.content.title || undefined}>
            <BlockHeading kind={block.content.kind} title={block.content.title} />
            {estimate && <Estimate estimate={estimate} />}
            {block.replaces && <p className="text-xs font-semibold text-primary">Troca um trecho que já está no roteiro</p>}
            <BlockText content={block.content} trace={NONE} known={known} />
            {block.replaces && (
                <details className="rounded-lg border border-white/10 p-2">
                    <summary className="cursor-pointer text-xs text-white/70 outline-none focus-visible:ring-2 focus-visible:ring-primary/60">Ver como está hoje</summary>
                    <div className="pt-2 opacity-80">
                        <BlockText content={block.replaces.before} trace={NONE} known={known} />
                    </div>
                </details>
            )}
        </section>
    )
}

const people = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
function Estimate({ estimate }: { estimate: EncounterEstimate }) {
    const { rating, xp, enemies, heroes, unknown } = estimate
    if (!enemies) return null
    return (
        <div className="space-y-1 text-xs text-white/70">
            <p>
                Dificuldade estimada: <strong className="text-white">{rating ? RATING_LABELS[rating] : "não dá para calcular"}</strong>
                {rating && ` · ${xp.toLocaleString("pt-BR")} XP · ${people(enemies, "criatura", "criaturas")} contra ${people(heroes, "personagem", "personagens")}`}
            </p>
            {!rating && (
                <p className="flex items-start gap-1 text-amber-100">
                    <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden />
                    <span className="min-w-0 break-words">{unknown.length ? `Sem criatura do catálogo: ${unknown.join(", ")}.` : heroes ? "Falta o nível de alguém do grupo." : "A campanha ainda não tem personagens para comparar."}</span>
                </p>
            )}
        </div>
    )
}
