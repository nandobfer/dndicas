"use client"

import { useMemo, useState, type DragEvent } from "react"
import { AlertTriangle, FileStack, Plus, Scale, SearchX, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { SearchInput } from "@/components/ui/search-input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { cn } from "@/core/utils"
import { apiErrorMessage } from "@/lib/api"
import { formatAttachmentSize } from "@/lib/attachments"
import { isReading, materialFile, useMaterialActions, useMaterials } from "../../../hooks/useCampaignMaterials"
import { lostAccess } from "../../../hooks/useCampaignWorld"
import { droppedFiles, useMaterialUploads } from "../../../hooks/useMaterialUploads"
import { MATERIAL_LIMITS, type MaterialCategory } from "../../../materials/constants"
import { formatPlace } from "../../../materials/references"
import type { MaterialDto, MaterialRef, VersionDto } from "../../../materials/types"
import type { Campaign } from "../../../types"
import { PreparationState, preparationStatus } from "../PreparationState"
import { PreparationToolbar } from "../PreparationToolbar"
import type { PreparationNavigation } from "../preparation-navigation"
import { AddMaterialsDialog } from "./AddMaterialsDialog"
import { MaterialCard, type MaterialHandlers } from "./MaterialCard"
import { CategorySelect, ConflictsDialog, DeleteMaterialDialog, EditMaterialDialog, ReadDialog } from "./MaterialDialogs"
import { MaterialSearchResults } from "./MaterialSearchResults"
import { MATERIALS_GRID, MaterialsGridSkeleton } from "./MaterialsSkeletons"
import { MaterialUploadList } from "./MaterialUploadList"
import { pendingText, plural } from "./materials-ui"
import { MaterialViewer } from "./viewer/MaterialViewer"

const ALL = "all"
const STATUSES = { reading: "Em leitura", attention: "Pedem atenção", read: "Lidos" } as const
type StatusFilter = keyof typeof STATUSES
const shownVersions = ({ current, next }: MaterialDto) => (next ? [current, next] : [current])
const needsAttention = (material: MaterialDto) => !!material.similar || shownVersions(material).some(({ state }) => state === "waiting" || state === "partial" || state === "failed")
const inStatus = (material: MaterialDto, status: StatusFilter) => (status === "reading" ? isReading(material) : status === "attention" ? needsAttention(material) : material.current.counts.done > 0)

type Dialog = { type: "add" | "conflicts" } | { type: "edit" | "replace" | "remove"; material: MaterialDto } | { type: "read"; versions: string[] }

/** Materiais da campanha (DND-127): o mestre envia, acompanha a leitura, organiza, pesquisa e abre cada fonte no ponto citado. */
export function MaterialsView({ campaign, navigation, active }: { campaign: Campaign; navigation: PreparationNavigation; active: boolean }) {
    const { location, go } = navigation
    const query = useMaterials(campaign.id, active)
    const actions = useMaterialActions(campaign.id)
    const uploads = useMaterialUploads(campaign.id)
    const [dialog, setDialog] = useState<Dialog | null>(null)
    const data = query.isError && lostAccess(query.error) ? undefined : query.data
    const editable = Boolean(data?.canEdit)
    const close = () => setDialog(null)
    const open = (ref: MaterialRef, term?: string) => {
        close()
        go({ area: "materiais", material: ref.materialId, version: ref.version, place: formatPlace(ref), fromProposal: false, fromHistory: false, ...(term !== undefined ? { term: term.slice(0, MATERIAL_LIMITS.queryMax) } : {}) })
    }
    const handlers: MaterialHandlers = {
        editable,
        canRead: ({ kind }) => Boolean(kind === "audio" ? data?.ai.speech.available : data?.ai.available),
        busy: actions.retry.isPending || actions.join.isPending || actions.patch.isPending,
        open: (material) => go({ material, version: null, place: null, fromProposal: false, fromHistory: false }),
        edit: (material) => setDialog({ type: "edit", material }),
        replace: (material) => setDialog({ type: "replace", material }),
        remove: (material) => setDialog({ type: "remove", material }),
        retry: (id, version) => actions.retry.mutate({ id, version }),
        read: (versions) => setDialog({ type: "read", versions }),
        join: ({ id, revision, similar }) => similar && actions.join.mutate({ id, revision, target: similar.id }),
        keep: ({ id, revision }) => actions.patch.mutate({ id, revision, dismissSimilar: true }),
        fileUrl: (id, version) => materialFile(campaign.id, id, version, true),
    }
    return (
        <div className="space-y-4 pt-4">
            {location.material ? (
                <MaterialViewer key={location.material} campaign={campaign} id={location.material} navigation={navigation} handlers={handlers} actions={actions} />
            ) : (
                <MaterialsList data={data} query={query} navigation={navigation} active={active} handlers={handlers} uploads={uploads} show={setDialog} onOpen={open} campaignId={campaign.id} />
            )}
            {dialog?.type === "add" && <AddMaterialsDialog actions={actions} onFiles={uploads.add} onClose={close} />}
            {dialog?.type === "replace" && <AddMaterialsDialog actions={actions} replace={dialog.material} onFiles={uploads.add} onClose={close} />}
            {dialog?.type === "edit" && <EditMaterialDialog material={dialog.material} actions={actions} onClose={close} />}
            {dialog?.type === "remove" && <DeleteMaterialDialog material={dialog.material} actions={actions} onClose={close} onDeleted={() => go({ material: null, version: null, place: null }, { replace: true })} />}
            {dialog?.type === "read" && <ReadDialog campaignId={campaign.id} versions={dialog.versions} actions={actions} onClose={close} />}
            {dialog?.type === "conflicts" && <ConflictsDialog campaignId={campaign.id} editable={editable} actions={actions} onOpen={open} onClose={close} />}
        </div>
    )
}

function MaterialsList({
    campaignId,
    data,
    query,
    navigation: { location, go },
    active,
    handlers,
    uploads,
    show,
    onOpen,
}: {
    campaignId: string
    data: ReturnType<typeof useMaterials>["data"]
    query: ReturnType<typeof useMaterials>
    navigation: PreparationNavigation
    active: boolean
    handlers: MaterialHandlers
    uploads: ReturnType<typeof useMaterialUploads>
    show: (dialog: Dialog) => void
    onOpen: (ref: MaterialRef) => void
}) {
    const [category, setCategory] = useState<MaterialCategory | null>(null)
    const [status, setStatus] = useState<StatusFilter | null>(null)
    const [folder, setFolder] = useState<string | null>(null)
    const [over, setOver] = useState(false)
    const { editable } = handlers
    const items = useMemo(() => data?.items ?? [], [data])
    const folders = useMemo(() => [...new Set(items.map((item) => item.folder).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR")), [items])
    // A pasta pode sumir (material movido ou excluído) enquanto é o filtro.
    const inFolder = folder !== null && folders.includes(folder) ? folder : null
    const shown = items.filter((item) => (!category || item.category === category) && (!status || inStatus(item, status)) && (!inFolder || item.folder === inFolder || item.folder.startsWith(`${inFolder}/`)))
    const searching = location.term.trim().length >= MATERIAL_LIMITS.queryMin
    const waiting = items.flatMap(shownVersions).filter((version): version is VersionDto & { pending: NonNullable<VersionDto["pending"]> } => version.state === "waiting" && !!version.pending && handlers.canRead(version))
    const total = waiting.reduce((sum, { pending }) => ({ pages: sum.pages + pending.pages, seconds: sum.seconds + pending.seconds }), { pages: 0, seconds: 0 })
    const clear = () => {
        setCategory(null)
        setStatus(null)
        setFolder(null)
    }
    const drop = (event: DragEvent) => {
        event.preventDefault()
        setOver(false)
        if (editable) void droppedFiles(event.dataTransfer).then((files) => files.length && uploads.add(files))
    }
    return (
        <div
            className={cn("space-y-4 rounded-2xl", over && "outline-dashed outline-2 outline-offset-4 outline-primary")}
            onDragOver={(event) => {
                if (!editable || !event.dataTransfer.types.includes("Files")) return
                event.preventDefault()
                setOver(true)
            }}
            onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget as Node | null) && setOver(false)}
            onDrop={drop}
        >
            <PreparationToolbar
                icon={FileStack}
                title="Materiais"
                count={data && items.length}
                refreshing={query.isFetching && !query.isPending}
                filters={
                    <div className="w-full min-w-44 sm:w-72">
                        <SearchInput value={location.term} maxLength={MATERIAL_LIMITS.queryMax} onChange={(term) => go({ term })} placeholder="Pesquisar no texto..." aria-label="Pesquisar dentro dos materiais" />
                    </div>
                }
                actions={
                    <>
                        {data && data.conflicts > 0 && (
                            <Button size="sm" variant="outline" onClick={() => show({ type: "conflicts" })}>
                                <Scale aria-hidden /> {plural(data.conflicts, ["conflito", "conflitos"])}
                            </Button>
                        )}
                        {editable && items.some(({ current }) => current.counts.done > 0) && (
                            <Button size="sm" variant="outline" onClick={() => go({ area: "estruturar" })}>
                                <Sparkles aria-hidden /> Estruturar campanha
                            </Button>
                        )}
                        {editable && (
                            <Button size="sm" onClick={() => show({ type: "add" })}>
                                <Plus aria-hidden /> Adicionar
                            </Button>
                        )}
                    </>
                }
            />
            <MaterialUploadList uploads={uploads} />
            {data?.ai.reason && items.length > 0 && (
                <p className="flex items-start gap-2 rounded-xl border border-amber-400/25 bg-amber-500/10 p-3 text-sm text-amber-100">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> {data.ai.reason} O texto que já está nos arquivos continua sendo lido.
                </p>
            )}
            {data?.ai.speech.reason && items.some(({ kind }) => kind === "audio") && (
                <p className="flex items-start gap-2 rounded-xl border border-amber-400/25 bg-amber-500/10 p-3 text-sm text-amber-100">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> {data.ai.speech.reason}
                </p>
            )}
            {waiting.length > 0 && editable && (
                <div className="flex flex-wrap items-center gap-3 rounded-xl border border-primary/40 bg-primary/10 p-3 text-sm text-white">
                    <Sparkles className="size-4 shrink-0 text-primary" aria-hidden />
                    <p className="min-w-0 flex-1 basis-56">
                        {pendingText(total)} em {plural(waiting.length, ["material", "materiais"])} só dá para ler com IA. Passou do limite automático e espera a sua confirmação.
                    </p>
                    <Button size="sm" onClick={() => show({ type: "read", versions: waiting.slice(0, MATERIAL_LIMITS.batchFiles).map(({ id }) => id) })}>
                        Ler com IA
                    </Button>
                </div>
            )}
            {items.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                    <CategorySelect className="h-9 w-48" value={category} onChange={setCategory} all="Toda categoria" />
                    {!searching && (
                        <>
                            <Select value={status ?? ALL} onValueChange={(value) => setStatus(value === ALL ? null : (value as StatusFilter))}>
                                <SelectTrigger className="h-9 w-44" aria-label="Leitura">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value={ALL}>Toda leitura</SelectItem>
                                    {Object.entries(STATUSES).map(([value, label]) => (
                                        <SelectItem key={value} value={value}>
                                            {label}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                            {folders.length > 0 && (
                                <Select value={inFolder ?? ALL} onValueChange={(value) => setFolder(value === ALL ? null : value)}>
                                    <SelectTrigger className="h-9 w-52" aria-label="Pasta">
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value={ALL}>Toda pasta</SelectItem>
                                        {folders.map((value) => (
                                            <SelectItem key={value} value={value}>
                                                {value}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            )}
                        </>
                    )}
                    {data && (
                        <p className="ml-auto text-xs text-white/50">
                            {formatAttachmentSize(data.usage.bytes)} de {formatAttachmentSize(data.usage.limit)}
                        </p>
                    )}
                </div>
            )}
            {searching ? (
                <MaterialSearchResults campaignId={campaignId} term={location.term} category={category} enabled={active} onOpen={onOpen} onClear={() => go({ term: "" })} />
            ) : (
                <PreparationState
                    status={preparationStatus({ loading: !data && !query.isError, error: !data && query.isError, count: shown.length, filtered: items.length > 0 })}
                    loading={<MaterialsGridSkeleton />}
                    error={{ title: "Não foi possível carregar os materiais.", description: query.isError ? apiErrorMessage(query.error, "Verifique a conexão e tente de novo.") : undefined, onRetry: () => void query.refetch(), retrying: query.isFetching }}
                    empty={{
                        icon: FileStack,
                        title: "Nenhum material ainda.",
                        description: editable ? "Envie o livro da aventura, mapas, notas, áudios ou links. Cada um é lido e fica pesquisável, e só você vê." : "A campanha foi arquivada sem materiais.",
                        ...(editable ? { action: { label: "Adicionar materiais", onClick: () => show({ type: "add" }) } } : {}),
                    }}
                    noResults={{ icon: SearchX, title: "Nenhum material com estes filtros.", action: { label: "Limpar filtros", variant: "outline", onClick: clear } }}
                >
                    <ul className={MATERIALS_GRID} aria-label="Materiais">
                        {shown.map((material) => (
                            <li key={material.id}>
                                <MaterialCard material={material} handlers={handlers} />
                            </li>
                        ))}
                    </ul>
                </PreparationState>
            )}
        </div>
    )
}
