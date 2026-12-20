import { useState } from "react"
import { MoreHorizontal, Layers, Plus } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, DropdownMenuItem } from "@/components/ui/opex/dropdown-menu"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { randomId } from "@/lib/random-id"
import { apiErrorMessage } from "@/lib/api"
import type { Campaign } from "../../types"
import type { Scene } from "../../scenes/schema"
import { useCampaignScenes, type Command } from "../../hooks/useCampaignScenes"
import { SceneEditorWindow } from "./SceneEditorWindow"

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
    const { list, save, locked, busy } = useCampaignScenes(campaign, paused)
    const [editor, edit] = useState<{ scene?: Scene } | undefined>(create ? {} : undefined)
    const [requiredRevision, requireRevision] = useState<Record<string, number>>({})
    const [confirm, ask] = useState<{ cmd: Command; title: string; description: string; label: string }>(),
        [error, fail] = useState("")
    const active = list.data?.active
    const writable = campaign.status === "active"
    function request(scene: Scene, action: "delete" | "activate" | "duplicate") {
        const current = active?.id === scene.id
        const label = action === "duplicate" ? "Duplicar" : action === "delete" ? "Excluir" : current ? "Publicar alterações" : "Ativar cena"
        const description =
            action === "duplicate"
                ? "A cópia ficará em preparação."
                : action === "delete"
                  ? current
                      ? "Todos ficarão sem uma cena publicada até a próxima ativação. O mapa continuará na biblioteca."
                      : "O mapa continuará na biblioteca."
                  : active
                    ? `A publicação substituirá “${active.name}” na mesa de todos os participantes.`
                    : "Esta cena ficará visível para todos os participantes."
        fail("")
        ask({
            cmd: { scene, action, operation: randomId(), version: list.data?.version },
            label,
            title: `${label} · ${scene.name}?`,
            description,
        })
    }
    if (list.lost) return <p role="alert">Acesso às cenas indisponível.</p>
    return (
        <>
            <div hidden={!visible} className="space-y-4 pt-4">
                <div className="flex flex-wrap items-center gap-2">
                    <Layers className="text-primary" />
                    <h2 className="mr-auto font-semibold">Cenas · {list.data?.items.length ?? 0}</h2>
                    {writable && (
                        <Button disabled={locked || !!editor} onClick={() => edit({})}>
                            <Plus />
                            Nova cena
                        </Button>
                    )}
                </div>
                {list.paused ? (
                    <p role="alert">
                        Atualização pausada. <Button onClick={() => void list.refetch()}>Tentar novamente</Button>
                    </p>
                ) : list.isLoading ? (
                    "Carregando cenas…"
                ) : !list.data?.items.length ? (
                    <p className="rounded-xl border border-dashed p-8 text-center text-muted-foreground">
                        Crie uma cena com um mapa calibrado para começar.
                    </p>
                ) : null}
                <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-4">
                    {list.data?.items.map((scene) => {
                        const current = scene.id === active?.id,
                            stale = scene.revision < (requiredRevision[scene.id] ?? 0),
                            changed = current && active.revision !== scene.revision
                        return (
                            <article
                                key={scene.id}
                                className={`overflow-hidden rounded-2xl border bg-black/20 ${current ? "border-primary ring-1 ring-primary" : "border-white/15"}`}
                            >
                                {changed && (
                                    <div className="flex items-center gap-3 border-b border-primary/40 bg-primary/10 p-3">
                                        {/* eslint-disable-next-line @next/next/no-img-element -- publicação privada */}
                                        <img src={active.thumbnail} alt={active.name} className="h-14 w-20 rounded object-contain" />
                                        <div className="min-w-0 text-sm">
                                            <span className="font-semibold text-primary">Ativa</span>
                                            <p className="truncate">Na mesa: {active.name}</p>
                                            <p className="truncate text-xs">{active.mapName} · v{active.mapVersion}</p>
                                        </div>
                                    </div>
                                )}
                                <div className="relative bg-black/30">
                                    {/* eslint-disable-next-line @next/next/no-img-element -- miniatura privada */}
                                    <img src={scene.thumbnail} alt={scene.name} className="aspect-video w-full object-contain" loading="lazy" />
                                    <span
                                        className={`absolute left-2 top-2 rounded-full px-3 py-1 text-xs ${current && !changed ? "bg-primary text-primary-foreground" : "bg-black/75 text-white"}`}
                                    >
                                        {current && !changed ? "Ativa" : "Em preparação"}
                                    </span>
                                </div>
                                <div className="space-y-2 p-3">
                                    <h3 className="truncate font-semibold">{scene.name}</h3>
                                    <p className="truncate text-sm text-muted-foreground">
                                        {scene.mapName} · v{scene.mapVersion}
                                    </p>
                                    {changed && <p className="text-xs text-amber-400">Alterações não publicadas</p>}
                                    {writable && (
                                        <div className="flex flex-wrap gap-1">
                                            <Button size="sm" variant="secondary" disabled={!!editor || locked || stale} onClick={() => edit({ scene })}>
                                                Preparar
                                            </Button>
                                            {stale && !editor && (
                                                <Button size="sm" variant="secondary" onClick={() => void list.refetch()}>
                                                    Atualizar cena
                                                </Button>
                                            )}
                                            {(!current || changed) && (
                                                <Button size="sm" disabled={locked} onClick={() => request(scene, "activate")}>
                                                    {changed ? "Publicar alterações" : "Ativar cena"}
                                                </Button>
                                            )}
                                            <DropdownMenu>
                                                <DropdownMenuTrigger asChild>
                                                    <Button variant="ghost" size="sm" disabled={locked} aria-label={`Ações de ${scene.name}`}>
                                                        <MoreHorizontal />
                                                    </Button>
                                                </DropdownMenuTrigger>
                                                <DropdownMenuContent>
                                                    <DropdownMenuItem onSelect={() => request(scene, "duplicate")}>Duplicar</DropdownMenuItem>
                                                    <DropdownMenuItem onSelect={() => request(scene, "delete")}>Excluir</DropdownMenuItem>
                                                </DropdownMenuContent>
                                            </DropdownMenu>
                                        </div>
                                    )}
                                </div>
                            </article>
                        )
                    })}
                </div>
                {error && !confirm && <p role="alert">{error}</p>}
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
                    onDiscarded={(id, revision) => requireRevision((prev) => ({ ...prev, [id]: Math.max(prev[id] ?? 0, revision) }))}
                    reload={async () => {
                        const r = await list.refetch()
                        return !r.isError ? r.data?.items.find((i) => i.id === editor.scene?.id && i.revision >= (requiredRevision[i.id] ?? 0)) : undefined
                    }}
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
        </>
    )
}
