"use client"
import { lazy, Suspense, useState } from "react"
import { AnimatePresence, motion } from "framer-motion"
import {
    Archive,
    CalendarClock,
    ChevronLeft,
    ChevronRight,
    Eye,
    Grid3x3,
    Info,
    Loader2,
    Map as MapIcon,
    Pencil,
    Ruler,
    SearchX,
    Sparkles,
    TriangleAlert,
    Upload,
} from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, DropdownMenuItem } from "@/components/ui/opex/dropdown-menu"
import { SearchInput } from "@/components/ui/search-input"
import { cn } from "@/core/utils"
import { randomId } from "@/lib/random-id"
import { useCampaignMaps } from "../../hooks/useCampaignMaps"
import type { Campaign } from "../../types"
import type { MapItem } from "../../maps/schema"
import { CorrectMapDialog } from "../preparation/scene-prep/CorrectMapDialog"
import { ExposureChip } from "../preparation/scene-prep/ExposureReview"
import { MapUploadDialog } from "./MapUploadDialog"
import { CardMenuTrigger } from "../preparation/CardMenuTrigger"
import { PreparationThumbnail } from "../preparation/PreparationThumbnail"
import { PreparationToolbar } from "../preparation/PreparationToolbar"
import { PreparationState, preparationStatus } from "../preparation/PreparationState"
import { MAPS_GRID, MapsSkeleton } from "../preparation/PreparationSkeletons"
const Editor = lazy(() => import("@/features/campaigns/components/maps/MapEditorWindow"))
const Battlemap = lazy(() => import("../battlemaps/BattlemapWindow"))
const labels = { archive: "Arquivar", restore: "Restaurar", duplicate: "Duplicar" }
const PAGE_SIZE = 12

/** Status compacto enquanto uma janela pesada (editor, battlemap) carrega. */
export function OpeningStatus({ label }: { label: string }) {
    return (
        <div
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-black/40 px-3 py-1.5 text-xs text-white/70"
        >
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
            {label}
        </div>
    )
}

