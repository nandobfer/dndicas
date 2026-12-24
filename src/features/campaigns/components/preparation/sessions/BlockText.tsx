"use client"

import type { ReactNode } from "react"
import { MentionChip } from "@/features/rules/components/mention-badge"
import { cn } from "@/lib/utils"
import { PREP_ALERT_TEXT, catalogKey, isMissing, sharedOrigin, tracedField } from "../../../session-prep/view"
import { REWARD_TYPE_LABELS } from "../../../rewards/constants"
import { coinsText, hasCoins } from "../../../rewards/rules"
import { SCENE_TYPE_LABELS } from "../../../session-prep/constants"
import type { SessionPrepDto } from "../../../session-prep/dto"
import type { PrepContent, PrepRef } from "../../../session-prep/schema"
import { fieldsOf, fieldValue, type PrepTrace } from "../../../session-prep/types"
import type { Segment } from "../../../structure/types"
import { timeText } from "../../../session-prep/timing"
import { CatalogMentionBadge } from "../../journal/entity/CatalogMentionBadge"
import { JournalMentionBadge } from "../../journal/entity/JournalMentionBadge"
import { JournalBody } from "../../journal/JournalBody"
import { OriginBadge, ProposalText, Segments } from "../structure/ProposalText"

export type Known = Pick<SessionPrepDto, "campaignId" | "entries" | "catalog" | "images" | "catalogImages"> & {
    scenes: readonly { id: string; title: string }[]
    /** Registros que ainda não existem no diário: nascem junto com este texto. */
    fresh?: readonly { id: string; title: string }[]
}

const tag = "rounded-full border border-white/15 px-2 py-0.5 text-[11px] text-white/60"

/** De quem ou do que se fala, dizendo se é alguém desta campanha ou uma definição do catálogo. */
export function RefBadge({ name, value, known }: { name: string; value: PrepRef | null; known: Known }) {
    const fresh = value?.type === "entry" && known.fresh?.find((row) => row.id === value.id)
    if (fresh)
        return (
            <span className="inline-flex max-w-full flex-wrap items-center gap-1 text-sm">
                <span className="break-words font-medium text-white">{fresh.title}</span>
                <span className={cn(tag, "border-dashed")}>Neste improviso</span>
            </span>
        )
    if (isMissing(value, known)) return <MentionChip label={name || "Registro removido"} type="Removido" muted />
    if (value?.type === "entry") {
        const entry = known.entries.find((row) => row.id === value.id)!
        return (
            <span className="inline-flex max-w-full flex-wrap items-center gap-1">
                <JournalMentionBadge campaignId={known.campaignId} id={entry.id} kind={entry.kind} label={entry.title} />
                <span className={tag}>Desta campanha</span>
            </span>
        )
    }
    if (value)
        return (
            <span className="inline-flex max-w-full flex-wrap items-center gap-1">
                <CatalogMentionBadge id={value.id} type={value.kind === "monster" ? "Monstro" : "Item"} label={known.catalog[catalogKey(value)] ?? name} />
                <span className={tag}>Catálogo</span>
            </span>
        )
    if (!name) return null
    return (
        <span className="inline-flex max-w-full flex-wrap items-center gap-1 text-sm">
            <span className="break-words font-medium text-white">{name}</span>
            <span className={cn(tag, "border-dashed")}>Ainda não está no mundo</span>
        </span>
    )
}

/** O texto de um campo: com a origem de cada trecho enquanto é o da IA, e como o mestre o deixou depois disso. */
function FieldText({ field, value, trace, known, plain }: { field: string; value: string; trace: readonly PrepTrace[]; known: Known; plain?: boolean }) {
    const segments = tracedField(trace, field, value)
    if (segments) return plain ? <Plain segments={segments} /> : <Segments segments={segments} />
    return (
        <JournalBody campaignId={known.campaignId} mentions={known.entries} images={known.images} catalogImages={known.catalogImages}>
            {value}
        </JournalBody>
    )
}

/** Só os textos: a origem, igual em todos, aparece uma vez no fim do trecho. */
const Plain = ({ segments }: { segments: readonly Segment[] }) => (
    <div className="space-y-2">
        {segments.map((segment, i) => (
            <ProposalText key={i}>{segment.text}</ProposalText>
        ))}
    </div>
)

function Part({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="space-y-1">
            <h6 className="text-xs font-semibold text-white/60">{label}</h6>
            {children}
        </div>
    )
}

