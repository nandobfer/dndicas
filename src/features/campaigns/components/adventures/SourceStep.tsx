"use client"

import { useId } from "react"
import { BookCopy } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { sourceLabel } from "../../adventures/labels"
import { COPY_VERSION_LABELS, COPY_VERSIONS, type CopyVersion } from "../../adventures/constants"
import type { CopyCompareDto, CopyContentDto } from "../../adventures/types"
import type { useCopyContent, useCopySources } from "../../hooks/useAdventures"
import { CAMPAIGN_FORMAT_LABELS, type CampaignFormat } from "../../format/constants"
import { FormatSelector } from "../FormatFields"
import { PlainRow, RefList } from "./copy-ui"
import { NewCampaignStart } from "./NewCampaignStart"

const VERSION_TEXTS: Record<CopyVersion, string> = {
    original: "O plano como você o confirmou na primeira vez e os registros como estavam antes da primeira partida.",
    prepared: "O que está preparado agora, com as suas correções. O que o grupo viveu fica de fora.",
}

export function SourceStep({
    fixed,
    sources,
    exclude,
    sourceId,
    onSource,
    version,
    onVersion,
    content,
    blank,
    format,
    chosen = false,
    onFormat,
    replay = false,
}: {
    fixed?: { id: string; name: string }
    sources: ReturnType<typeof useCopySources>
    exclude?: string
    sourceId: string | null
    onSource: (id: string) => void
    version: CopyVersion
    onVersion: (version: CopyVersion) => void
    content: ReturnType<typeof useCopyContent>
    blank?: () => void
    /** Só ao criar pela lista: o formato fica ao lado de como começar. Nulo: nem o mestre nem a origem o disseram. */
    format?: CampaignFormat | null
    /** Foi o mestre que o escolheu: a origem não manda mais nele. */
    chosen?: boolean
    onFormat: (format: CampaignFormat) => void
    /** Jogar novamente (DND-179): mostra o que mudou entre as versões e de onde a aventura veio. */
    replay?: boolean
}) {
    const id = useId()
    const rows = (sources.data ?? []).filter((row) => row.id !== exclude)
    // As aventuras primeiro: foram guardadas para isto.
    const options = [...rows.filter((row) => row.kind === "adventure"), ...rows.filter((row) => row.kind !== "adventure")]
    const missing = content.data?.originalMissing
    const origin = replay ? content.data?.origin : null
    /** O mestre foi da aventura para a campanha de onde ela veio. */
    const moved = fixed && sourceId !== fixed.id
    return (
        <div className="space-y-4">
            {blank && <NewCampaignStart value="copy" onChange={(value) => value === "blank" && blank()} />}
            {fixed ? (
                <p className="text-sm text-white/80">
                    A partir de <strong className="text-white">{moved ? (content.data?.source.name ?? "…") : fixed.name}</strong>.
                    {moved && (
                        <Button type="button" size="sm" variant="ghost" className="ml-1 h-7 px-2 text-xs" onClick={() => onSource(fixed.id)}>
                            Voltar para “{fixed.name}”
                        </Button>
                    )}
                </p>
            ) : sources.isPending ? (
                <Skeleton className="h-10 w-full rounded-xl" />
            ) : sources.isError ? (
                <ErrorState title="Não foi possível carregar suas aventuras e campanhas" onRetry={() => void sources.refetch()} />
            ) : options.length ? (
                <div className="space-y-1.5">
                    <p id={`${id}-source`} className="text-xs font-semibold">
                        Aventura ou campanha de origem
                    </p>
                    <Select value={sourceId ?? ""} onValueChange={onSource}>
                        <SelectTrigger aria-labelledby={`${id}-source`}>
                            <SelectValue placeholder="Escolha de onde copiar" />
                        </SelectTrigger>
                        <SelectContent>
                            {options.map((row) => (
                                <SelectItem key={row.id} value={row.id}>
                                    {`${row.name} · ${sourceLabel(row)}`}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>
            ) : (
                <EmptyState icon={BookCopy} title="Nada para copiar ainda" description="Abra a preparação de uma campanha sua e escolha “Salvar como aventura”." />
            )}
            {format !== undefined && (
                <div className="space-y-1.5">
                    <FormatSelector value={format} onChange={onFormat} />
                    <p role="status" className="text-xs text-white/60">
                        {formatNote(content.data, chosen)}
                    </p>
                </div>
            )}
            {sourceId && (
                <div className="space-y-2">
                    <p id={`${id}-version`} className="text-xs font-semibold">
                        Versão
                    </p>
                    <OptionTabs aria-labelledby={`${id}-version`} className="max-w-md" value={version} onChange={onVersion} options={COPY_VERSIONS.map((value) => ({ value, label: COPY_VERSION_LABELS[value], disabled: value === "original" && !!missing }))} />
                    <p className="text-sm text-white/70">{VERSION_TEXTS[version]}</p>
                    {missing && <p className="text-sm text-amber-200">{missing}</p>}
                    {content.isPending ? (
                        <div role="status" aria-label="Lendo a preparação" className="space-y-2">
                            <Skeleton className="h-4 w-64" />
                            <Skeleton className="h-4 w-44" />
                        </div>
                    ) : content.isError ? (
                        <ErrorState title="Não foi possível ler a preparação" onRetry={() => void content.refetch()} />
                    ) : (
                        !content.data.items.length && <p className="text-sm text-amber-200">Não há nada preparado para copiar aqui.</p>
                    )}
                    {origin && (
                        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-white/80">
                            <p className="min-w-0 flex-1 basis-56">
                                Esta aventura foi guardada de “{origin.name}”{origin.version && `, na versão ${COPY_VERSION_LABELS[origin.version].toLowerCase()}`}. Para escolher entre as duas versões dela, parta da campanha.
                            </p>
                            <Button type="button" size="sm" variant="outline" onClick={() => onSource(origin.id)}>
                                Partir da campanha
                            </Button>
                        </div>
                    )}
                    {replay && content.data?.compare && <Compare changes={content.data.compare} />}
                </div>
            )}
        </div>
    )
}

/** De onde veio o formato que está marcado (DND-182). */
function formatNote(origin: CopyContentDto | undefined, chosen: boolean): string {
    if (!origin) return chosen ? "Vale o formato que você escolheu, seja qual for a origem." : "O formato vem da origem que você escolher. Dá para trocar."
    const { source, format } = origin
    if (chosen) return format ? `“${source.name}” foi guardada como ${CAMPAIGN_FORMAT_LABELS[format]}. Vale o formato que você escolheu.` : "Vale o formato que você escolheu."
    return format ? `Veio de “${source.name}”: confirme ou troque.` : `“${source.name}” não diz se era uma campanha ou uma one-shot. Escolha para poder criar.`
}

/** O que as correções do mestre mudaram, da versão original para a revisada. */
function Compare({ changes }: { changes: CopyCompareDto }) {
    const lists = [
        { title: "Entraram depois", rows: changes.added },
        { title: "Saíram", rows: changes.removed },
        { title: "Mudaram no plano e no roteiro", rows: changes.changed },
        { title: "Mudaram no Diário", rows: changes.entries },
    ].filter(({ rows }) => rows.length)
    if (!lists.length) return <p className="text-sm text-white/70">As duas versões têm o mesmo conteúdo.</p>
    return (
        <div className="space-y-2">
            <p className="text-xs font-semibold">O que mudou da original para a revisada</p>
            {lists.map(({ title, rows }) => (
                <RefList key={title} title={title}>
                    {rows.map((name, i) => (
                        <PlainRow key={i} label={name || "Sem título"} note="" />
                    ))}
                </RefList>
            ))}
        </div>
    )
}