export function CampaignMaps({ campaign, paused, visible }: { campaign: Campaign; paused: boolean; visible: boolean }) {
    const lib = useCampaignMaps(campaign, paused, { active: visible }),
        { list, busy, page } = lib
    const [editing, open] = useState<{ map: MapItem; view: boolean }>(),
        [battle, prepare] = useState<{ mapId: string; versionId: string } | null>(),
        [correcting, correct] = useState<MapItem>(),
        [upload, send] = useState<{ map?: MapItem }>(),
        [confirm, ask] = useState<{ map: MapItem; action: keyof typeof labels; operation: string }>(),
        [error, fail] = useState(""),
        // A busca é recriada ao ser limpa por fora: o SearchInput reenviaria o texto antigo pelo debounce.
        [searchKey, resetSearch] = useState(0)
    if (lib.forbidden)
        return (
            <div hidden={!visible} className="pt-4">
                <p role="alert" className="rounded-xl border border-white/10 bg-white/5 p-4 text-sm text-white/70">
                    Acesso à biblioteca indisponível.
                </p>
            </div>
        )
    const active = campaign.status === "active",
        locked = paused || list.isError || busy,
        items = list.data?.items ?? [],
        total = list.data?.total ?? 0,
        pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
    const status = preparationStatus({
        loading: list.isLoading,
        error: list.isError,
        count: items.length,
        filtered: !!lib.q || lib.status === "archived" || page > 1,
    })
    function done(map: MapItem) {
        send(undefined)
        open({ map, view: false })
        lib.filter("active")
        lib.search("")
        resetSearch((k) => k + 1)
    }
    return (
        <>
            <div hidden={!visible} className="space-y-4 pt-4">
                {active && battle !== undefined && (
                    <Suspense fallback={<OpeningStatus label="Abrindo preparação do battlemap" />}>
                        <Battlemap campaign={campaign} source={battle ?? undefined} close={() => prepare(undefined)} />
                    </Suspense>
                )}
                <PreparationToolbar
                    icon={MapIcon}
                    title="Mapas"
                    count={list.isLoading || list.isError ? undefined : total}
                    refreshing={lib.refreshing}
                    filters={
                        <>
                            <div className="w-full min-w-44 sm:w-64">
                                <SearchInput
                                    key={searchKey}
                                    placeholder="Buscar mapa"
                                    aria-label="Buscar mapa"
                                    maxLength={120}
                                    value={lib.q}
                                    onChange={lib.search}
                                    debounceMs={300}
                                />
                            </div>
                            <OptionTabs
                                aria-label="Exibir mapas"
                                value={lib.status}
                                onChange={lib.filter}
                                options={[
                                    { label: "Ativos", value: "active" },
                                    { label: "Arquivados", value: "archived" },
                                ]}
                            />
                        </>
                    }
                    actions={
                        active && (
                            <>
                                <Button variant="outline" disabled={locked || !!editing} onClick={() => prepare(null)}>
                                    <Sparkles />
                                    Gerar mapa com IA
                                </Button>
                                <Button disabled={locked || !!editing} onClick={() => send({})}>
                                    <Upload />
                                    Enviar mapa
                                </Button>
                            </>
                        )
                    }
                />
                <AnimatePresence initial={false}>
                    {editing && (
                        <motion.p
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: "auto" }}
                            exit={{ opacity: 0, height: 0 }}
                            className="flex items-center gap-2 overflow-hidden rounded-xl border border-sky-400/20 bg-sky-500/10 px-3 py-2 text-sm text-sky-100"
                        >
                            <Info className="size-4 shrink-0" aria-hidden />
                            Feche o editor de {editing.map.name} para abrir ou alterar outro mapa.
                        </motion.p>
                    )}
                </AnimatePresence>
                <PreparationState
                    status={status}
                    loading={<MapsSkeleton />}
                    error={{
                        title: "Biblioteca indisponível.",
                        description: "Salvamento pausado até a lista de mapas voltar a responder.",
                        onRetry: () => void list.refetch(),
                        retrying: list.isFetching,
                    }}
                    empty={{
                        icon: MapIcon,
                        title: "Nenhum mapa ainda.",
                        description: active
                            ? "Envie um mapa para preparar a grade da sua aventura, ou gere um com IA."
                            : "A campanha está encerrada: os mapas ficam disponíveis só para leitura.",
                        action: active && !locked ? { label: "Enviar mapa", onClick: () => send({}) } : undefined,
                        secondaryAction: active && !locked ? { label: "Gerar mapa com IA", onClick: () => prepare(null) } : undefined,
                    }}
                    noResults={
                        lib.q
                            ? {
                                  icon: SearchX,
                                  title: "Nenhum mapa encontrado.",
                                  description: `Nenhum mapa corresponde a “${lib.q}”.`,
                                  action: { label: "Limpar busca", onClick: () => {
                                      lib.search("")
                                      resetSearch((k) => k + 1)
                                  }, variant: "outline" },
                              }
                            : lib.status === "archived"
                              ? {
                                    icon: Archive,
                                    title: "Nenhum mapa arquivado.",
                                    description: "Os mapas arquivados aparecem aqui e podem ser restaurados.",
                                    action: { label: "Ver ativos", onClick: () => lib.filter("active"), variant: "outline" },
                                }
                              : {
                                    icon: MapIcon,
                                    title: "Nenhum mapa nesta página.",
                                    action: { label: "Voltar à primeira página", onClick: () => lib.go(1), variant: "outline" },
                                }
                    }
                >
                    <div
                        aria-busy={lib.refreshing || undefined}
                        className={cn("space-y-4 transition-opacity duration-200", lib.refreshing && "opacity-60")}
                    >
                        <div className={MAPS_GRID}>
                            <AnimatePresence initial={false} mode="popLayout">
                                {items.map((map) => {
                                    const editable = active && map.status === "active"
                                    return (
                                        <motion.article
                                            key={map.id}
                                            layout
                                            initial={{ opacity: 0, y: 8 }}
                                            animate={{ opacity: 1, y: 0 }}
                                            exit={{ opacity: 0, scale: 0.97 }}
                                            transition={{ duration: 0.18, ease: "easeOut" }}
                                            aria-label={map.name}
                                            className="flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-white/5 shadow-lg transition-colors hover:border-primary/60"
                                        >
                                            <PreparationThumbnail src={map.thumbnail} alt={map.name}>
                                                <span className="absolute left-2 top-2 rounded-full border border-white/20 bg-black/60 px-2 py-0.5 text-xs font-semibold text-white backdrop-blur-md">
                                                    v{map.version}
                                                    {map.video && " · Vídeo"}
                                                </span>
                                                {active && (
                                                    <DropdownMenu>
                                                        <DropdownMenuTrigger asChild>
                                                            <CardMenuTrigger label={`Ações de ${map.name}`} disabled={locked || !!editing} />
                                                        </DropdownMenuTrigger>
                                                        <DropdownMenuContent align="end">
                                                            {editable && (
                                                                <>
                                                                    <DropdownMenuItem
                                                                        onSelect={() =>
                                                                            map.calibrated && map.grid.enabled
                                                                                ? prepare({ mapId: map.id, versionId: map.versionId })
                                                                                : open({ map, view: false })
                                                                        }
                                                                    >
                                                                        Detectar paredes e portas
                                                                    </DropdownMenuItem>
                                                                    <DropdownMenuItem
                                                                        onSelect={() => prepare({ mapId: map.id, versionId: map.versionId })}
                                                                    >
                                                                        Revisar geometria · Aplicar à cena
                                                                    </DropdownMenuItem>
                                                                    <DropdownMenuItem onSelect={() => open({ map, view: true })}>
                                                                        Visualizar
                                                                    </DropdownMenuItem>
                                                                    <DropdownMenuItem onSelect={() => correct(map)}>Corrigir imagem · Quem pode ver</DropdownMenuItem>
                                                                    <DropdownMenuItem onSelect={() => send({ map })}>Substituir arquivo</DropdownMenuItem>
                                                                </>
                                                            )}
                                                            {(editable ? (["duplicate", "archive"] as const) : (["restore"] as const)).map(
                                                                (action) => (
                                                                    <DropdownMenuItem
                                                                        key={action}
                                                                        onSelect={() => {
                                                                            fail("")
                                                                            ask({ map, action, operation: randomId() })
                                                                        }}
                                                                    >
                                                                        {labels[action]}
                                                                    </DropdownMenuItem>
                                                                ),
                                                            )}
                                                        </DropdownMenuContent>
                                                    </DropdownMenu>
                                                )}
                                            </PreparationThumbnail>
                                            <div className="flex flex-1 flex-col gap-3 p-4">
                                                <h3 className="line-clamp-2 break-words font-semibold leading-snug" title={map.name}>
                                                    {map.name}
                                                </h3>
                                                <ExposureChip exposure={map.exposure} className="self-start" />
                                                <ul className="space-y-1 text-xs text-white/70">
                                                    <li className="flex items-center gap-1.5">
                                                        <Ruler className="size-3.5 shrink-0 text-white/45" aria-hidden />
                                                        {map.width} × {map.height} px
                                                    </li>
                                                    <li className="flex items-center gap-1.5">
                                                        {!map.calibrated ? (
                                                            <>
                                                                <TriangleAlert className="size-3.5 shrink-0 text-amber-300" aria-hidden />
                                                                <span className="text-amber-300">Calibração pendente</span>
                                                            </>
                                                        ) : (
                                                            <>
                                                                <Grid3x3 className="size-3.5 shrink-0 text-white/45" aria-hidden />
                                                                {map.grid.enabled
                                                                    ? `${+map.grid.size.toFixed(3)} px · ${map.grid.distance} ${map.grid.unit}`
                                                                    : "Sem grade"}
                                                            </>
                                                        )}
                                                    </li>
                                                    <li className="flex items-center gap-1.5">
                                                        <CalendarClock className="size-3.5 shrink-0 text-white/45" aria-hidden />
                                                        Atualizado em {new Date(map.updatedAt).toLocaleString("pt-BR")}
                                                    </li>
                                                </ul>
                                                <Button
                                                    className="mt-auto w-full"
                                                    variant={editable ? "default" : "secondary"}
                                                    disabled={!!editing}
                                                    onClick={() => open({ map, view: !editable })}
                                                >
                                                    {editable ? <Pencil /> : <Eye />}
                                                    {editable ? "Editar" : "Visualizar"}
                                                </Button>
                                            </div>
                                        </motion.article>
                                    )
                                })}
                            </AnimatePresence>
                        </div>
                        {(page > 1 || total > PAGE_SIZE) && (
                            <nav aria-label="Páginas de mapas" className="flex items-center justify-center gap-3">
                                <Button variant="outline" size="sm" disabled={page === 1} onClick={() => lib.go(page - 1)}>
                                    <ChevronLeft />
                                    Anterior
                                </Button>
                                <span className="text-sm tabular-nums text-white/70" aria-live="polite">
                                    Página {page} de {pages}
                                </span>
                                <Button variant="outline" size="sm" disabled={page * PAGE_SIZE >= total} onClick={() => lib.go(page + 1)}>
                                    Próxima
                                    <ChevronRight />
                                </Button>
                            </nav>
                        )}
                    </div>
                </PreparationState>
            </div>
            {confirm && (
                <ConfirmDialog
                    open
                    pending={busy}
                    title={`${labels[confirm.action]} ${confirm.map.name}?`}
                    description={error || "As versões anteriores serão preservadas."}
                    confirmLabel={labels[confirm.action]}
                    onOpenChange={() => ask(undefined)}
                    onConfirm={() =>
                        void lib
                            .save(confirm)
                            .then(() => {
                                ask(undefined)
                                lib.go(1)
                            })
                            .catch((e) => fail(e.message))
                    }
                />
            )}
            {correcting && <CorrectMapDialog campaignId={campaign.id} map={correcting} onClose={() => correct(undefined)} />}
            {upload && (
                <MapUploadDialog {...upload} save={lib.save} busy={busy} cancel={lib.cancel} close={() => send(undefined)} done={done} />
            )}
            {editing && (
                <Suspense fallback={<OpeningStatus label="Abrindo editor" />}>
                    <Editor
                        {...editing}
                        reload={lib.reload}
                        save={lib.save}
                        busy={busy}
                        paused={paused || list.isError}
                        close={() => open(undefined)}
                    />
                </Suspense>
            )}
        </>
    )
}
