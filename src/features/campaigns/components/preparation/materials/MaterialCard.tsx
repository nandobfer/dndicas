"use client"

import { Download, FilePlus2, Folder, Pencil, RotateCcw, Sparkles, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { GlassDropdownMenu, GlassDropdownMenuContent, GlassDropdownMenuItem, GlassDropdownMenuTrigger } from "@/components/ui/glass-dropdown-menu"
import { ACTIVE_VERSIONS, FAILURE_LABELS, FINAL_FAILURES, MATERIAL_CATEGORY_LABELS, MATERIAL_KIND_LABELS, MATERIAL_PRIORITY_LABELS } from "../../../materials/constants"
import type { MaterialDto, VersionDto } from "../../../materials/types"
import { CardMenuTrigger } from "../CardMenuTrigger"
import { countsText, KIND_ICON, pendingText, plural, ProgressBar, skippedTotal, StateChip } from "./materials-ui"

export interface MaterialHandlers {
    editable: boolean
    /** O serviço que lê este tipo está no ar: áudio usa a transcrição; o resto, o Leitor de materiais. */
    canRead: (version: Pick<VersionDto, "kind">) => boolean
    busy: boolean
    open: (id: string) => void
    edit: (material: MaterialDto) => void
    replace: (material: MaterialDto) => void
    remove: (material: MaterialDto) => void
    retry: (id: string, version: number) => void
    read: (versions: string[]) => void
    join: (material: MaterialDto) => void
    keep: (material: MaterialDto) => void
    fileUrl: (id: string, version: number) => string
}
/** Repetir adianta: houve falha e ela não é do próprio arquivo. */
export const canRetry = ({ state, failure, counts }: VersionDto) => (state === "failed" && !(failure && FINAL_FAILURES.includes(failure))) || (state === "partial" && counts.failed > 0)

/** `version`: a que está aberta; sem ela, a atual. */
export function MaterialMenu({ material, version = material.current.version, handlers, trigger }: { material: MaterialDto; version?: number; handlers: MaterialHandlers; trigger: React.ReactNode }) {
    const { editable, edit, replace, remove, fileUrl } = handlers
    return (
        <GlassDropdownMenu>
            <GlassDropdownMenuTrigger asChild>{trigger}</GlassDropdownMenuTrigger>
            <GlassDropdownMenuContent align="end">
                {editable && (
                    <>
                        <GlassDropdownMenuItem onSelect={() => edit(material)}>
                            <Pencil className="size-4" aria-hidden /> Editar
                        </GlassDropdownMenuItem>
                        {material.kind !== "archive" && (
                            <GlassDropdownMenuItem onSelect={() => replace(material)}>
                                <FilePlus2 className="size-4" aria-hidden /> Enviar nova versão
                            </GlassDropdownMenuItem>
                        )}
                    </>
                )}
                <GlassDropdownMenuItem asChild>
                    <a href={fileUrl(material.id, version)} download>
                        <Download className="size-4" aria-hidden /> Baixar original
                    </a>
                </GlassDropdownMenuItem>
                {editable && (
                    <GlassDropdownMenuItem onSelect={() => remove(material)}>
                        <Trash2 className="size-4" aria-hidden /> Excluir
                    </GlassDropdownMenuItem>
                )}
            </GlassDropdownMenuContent>
        </GlassDropdownMenu>
    )
}

/** Progresso, falha e o que o mestre pode fazer com uma versão. */
export function VersionStatus({ material, version, handlers }: { material: Pick<MaterialDto, "id" | "title">; version: VersionDto; handlers: MaterialHandlers }) {
    const { state, counts, pending, failure } = version
    const reading = ACTIVE_VERSIONS.includes(state)
    const { editable, busy } = handlers
    const text = countsText(version)
    const skipped = skippedTotal(version)
    const unread = version.skippedCounts.unread ?? 0
    return (
        <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-white/60">
                <StateChip version={version} />
                {text && <span>{text}</span>}
            </div>
            {reading && counts.total > 0 && <ProgressBar value={Math.round(((counts.done + counts.unreadable + counts.failed) / counts.total) * 100)} label={`Leitura de ${material.title}`} />}
            {failure && !reading && <p className="text-xs text-amber-200">{FAILURE_LABELS[failure]}</p>}
            {skipped > 0 && (
                <p className="text-xs text-amber-200">
                    {skipped === 1 ? "1 item do compactado ficou de fora." : `${skipped.toLocaleString("pt-BR")} itens do compactado ficaram de fora.`}
                    {unread > 0 && ` ${plural(unread, ["não foi examinado", "não foram examinados"])}.`}
                </p>
            )}
            {editable && pending && handlers.canRead(version) && (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => handlers.read([version.id])}>
                    <Sparkles aria-hidden /> Ler {pendingText(pending)} com IA
                </Button>
            )}
            {editable && canRetry(version) && (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => handlers.retry(material.id, version.version)}>
                    <RotateCcw aria-hidden /> {state === "partial" ? "Ler de novo o que falhou" : "Tentar de novo"}
                </Button>
            )}
        </div>
    )
}

