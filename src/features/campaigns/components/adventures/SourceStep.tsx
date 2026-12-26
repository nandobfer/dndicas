"use client"

import { useId } from "react"
import { BookCopy } from "lucide-react"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { COPY_VERSION_LABELS, COPY_VERSIONS, type CopyVersion } from "../../adventures/constants"
import type { useCopyContent, useCopySources } from "../../hooks/useAdventures"
import type { CampaignFormat } from "../../format/constants"
import { FormatSelector } from "../FormatFields"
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
    onFormat,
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
    /** Só ao criar pela lista: o formato fica ao lado de como começar. */
    format?: CampaignFormat
    onFormat: (format: CampaignFormat) => void
}) {
    const id = useId()
    const rows = (sources.data ?? []).filter((row) => row.id !== exclude)
    // As aventuras primeiro: foram guardadas para isto.
    const options = [...rows.filter((row) => row.kind === "adventure"), ...rows.filter((row) => row.kind !== "adventure")]
    const missing = content.data?.originalMissing
    return (
        <div className="space-y-4">
            {blank && <NewCampaignStart value="copy" onChange={(value) => value === "blank" && blank()} />}
            {format && <FormatSelector value={format} onChange={onFormat} />}
            {fixed ? (
                <p className="text-sm text-white/80">
                    A partir de <strong className="text-white">{fixed.name}</strong>.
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
                                    {`${row.name} · ${row.kind === "adventure" ? "Aventura" : "Campanha"}${row.status === "archived" ? " arquivada" : ""}`}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>
            ) : (
                <EmptyState icon={BookCopy} title="Nada para copiar ainda" description="Abra a preparação de uma campanha sua e escolha “Salvar como aventura”." />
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
                </div>
            )}
        </div>
    )
}
