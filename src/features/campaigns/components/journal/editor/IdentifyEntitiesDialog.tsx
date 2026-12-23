"use client"

import { useState } from "react"
import { Loader2, ScanSearch, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/opex/button"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalTitle } from "@/components/ui/glass-modal"
import { Checkbox } from "@/core/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { apiErrorMessage } from "@/lib/api"
import { cn } from "@/lib/utils"
import { useCampaignJournalActions } from "../../../hooks/useCampaignJournal"
import { useIdentifyEntities } from "../../../hooks/useIdentifyEntities"
import { JOURNAL_ENTRY_KIND_LABELS } from "../../../journal/constants"
import { entryLink, parseJournalLink } from "../../../journal/links"
import { journalEntryInputSchema } from "../../../journal/schema"
import type { JournalMentionDto } from "../../../journal/types"
import { SHEET_KINDS, STRUCTURE_LIMITS, type SheetKind } from "../../../structure/constants"
import type { IdentificationDto, IdentifiedDto, IdentifyOptionDto } from "../../../structure/dto"
import { identifyParts, linkMentions, locatePlace, type Analyzed, type Place } from "../../../structure/identify"

export interface IdentifyTarget {
    entryId: string | null
    related: readonly string[]
    onRelate: (entry: JournalMentionDto, label: string) => void
}
interface Props {
    campaignId: string
    label: string
    text: string
    maxLength: number
    target?: IdentifyTarget
    pasted: number
    onPasteDone: () => void
    onMention: (mention: JournalMentionDto) => void
    onApply: (text: string) => void
}

/** A partir daqui um texto colado costuma citar gente: vale oferecer. */
const LONG_PASTE = 600
const SKIP = "nada"
const NEW = "novo:"
const newKind = (value: string) => (value.startsWith(NEW) ? (value.slice(NEW.length) as SheetKind) : null)
const kindLabel = (kind: IdentifiedDto["kind"]) => (kind === "catalog" ? "Catálogo" : JOURNAL_ENTRY_KIND_LABELS[kind])
const times = (count: number) => (count === 1 ? "1 vez" : `${count} vezes`)

/** Botão da barra do texto. A análise corre em segundo plano: o mestre fecha a janela, continua escrevendo e volta depois. */
export function IdentifyEntities({ campaignId, label, text, maxLength, target, pasted, onPasteDone, onMention, onApply }: Props) {
    const [id, setId] = useState<string | null>(null)
    /** O texto que foi para a análise: as posições das citações são dele. */
    const [analyzed, setAnalyzed] = useState<Analyzed>({ part: "", whole: "" })
    const [open, setOpen] = useState(false)
    const { result, start } = useIdentifyEntities(campaignId, id)
    const parts = identifyParts(text, STRUCTURE_LIMITS.identify)
    const analyze = (part: string) => {
        onPasteDone()
        setOpen(true)
        setAnalyzed({ part, whole: text })
        start.mutate({ text: part, entryId: target?.entryId ?? null }, { onSuccess: (data) => setId(data.id) })
    }
    const begin = () => {
        onPasteDone()
        if (id || parts.length !== 1) setOpen(true)
        else analyze(parts[0]!)
    }
    const running = start.isPending || result.data?.state === "running"
    if (!text.trim() && !id) return null
    return (
        <>
            {pasted >= LONG_PASTE && !id && (
                <span role="status" className="flex items-center gap-1 text-[11px] text-white/70">
                    Quer ligar os nomes do texto colado aos registros?
                    <button type="button" className="rounded p-0.5 text-white/60 outline-none hover:text-white focus-visible:ring-2 focus-visible:ring-primary/60" aria-label="Dispensar a sugestão" onClick={onPasteDone}>
                        <X className="size-3" aria-hidden />
                    </button>
                </span>
            )}
            <button type="button" aria-label={`${label}: ${id && !running ? "ver nomes encontrados" : "identificar nomes"}`} className="inline-flex items-center gap-1 rounded text-[11px] text-white/60 underline-offset-2 outline-none hover:text-white hover:underline focus-visible:ring-2 focus-visible:ring-primary/60" onClick={begin}>
                {running ? <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden /> : <ScanSearch className="size-3" aria-hidden />}
                {running ? "Procurando nomes…" : id ? "Ver nomes encontrados" : "Identificar nomes"}
            </button>
            {open && (
                <GlassModal open onOpenChange={(next) => !next && setOpen(false)}>
                    <GlassModalContent size="lg" className="max-h-[90dvh]" bodyClassName="space-y-4" data-testid="identify-dialog">
                        <GlassModalTitle>Nomes citados no texto</GlassModalTitle>
                        <GlassModalDescription>Escolha o que vira link. Nada muda até você aplicar.</GlassModalDescription>
                        {result.data ? (
                            <Review
                                key={result.data.id}
                                campaignId={campaignId}
                                data={result.data}
                                text={text}
                                analyzed={analyzed}
                                maxLength={maxLength}
                                target={target}
                                onMention={onMention}
                                onApply={onApply}
                                onAgain={() => {
                                    setId(null)
                                    if (parts.length === 1) analyze(parts[0]!)
                                }}
                                onDone={() => {
                                    setId(null)
                                    setOpen(false)
                                }}
                            />
                        ) : start.isPending || (id && result.isFetching) ? (
                            <p role="status" className="flex items-center gap-2 text-sm text-white/70">
                                <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> Lendo o texto…
                            </p>
                        ) : (
                            <>
                                {(start.isError || result.isError) && (
                                    <p role="alert" className="text-sm text-red-300">
                                        {apiErrorMessage(start.error ?? result.error, "Não foi possível analisar o texto. Tente de novo.")}
                                    </p>
                                )}
                                {parts.length > 1 && <p className="text-sm text-white/70">O texto é longo e vai em partes, uma análise de cada vez.</p>}
                                <div className="flex flex-wrap gap-2">
                                    {parts.map((part, i) => (
                                        <Button key={i} type="button" size="sm" variant="outline" onClick={() => analyze(part)}>
                                            {parts.length > 1 ? `Analisar a parte ${i + 1} de ${parts.length}` : "Tentar de novo"}
                                        </Button>
                                    ))}
                                </div>
                            </>
                        )}
                    </GlassModalContent>
                </GlassModal>
            )}
        </>
    )
}

/** Uma decisão do mestre: o nome no texto todo ou, com mais de um registro possível, só uma citação dele. */
interface Decision extends IdentifiedDto {
    key: string
    place?: Place
    /** Nome do campo para leitores de tela. */
    label: string
}
const decisionsOf = (row: IdentifiedDto): Decision[] =>
    row.places?.length ? row.places.map((place, i, { length }) => ({ ...row, key: `${row.text}@${place.start}`, place, count: 1, label: length > 1 ? `${row.text}, citação ${i + 1} de ${length}` : row.text })) : [{ ...row, key: row.text, label: row.text }]

const defaultOf = (row: IdentifiedDto) => row.chosen?.href ?? (row.options.length ? "" : SKIP)

function Review({ campaignId, data, text, analyzed, maxLength, target, onMention, onApply, onAgain, onDone }: { campaignId: string; data: IdentificationDto; text: string; analyzed: Analyzed; maxLength: number; target?: IdentifyTarget; onMention: (mention: JournalMentionDto) => void; onApply: (text: string) => void; onAgain: () => void; onDone: () => void }) {
    const { createQuietly } = useCampaignJournalActions(campaignId)
    const [picked, setPicked] = useState<Record<string, string>>({})
    /** Registros já criados aqui: se algo falhar no meio, tentar de novo não cria outra vez. */
    const [created, setCreated] = useState<Record<string, IdentifyOptionDto>>({})
    const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set())
    const [error, setError] = useState<string | null>(null)
    const [applying, setApplying] = useState(false)
    const optionsOf = (row: Decision) => (created[row.key] ? [created[row.key]!, ...row.options] : row.options)
    const valueOf = (row: Decision) => picked[row.key] ?? defaultOf(row)
    const relations = target ? data.relations.filter((row) => !target.related.includes(row.entryId)) : []
    const rows = data.mentions.flatMap(decisionsOf)
    const wanted = rows.filter((row) => ![SKIP, ""].includes(valueOf(row)))
    const related = relations.filter((row) => !skipped.has(row.entryId))
    const running = data.state === "running"

    const apply = async () => {
        setError(null)
        // O id de um registro novo tem sempre o mesmo tamanho: dá para saber antes de criar se o texto comporta os links.
        // Citação decidida sozinha só entra se continua no lugar: o texto pode ter mudado desde a análise.
        const placed = wanted.flatMap((row): (Decision & { at?: number })[] => {
            if (!row.place) return [row]
            const at = locatePlace(text, analyzed, row.text, row.place)
            return at === null ? [] : [{ ...row, at }]
        })
        const planned = placed.map((row) => ({ text: row.text, at: row.at, href: newKind(valueOf(row)) ? entryLink(newKind(valueOf(row))!, "0".repeat(24)) : valueOf(row) }))
        if (linkMentions(text, planned).text.length > maxLength) return setError("Com os links, o texto passa do tamanho permitido. Escolha menos nomes.")
        setApplying(true)
        const picks: { text: string; href: string; at?: number }[] = []
        const names = new Map<string, string>()
        try {
            for (const row of placed) {
                const value = valueOf(row)
                const kind = newKind(value)
                if (!kind) {
                    picks.push({ text: row.text, at: row.at, href: value })
                    continue
                }
                // Duas grafias do mesmo nome novo apontam para um registro só.
                const same = `${kind}:${row.name}`
                let href = names.get(same)
                if (!href) {
                    const entry = await createQuietly.mutateAsync(journalEntryInputSchema.parse({ kind, title: row.name }))
                    href = entryLink(kind, entry.id)
                    names.set(same, href)
                    onMention({ id: entry.id, kind, title: entry.title, status: null, portraitUrl: null })
                }
                const link = href
                setCreated((now) => ({ ...now, [row.key]: { href: link, title: row.name, kind } }))
                setPicked((now) => ({ ...now, [row.key]: link }))
                picks.push({ text: row.text, at: row.at, href })
            }
        } catch {
            // O aviso já saiu pela própria ação.
            setApplying(false)
            return setError("Nem todos os registros foram criados. O texto não mudou: aplique de novo para continuar de onde parou.")
        }
        for (const row of placed) {
            const option = optionsOf(row).find((other) => other.href === valueOf(row))
            const link = option && parseJournalLink(option.href)
            if (option && option.kind !== "catalog" && link && "entryId" in link) onMention({ id: link.entryId, kind: option.kind, title: option.title, status: null, portraitUrl: null })
        }
        const result = linkMentions(text, picks)
        if (result.linked) onApply(result.text)
        for (const row of related) target?.onRelate({ id: row.entryId, kind: row.kind, title: row.title, status: null, portraitUrl: null }, row.label)
        const done = [result.linked && `${result.linked === 1 ? "1 citação virou link" : `${result.linked} citações viraram links`}`, related.length && `${related.length === 1 ? "1 relação incluída" : `${related.length} relações incluídas`}`].filter(Boolean)
        if (done.length) toast.success(`${done.join(" e ")}. Falta salvar.`)
        if (wanted.length && !result.linked) toast.info("O texto mudou desde a análise e já não dá para saber que citações são essas. Identifique os nomes de novo.")
        else if (placed.length < wanted.length) toast.info("O texto mudou desde a análise: parte das citações escolhidas ficou como texto. Identifique os nomes de novo para ligá-las.")
        onDone()
    }

    const groups = [
        { title: "Mais de um registro com este nome", rows: rows.filter((row) => row.options.length > 0 && !row.chosen) },
        { title: "Já existem na campanha ou no catálogo", rows: rows.filter((row) => row.chosen) },
        { title: "Ainda não existem", rows: rows.filter((row) => !row.options.length) },
    ].filter((group) => group.rows.length > 0)
    return (
        <>
            {running && (
                <p role="status" className="flex items-center gap-2 text-sm text-white/70">
                    <Loader2 className="size-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden /> Procurando outros nomes. Você pode fechar e continuar escrevendo.
                </p>
            )}
            {data.state === "failed" && (
                <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-xs text-amber-100">
                    <span className="min-w-0 flex-1 basis-56">{data.failure} Os nomes que a campanha já conhece continuam abaixo.</span>
                    <Button type="button" size="sm" variant="ghost" onClick={onAgain}>
                        Tentar de novo
                    </Button>
                </div>
            )}
            {!running && !groups.length && !relations.length && <p className="text-sm text-white/65">Nenhum nome sem link foi encontrado.</p>}
            <div className="space-y-4" inert={applying}>
                {groups.map((group) => (
                    <section key={group.title} aria-label={group.title} className="space-y-2">
                        <h4 className="text-xs font-semibold text-white/80">{group.title}</h4>
                        <ul className="space-y-2">
                            {group.rows.map((row) => (
                                <li key={row.key} className="grid items-center gap-2 rounded-lg border border-white/10 p-2 sm:grid-cols-2">
                                    <span className="min-w-0 text-sm">
                                        <span className="block break-words text-white">{row.text}</span>
                                        {row.place && (
                                            <span className="block break-words text-xs text-white/70">
                                                …{row.place.before}
                                                <mark className="rounded bg-primary/30 px-0.5 text-white">{row.text}</mark>
                                                {row.place.after}…
                                            </span>
                                        )}
                                        <span className="text-xs text-white/50">
                                            {kindLabel(row.kind)} · {times(row.count)}
                                            {row.name !== row.text && ` · ${row.name}`}
                                        </span>
                                    </span>
                                    <Select value={valueOf(row)} onValueChange={(value) => setPicked((now) => ({ ...now, [row.key]: value }))}>
                                        <SelectTrigger aria-label={`O que fazer com ${row.label}`} className={cn(valueOf(row) === "" && "border-amber-400/50")}>
                                            <SelectValue placeholder="Escolha quem é" />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value={SKIP}>Deixar como texto</SelectItem>
                                            {optionsOf(row).map((option) => (
                                                <SelectItem key={option.href} value={option.href}>
                                                    {option.title} ({kindLabel(option.kind)}){option.excerpt && ` · ${option.excerpt}`}
                                                </SelectItem>
                                            ))}
                                            {row.kind !== "catalog" &&
                                                SHEET_KINDS.map((kind) => (
                                                    <SelectItem key={kind} value={`${NEW}${kind}`}>
                                                        Criar: {JOURNAL_ENTRY_KIND_LABELS[kind]}
                                                    </SelectItem>
                                                ))}
                                        </SelectContent>
                                    </Select>
                                </li>
                            ))}
                        </ul>
                    </section>
                ))}
                {relations.length > 0 && (
                    <section aria-label="Relações sugeridas" className="space-y-2">
                        <h4 className="text-xs font-semibold text-white/80">Relações sugeridas</h4>
                        <ul className="space-y-1.5">
                            {relations.map((row) => (
                                <li key={row.entryId}>
                                    <label className="flex items-center gap-2 text-sm">
                                        <Checkbox
                                            checked={!skipped.has(row.entryId)}
                                            onCheckedChange={(checked) =>
                                                setSkipped((now) => {
                                                    const next = new Set(now)
                                                    if (checked) next.delete(row.entryId)
                                                    else next.add(row.entryId)
                                                    return next
                                                })
                                            }
                                            aria-label={`Relacionar com ${row.title}`}
                                        />
                                        <span className="min-w-0 break-words">
                                            {row.title} {row.label && <span className="text-white/60">({row.label})</span>}
                                        </span>
                                    </label>
                                </li>
                            ))}
                        </ul>
                    </section>
                )}
            </div>
            {error && (
                <p role="alert" className="text-sm text-red-300">
                    {error}
                </p>
            )}
            <GlassModalFooter>
                <Button type="button" variant="ghost" disabled={applying} onClick={onDone}>
                    Descartar
                </Button>
                <Button type="button" disabled={running || applying || (!wanted.length && !related.length)} onClick={() => void apply()}>
                    {applying ? "Aplicando…" : "Aplicar no texto"}
                </Button>
            </GlassModalFooter>
        </>
    )
}
