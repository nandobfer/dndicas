import { useState } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { Building2, Layers, Loader2, Map as MapIcon, Plus, RefreshCw, TriangleAlert, Wrench } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/opex/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, DropdownMenuItem } from "@/components/ui/opex/dropdown-menu"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { cn } from "@/core/utils"
import { randomId } from "@/lib/random-id"
import { apiErrorMessage } from "@/lib/api"
import type { Campaign } from "../../types"
import type { BrokenScene, Scene, SceneProblem } from "../../scenes/schema"
import { isOnTable, problemText, shownAs, stateLabel } from "../../scenes/view"
import { useActivateScene } from "../../hooks/useActivateScene"
import { useCampaignScenes, type Command } from "../../hooks/useCampaignScenes"
import { ActivateSceneDialog } from "./ActivateSceneDialog"
import { PendingChanges } from "./PendingChanges"
import { SceneEditorWindow } from "./SceneEditorWindow"
import { CampaignPlaces } from "../floors/CampaignPlaces"
import { PlaceEditorWindow } from "../floors/PlaceEditorWindow"
import { useCampaignPlaces } from "../../hooks/useCampaignPlaces"
import { CardMenuTrigger } from "../preparation/CardMenuTrigger"
import { PreparationThumbnail } from "../preparation/PreparationThumbnail"
import { PreparationToolbar } from "../preparation/PreparationToolbar"
import { PreparationState, preparationStatus } from "../preparation/PreparationState"
import { SCENES_GRID, ScenesSkeleton } from "../preparation/PreparationSkeletons"