/** Conteúdo de um trecho, só para ler: no roteiro, na sugestão ao lado e nas versões. */
export function BlockText({ content, trace, known }: { content: PrepContent; trace: readonly PrepTrace[]; known: Known }) {
    const shared = sharedOrigin(content, trace)
    const rowTrace = (field: string, text: string) => trace.filter((row) => row.field === field && row.text === text)
    const row = (field: string, text: string) => {
        const own = rowTrace(field, text)
        return own.length ? (shared ? <Plain segments={own} /> : <Segments segments={own} />) : <FieldText field="" value={text} trace={[]} known={known} />
    }
    const fields = fieldsOf(content.kind).filter(({ key }) => fieldValue(content, key).trim())
    return (
        <div className="min-w-0 space-y-3 text-sm text-white/85">
            {"ref" in content && content.ref && (content.kind === "npc" || content.kind === "clue" || content.kind === "encounter") && <RefBadge name={content.title} value={content.ref} known={known} />}
            {content.kind === "encounter" && content.participants.length > 0 && (
                <Part label="Quem participa">
                    <ul className="space-y-1.5">
                        {content.participants.map((person) => (
                            <li key={person.id} className="flex flex-wrap items-center gap-1.5">
                                {person.count > 1 && <span className="font-semibold tabular-nums text-white">{person.count}×</span>}
                                <RefBadge name={person.name} value={person.ref} known={known} />
                                {person.role && <span className="min-w-0 break-words text-white/70">{person.role}</span>}
                            </li>
                        ))}
                    </ul>
                </Part>
            )}
            {fields.map(({ key, label }) =>
                fieldsOf(content.kind).length > 1 ? (
                    <Part key={key} label={label}>
                        <FieldText field={key} value={fieldValue(content, key)} trace={trace} known={known} plain={Boolean(shared)} />
                    </Part>
                ) : (
                    <FieldText key={key} field={key} value={fieldValue(content, key)} trace={trace} known={known} plain={Boolean(shared)} />
                ),
            )}
            {content.kind === "clue" && content.ways.length > 0 && (
                <Part label="Como descobrir">
                    <ul className="space-y-2">
                        {content.ways.map((way) => {
                            const scene = known.scenes.find((item) => item.id === way.sceneId)
                            return (
                                <li key={way.id} className="space-y-1 border-l-2 border-white/15 pl-3">
                                    {row("ways", way.text)}
                                    {(way.source || scene) && (
                                        <p className="flex flex-wrap items-center gap-1.5 text-xs text-white/60">
                                            {way.source && <RefBadge name="" value={way.source} known={known} />}
                                            {scene && <span>em “{scene.title}”</span>}
                                        </p>
                                    )}
                                </li>
                            )
                        })}
                    </ul>
                </Part>
            )}
            {content.kind === "encounter" && content.checks.length > 0 && (
                <Part label="Testes">
                    <ul className="space-y-2">
                        {content.checks.map((check) => (
                            <li key={check.id}>{row("checks", check.text)}</li>
                        ))}
                    </ul>
                </Part>
            )}
            {content.kind === "reward" && (content.items.length > 0 || hasCoins(content.coins)) && (
                <ul aria-label="O que o grupo recebe" className="space-y-1.5">
                    {hasCoins(content.coins) && <li className="font-semibold tabular-nums text-white">{coinsText(content.coins)}</li>}
                    {content.items.map((item) => (
                        <li key={item.id} className="flex flex-wrap items-center gap-1.5">
                            {item.count > 1 && <span className="font-semibold tabular-nums text-white">{item.count}×</span>}
                            <RefBadge name={item.name} value={item.ref} known={known} />
                            {item.type && item.type !== "treasure" && <span className="text-xs text-white/50">{REWARD_TYPE_LABELS[item.type]}</span>}
                        </li>
                    ))}
                </ul>
            )}
            {content.kind === "pace" && (
                <p className="text-xs text-white/60">
                    {[SCENE_TYPE_LABELS[content.type], content.required ? "obrigatória" : "opcional", content.minutes ? timeText(content.minutes) : "sem duração"].join(" · ")}
                </p>
            )}
            {shared && <OriginBadge segment={shared} />}
        </div>
    )
}

export function BlockAlerts({ alerts }: { alerts: readonly (keyof typeof PREP_ALERT_TEXT)[] }) {
    if (!alerts.length) return null
    return (
        <ul className="space-y-1">
            {alerts.map((alert) => (
                <li key={alert} className="rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-xs text-amber-100">
                    {PREP_ALERT_TEXT[alert]}
                </li>
            ))}
        </ul>
    )
}
