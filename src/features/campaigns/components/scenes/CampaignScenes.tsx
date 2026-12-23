import { useState } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { Building2, Layers, Map as MapIcon, Plus, RefreshCw, TriangleAlert, Wrench } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, DropdownMenuItem } from "@/components/ui/opex/dropdown-menu"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { cn } from "@/core/utils"
import { randomId } from "@/lib/random-id"
import { apiErrorCode, apiErrorMessage } from "@/lib/api"
import type { Campaign } from "../../types"
import { publicationOf, publishText } from "../../scenes/publish"
import type { Library, Scene } from "../../scenes/schema"
import type { Place } from "../../floors/schema"
import { useCampaignScenes, type Command } from "../../hooks/useCampaignScenes"
import { MasterOnlyCheck } from "../preparation/scene-prep/MasterOnlyCheck"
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
    const [editor, edit] = useState<{ scene?: Scene } | undefined>(create ? {} : undefined)
    const places = useCampaignPlaces(campaign, visible),
        [placeEditor, editPlace] = useState<{ id?: string }>()
    const placeOf = (id: string) => places.items.find((p) => p.floors.some((f) => f.sceneId === id)),
        published = list.data?.published ?? []
    const [confirm, ask] = useState<{ cmd: Command; title: string; description: string; label: string; secret: string[] }>(),
        [allowed, allow] = useState(false),
        [error, fail] = useState("")
    const active = list.data?.active
    const writable = campaign.status === "active"
    /** O que a janela mostra fica guardado com o comando: a confirmação vale para isso, e não para o que a lista virar depois. */
    function confirmation(scene: Scene, action: "delete" | "activate" | "duplicate", library: Library | undefined, rows: Place[]) {
        const active = library?.active
        const place = rows.find((p) => p.floors.some((f) => f.sceneId === scene.id))
        const going = action === "activate" ? publicationOf(scene, place, library?.items ?? []) : undefined
        const current = active?.id === scene.id
        const label = action === "duplicate" ? "Duplicar" : action === "delete" ? "Excluir" : current ? "Publicar alterações" : "Ativar cena"
        const description =
            action === "duplicate"
                ? "A cópia ficará em preparação."
                : action === "delete"
                  ? current
                      ? "Todos ficarão sem uma cena publicada até a próxima ativação. O mapa continuará na biblioteca."
                      : "O mapa continuará na biblioteca."
                  : publishText(active, place)
        return {
            cmd: { scene, action, operation: randomId(), version: library?.version, publication: going?.stamp },
            label,
            title: `${label} · ${scene.name}?`,
            description,
            secret: going?.secret ?? [],
        }
    }
    function request(scene: Scene, action: "delete" | "activate" | "duplicate") {
        fail("")
        allow(false)
        ask(confirmation(scene, action, list.data, places.items))
    }
    /** Algo mudou com a janela aberta: ela passa a mostrar o que há agora e pergunta de novo. */
    async function askAgain(asked: Command) {
        allow(false)
        const [library, rows] = await Promise.all([list.refetch(), places.refetch()])
        const scene = library.data?.items.find((item) => item.id === asked.scene?.id)
        if (scene && rows.data) ask((prev) => (prev?.cmd === asked ? confirmation(scene, "activate", library.data, rows.data) : prev))
    }
    if (list.lost)
        return (
            <div hidden={!visible} className="pt-4">
                <p role="alert" className="rounded-xl border border-white/10 bg-white/5 p-4 text-sm text-white/70">
                    Acesso às cenas indisponível.
                </p>
            </div>
        )
    const items = list.data?.items ?? []
    const status = preparationStatus({ loading: !!list.isLoading, error: !!list.paused && !list.data, count: items.length, filtered: false })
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
                        title: "Nenhuma cena preparada.",
                        description: "Crie uma cena com um mapa calibrado para começar.",
                        action: writable && !locked ? { label: "Nova cena", onClick: () => edit({}) } : undefined,
                        secondaryAction: { label: "Ir para Mapas", onClick: maps, variant: "outline" },
                    }}
                >
                    <div className={SCENES_GRID}>
                        <AnimatePresence initial={false} mode="popLayout">
                            {items.map((scene) => {
                                const current = scene.id === active?.id,
                                    place = placeOf(scene.id),
                                    onTable = !current && published.includes(scene.id),
                                    stale = scene.revision < (requiredRevision[scene.id] ?? 0),
                                    changed = current && active.revision !== scene.revision
                                return (
                                    <motion.article
                                        key={scene.id}
                                        layout
                                        initial={{ opacity: 0, y: 8 }}
                                        animate={{ opacity: 1, y: 0 }}
                                        exit={{ opacity: 0, scale: 0.97 }}
                                        transition={{ duration: 0.18, ease: "easeOut" }}
                                        aria-label={scene.name}
                                        className={cn(
                                            "flex flex-col overflow-hidden rounded-2xl border bg-black/20",
                                            current ? "border-primary ring-1 ring-primary" : "border-white/15",
                                        )}
                                    >
                                        {changed && (
                                            <div className="flex items-center gap-3 border-b border-primary/40 bg-primary/10 p-3">
                                                {/* eslint-disable-next-line @next/next/no-img-element -- publicação privada */}
                                                <img src={active.thumbnail} alt={active.name} className="h-14 w-20 shrink-0 rounded object-contain" />
                                                <div className="min-w-0 text-sm">
                                                    <span className="font-semibold text-primary">Ativa</span>
                                                    <p className="truncate">Na mesa: {active.name}</p>
                                                    <p className="truncate text-xs">{active.mapName} · v{active.mapVersion}</p>
                                                </div>
                                            </div>
                                        )}
                                        <PreparationThumbnail src={scene.thumbnail} alt={scene.name}>
                                            <span
                                                className={cn(
                                                    "absolute left-2 top-2 rounded-full px-3 py-1 text-xs font-medium backdrop-blur-md",
                                                    current && !changed ? "bg-primary text-primary-foreground" : "border border-white/20 bg-black/70 text-white",
                                                )}
                                            >
                                                {current && !changed ? "Ativa" : onTable ? "Na mesa" : "Em preparação"}
                                            </span>
                                            {writable && (
                                                <DropdownMenu>
                                                    <DropdownMenuTrigger asChild>
                                                        <CardMenuTrigger label={`Ações de ${scene.name}`} disabled={locked} />
                                                    </DropdownMenuTrigger>
                                                    <DropdownMenuContent align="end">
                                                        <DropdownMenuItem onSelect={() => request(scene, "duplicate")}>Duplicar</DropdownMenuItem>
                                                        <DropdownMenuItem onSelect={() => request(scene, "delete")}>Excluir</DropdownMenuItem>
                                                    </DropdownMenuContent>
                                                </DropdownMenu>
                                            )}
                                        </PreparationThumbnail>
                                        <div className="flex flex-1 flex-col gap-2 p-3">
                                            <h3 className="line-clamp-2 break-words font-semibold leading-snug" title={scene.name}>
                                                {scene.name}
                                            </h3>
                                            <p className="flex items-center gap-1.5 truncate text-sm text-muted-foreground">
                                                <MapIcon className="size-3.5 shrink-0" aria-hidden />
                                                <span className="truncate">
                                                    {scene.mapName} · v{scene.mapVersion}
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
                                            {changed && <p className="text-xs text-amber-400">Alterações não publicadas</p>}
                                            {writable && (
                                                <div className="mt-auto flex flex-wrap gap-2 pt-1">
                                                    {(!current || changed) && (
                                                        <Button size="sm" className="flex-1" disabled={locked} onClick={() => request(scene, "activate")}>
                                                            {changed ? "Publicar alterações" : "Ativar cena"}
                                                        </Button>
                                                    )}
                                                    <Button
                                                        size="sm"
                                                        variant="secondary"
                                                        className={cn(current && !changed && "flex-1")}
                                                        disabled={!!editor || !!placeEditor || locked || stale}
                                                        onClick={() => {
                                                            if (isCurrent(scene)) edit({ scene })
                                                        }}
                                                    >
                                                        <Wrench />
                                                        Preparar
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
                    confirmDisabled={!!confirm.secret.length && !allowed}
                    onConfirm={async () => {
                        try {
                            await save({ ...confirm.cmd, confirmed: allowed })
                            ask(undefined)
                        } catch (e) {
                            fail(apiErrorMessage(e, "Falha na operação. Confira a biblioteca e tente novamente."))
                            if (apiErrorCode(e) === "PUBLICATION_CHANGED") await askAgain(confirm.cmd)
                        }
                    }}
                >
                    <MasterOnlyCheck names={confirm.secret} checked={allowed} onChange={allow} />
                    {error && <p role="alert">{error}</p>}
                </ConfirmDialog>
            )}
        </>
    )
}