export function CampaignScenes({
    campaign,
    paused,
    visible,
    maps,
    create = false,
}: {
    campaign: Campaign
    paused: boolean
    visible: boolean
    maps: () => void
    create?: boolean
}) {
    const { list, save, locked, busy, requiredRevision, requireRevision, isCurrent } = useCampaignScenes(campaign, paused, { active: visible })
    const [editor, edit] = useState<{ scene?: Scene; broken?: BrokenScene } | undefined>(create ? {} : undefined)
    const places = useCampaignPlaces(campaign, visible),
        [placeEditor, editPlace] = useState<{ id?: string }>()
    const placeOf = (id: string) => places.items.find((p) => p.floors.some((f) => f.sceneId === id)),
        published = list.data?.published ?? []
    // Um pedido do Escudo também se confere aqui, mas só lá se repete: ele muda a partida, e não só o mapa.
    const activation = useActivateScene(campaign, { list, places, shows: (target) => !target.play })
    const [confirm, ask] = useState<{ cmd: Command; title: string; description: string; label: string }>(),
        [error, fail] = useState("")
    const writable = campaign.status === "active"
    function request(scene: Scene | BrokenScene, action: "delete" | "duplicate") {
        fail("")
        const label = action === "duplicate" ? "Duplicar" : "Excluir"
        const description =
            action === "duplicate"
                ? "A cópia fica fora da mesa até você ativá-la."
                : list.data?.active?.id === scene.id
                  ? "Todos ficam sem cena na mesa até você ativar outra. O mapa continua na biblioteca."
                  : "O mapa continua na biblioteca."
        ask({ cmd: { scene, action, operation: randomId(), version: list.data?.version }, label, title: `${label} · ${scene.name}?`, description })
    }
    /** Guarda o que não está na mesa numa cena nova, sem perguntar: nada do que existe muda. */
    async function copy(scene: Scene) {
        fail("")
        try {
            await save({ scene, action: "duplicate", operation: randomId(), version: list.data?.version })
            toast.success(`Guardado como “Cópia de ${scene.name}”.`)
        } catch (e) {
            fail(apiErrorMessage(e, "Não foi possível guardar a cópia. Tente de novo."))
        }
    }
    function resolve({ reason, sceneId }: SceneProblem) {
        const scene = list.data?.items.find((item) => item.id === sceneId),
            broken = list.data?.broken.find((item) => item.id === sceneId)
        if (broken) edit({ broken })
        else if (reason === "grid" || !scene) maps()
        else edit({ scene })
    }
    if (list.lost)
        return (
            <div hidden={!visible} className="pt-4">
                <p role="alert" className="rounded-xl border border-white/10 bg-white/5 p-4 text-sm text-white/70">
                    Acesso às cenas indisponível.
                </p>
            </div>
        )
    const items = list.data?.items ?? [],
        version = list.data?.version ?? 0,
        blocked = locked || !!activation.sending
    const status = preparationStatus({ loading: !!list.isLoading, error: !!list.paused && !list.data, count: items.length + (list.data?.broken.length ?? 0), filtered: false })
    return (
        <>
            <div hidden={!visible} className="space-y-4 pt-4">
                <PreparationToolbar
                    icon={Layers}
                    title="Cenas"
                    count={list.data ? items.length : undefined}
                    refreshing={!!list.isFetching && !list.isLoading}
                    actions={
                        writable && (
                            <>
                                <Button variant="secondary" disabled={locked || !places.ready || !items.length || !!placeEditor || !!editor} onClick={() => editPlace({})}>
                                    <Building2 />
                                    Novo lugar
                                </Button>
                                <Button disabled={locked || !!editor || !!placeEditor} onClick={() => edit({})}>
                                    <Plus />
                                    Nova cena
                                </Button>
                            </>
                        )
                    }
                />
                {list.paused && list.data && (
                    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
                        <TriangleAlert className="size-4 shrink-0" aria-hidden />
                        <span className="mr-auto">Atualização pausada. As alterações ficam bloqueadas até a lista voltar a responder.</span>
                        <Button size="sm" variant="outline" onClick={() => void list.refetch()}>
                            <RefreshCw />
                            Tentar novamente
                        </Button>
                    </div>
                )}
                <CampaignPlaces
                    places={places}
                    published={published}
                    locked={locked || !!placeEditor || !!editor || !writable}
                    edit={(id) => editPlace({ id })}
                />
                <PreparationState
                    status={status}
                    loading={<ScenesSkeleton />}
                    error={{
                        title: "Atualização pausada.",
                        description: "Não foi possível consultar as cenas. Verifique a conexão e tente de novo.",
                        onRetry: () => void list.refetch(),
                        retrying: !!list.isFetching,
                    }}
                    empty={{
                        icon: Layers,
                        title: "Nenhuma cena ainda.",
                        description: "Crie uma cena com um mapa calibrado para começar.",
                        action: writable && !locked ? { label: "Nova cena", onClick: () => edit({}) } : undefined,
                        secondaryAction: { label: "Ir para Mapas", onClick: maps, variant: "outline" },
                    }}
                >
                    <div className={SCENES_GRID}>
                        <AnimatePresence initial={false} mode="popLayout">
                            {items.map((scene) => {
                                const current = scene.state === "active",
                                    onTable = isOnTable(scene),
                                    shown = shownAs(scene),
                                    place = placeOf(scene.id),
                                    stale = scene.revision < (requiredRevision[scene.id] ?? 0),
                                    problems = onTable ? [] : scene.missing,
                                    sending = activation.sending?.sceneId === scene.id
                                return (
                                    <motion.article
                                        key={scene.id}
                                        layout
                                        initial={{ opacity: 0, y: 8 }}
                                        animate={{ opacity: 1, y: 0 }}
                                        exit={{ opacity: 0, scale: 0.97 }}
                                        transition={{ duration: 0.18, ease: "easeOut" }}
                                        aria-label={shown.name}
                                        className={cn(
                                            "flex flex-col overflow-hidden rounded-2xl border bg-black/20",
                                            current ? "border-primary ring-1 ring-primary" : "border-white/15",
                                        )}
                                    >
                                        <PreparationThumbnail src={shown.thumbnail} alt={shown.name}>
                                            <span
                                                className={cn(
                                                    "absolute left-2 top-2 rounded-full px-3 py-1 text-xs font-medium backdrop-blur-md",
                                                    current
                                                        ? "bg-primary text-primary-foreground"
                                                        : scene.state === "pending"
                                                          ? "border border-amber-400/40 bg-black/70 text-amber-100"
                                                          : "border border-white/20 bg-black/70 text-white",
                                                )}
                                            >
                                                {stateLabel(scene)}
                                            </span>
                                            {writable && (
                                                <DropdownMenu>
                                                    <DropdownMenuTrigger asChild>
                                                        <CardMenuTrigger label={`Ações de ${shown.name}`} disabled={blocked} />
                                                    </DropdownMenuTrigger>
                                                    <DropdownMenuContent align="end">
                                                        <DropdownMenuItem onSelect={() => request(scene, "duplicate")}>Duplicar</DropdownMenuItem>
                                                        <DropdownMenuItem onSelect={() => request(scene, "delete")}>Excluir</DropdownMenuItem>
                                                    </DropdownMenuContent>
                                                </DropdownMenu>
                                            )}
                                        </PreparationThumbnail>
                                        <div className="flex flex-1 flex-col gap-2 p-3">
                                            <h3 className="line-clamp-2 break-words font-semibold leading-snug" title={shown.name}>
                                                {shown.name}
                                            </h3>
                                            <p className="flex items-center gap-1.5 truncate text-sm text-muted-foreground">
                                                <MapIcon className="size-3.5 shrink-0" aria-hidden />
                                                <span className="truncate">
                                                    {shown.mapName} · v{shown.mapVersion}
                                                </span>
                                            </p>
                                            {place && (
                                                <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                                                    <Building2 className="size-3.5 shrink-0" aria-hidden />
                                                    <span className="truncate">
                                                        {place.name} · {place.floors.find((f) => f.sceneId === scene.id)?.name}
                                                    </span>
                                                </p>
                                            )}
                                            {writable && onTable && <PendingChanges scene={scene} version={version} locked={blocked} busy={busy} save={save} copy={() => void copy(scene)} />}
                                            {!onTable && scene.pending && !problems.length && <p className="text-xs text-white/60">O que você preparou vale na próxima ativação.</p>}
                                            {problems.length > 0 && (
                                                <ul className="space-y-1.5" aria-label="O que falta para ativar">
                                                    {problems.map((problem) => (
                                                        <li key={problem.sceneId + problem.reason} className="flex flex-wrap items-center gap-2 text-xs text-amber-100">
                                                            <span className="min-w-0 flex-1 break-words">{problemText(problem)}</span>
                                                            {writable && (
                                                                <Button size="sm" variant="outline" disabled={blocked || !!editor || !!placeEditor} onClick={() => resolve(problem)}>
                                                                    {problem.reason === "grid" ? "Abrir mapas" : problem.reason === "map" ? "Escolher mapa" : "Resolver"}
                                                                </Button>
                                                            )}
                                                        </li>
                                                    ))}
                                                </ul>
                                            )}
                                            {writable && (
                                                <div className="mt-auto flex flex-wrap gap-2 pt-1 pointer-coarse:[&>button]:min-h-11">
                                                    {(scene.state === "ready" || scene.state === "floor") && (
                                                        <Button size="sm" className="flex-1" disabled={blocked || !places.ready || !!activation.failure?.unknown} onClick={() => activation.activate({ sceneId: scene.id })}>
                                                            {sending && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}
                                                            {scene.state === "floor" ? "Mostrar este andar" : "Ativar cena"}
                                                        </Button>
                                                    )}
                                                    <Button
                                                        size="sm"
                                                        variant="secondary"
                                                        className={cn((current || scene.state === "pending") && "flex-1")}
                                                        disabled={!!editor || !!placeEditor || blocked || stale}
                                                        onClick={() => {
                                                            if (isCurrent(scene)) edit({ scene })
                                                        }}
                                                    >
                                                        <Wrench />
                                                        {onTable ? "Editar" : "Preparar"}
                                                    </Button>
                                                    {stale && !editor && (
                                                        <Button size="sm" variant="outline" onClick={() => void list.refetch()}>
                                                            <RefreshCw />
                                                            Atualizar cena
                                                        </Button>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    </motion.article>
                                )
                            })}
                        </AnimatePresence>
                    </div>
                </PreparationState>
                {writable && !!list.data?.broken.length && (
                    <section aria-label="Cenas sem mapa" className="space-y-2 rounded-xl border border-amber-400/25 bg-amber-500/10 p-3 text-sm">
                        <h3 className="font-medium text-amber-100">Cenas sem mapa</h3>
                        <ul className="space-y-1.5">
                            {list.data.broken.map((scene) => (
                                <li key={scene.id} className="flex flex-wrap items-center gap-2">
                                    <span className="min-w-0 flex-1 break-words">{scene.name}</span>
                                    <Button size="sm" variant="outline" disabled={blocked || !!editor || !!placeEditor} onClick={() => edit({ broken: scene })}>
                                        Escolher mapa
                                    </Button>
                                    <Button size="sm" variant="ghost" disabled={blocked} aria-label={`Excluir ${scene.name}`} onClick={() => request(scene, "delete")}>
                                        Excluir
                                    </Button>
                                </li>
                            ))}
                        </ul>
                    </section>
                )}
                {activation.failure && (
                    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-rose-300">
                        <span className="mr-auto">{activation.failure.message}</span>
                        <Button size="sm" variant="outline" disabled={blocked} onClick={() => (activation.failure!.unknown ? activation.check() : activation.activate(activation.failure!.target))}>
                            {activation.failure.unknown ? "Conferir a mesa" : "Tentar de novo"}
                        </Button>
                    </div>
                )}
                {error && !confirm && (
                    <p role="alert" className="text-sm text-rose-300">
                        {error}
                    </p>
                )}
            </div>
            {editor && writable && (
                <SceneEditorWindow
                    campaign={campaign}
                    initial={editor.scene}
                    broken={editor.broken}
                    table={list.data && editor.scene && list.data.published.includes(editor.scene.id) ? list.data.version : undefined}
                    visible={visible}
                    maps={maps}
                    close={() => edit(undefined)}
                    save={save}
                    locked={locked}
                    busy={busy}
                    onDiscarded={requireRevision}
                    reload={async () => {
                        const r = await list.refetch()
                        return !r.isError ? r.data?.items.find((i) => i.id === editor.scene?.id && isCurrent(i)) : undefined
                    }}
                />
            )}
            {placeEditor && writable && (
                <PlaceEditorWindow
                    id={placeEditor.id}
                    places={places}
                    scenes={items}
                    published={published}
                    locked={locked}
                    visible={visible}
                    close={() => editPlace(undefined)}
                />
            )}
            {confirm && (
                <ConfirmDialog
                    open
                    onOpenChange={() => ask(undefined)}
                    title={confirm.title}
                    description={confirm.description}
                    confirmLabel={confirm.label}
                    variant={confirm.cmd.action === "delete" ? "destructive" : "default"}
                    pending={busy}
                    onConfirm={async () => {
                        try {
                            await save(confirm.cmd)
                            ask(undefined)
                        } catch (e) {
                            fail(apiErrorMessage(e, "Falha na operação. Confira a biblioteca e tente novamente."))
                        }
                    }}
                >
                    {error && <p role="alert">{error}</p>}
                </ConfirmDialog>
            )}
            <ActivateSceneDialog activation={activation} />
        </>
    )
}