export function MaterialCard({ material, handlers }: { material: MaterialDto; handlers: MaterialHandlers }) {
    const { current, next, similar } = material
    const Icon = KIND_ICON[material.kind]
    return (
        <article aria-label={material.title} className="relative flex h-full flex-col gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 transition-colors focus-within:border-primary/50 hover:border-primary/50">
            <MaterialMenu material={material} handlers={handlers} trigger={<CardMenuTrigger label={`Opções de ${material.title}`} />} />
            <div className="flex gap-3 pr-11">
                <span className="grid size-11 shrink-0 place-items-center rounded-lg border border-white/10 bg-black/30 text-primary">
                    <Icon className="size-5" aria-hidden />
                </span>
                <div className="min-w-0 space-y-1">
                    {/* O título cobre o cartão; os botões ficam por cima. */}
                    <button type="button" onClick={() => handlers.open(material.id)} className="block w-full break-words text-left text-sm font-semibold text-white outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-primary">
                        {material.title}
                    </button>
                    <p className="text-xs text-white/60">
                        {MATERIAL_KIND_LABELS[material.kind]} · {MATERIAL_CATEGORY_LABELS[material.category]}
                        {material.categoryBy === "suggested" && <span className="text-white/40"> (sugerida)</span>}
                        {material.priority !== "normal" && ` · prioridade ${MATERIAL_PRIORITY_LABELS[material.priority].toLowerCase()}`}
                        {current.version > 1 && ` · versão ${current.version}`}
                    </p>
                    {material.folder && (
                        <p className="flex items-center gap-1 text-xs text-white/50">
                            <Folder className="size-3 shrink-0" aria-hidden /> <span className="truncate">{material.folder}</span>
                        </p>
                    )}
                </div>
            </div>
            <div className="pointer-events-none relative space-y-3 [&_a]:pointer-events-auto [&_button]:pointer-events-auto">
                <VersionStatus material={material} version={current} handlers={handlers} />
                {next && (
                    <div className="space-y-1.5 rounded-lg border border-white/10 bg-black/20 p-2">
                        <p className="text-xs font-medium text-white/80">Nova versão ({next.version})</p>
                        <VersionStatus material={material} version={next} handlers={handlers} />
                    </div>
                )}
                {similar && handlers.editable && (
                    <div className="space-y-2 rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-xs text-amber-100">
                        <p>Parece outra versão de “{similar.title}”.</p>
                        <div className="flex flex-wrap gap-2">
                            <Button size="sm" variant="outline" disabled={handlers.busy} onClick={() => handlers.join(material)}>
                                É outra versão
                            </Button>
                            <Button size="sm" variant="ghost" disabled={handlers.busy} onClick={() => handlers.keep(material)}>
                                São diferentes
                            </Button>
                        </div>
                    </div>
                )}
            </div>
        </article>
    )
}
