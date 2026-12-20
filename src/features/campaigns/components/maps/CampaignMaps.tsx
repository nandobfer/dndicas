"use client"
import { lazy, Suspense, useState } from "react"
import { MoreHorizontal, Map as MapIcon, Upload } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, DropdownMenuItem } from "@/components/ui/opex/dropdown-menu"
import { randomId } from "@/lib/random-id"
import { useCampaignMaps } from "../../hooks/useCampaignMaps"
import type { Campaign } from "../../types"
import type { MapItem } from "../../maps/schema"
import { MapUploadDialog } from "./MapUploadDialog"
const Editor = lazy(() => import("@/features/campaigns/components/maps/MapEditorWindow"))
const Battlemap = lazy(() => import("../battlemaps/BattlemapWindow"))
const labels = { archive: "Arquivar", restore: "Restaurar", duplicate: "Duplicar" }
export function CampaignMaps({ campaign, paused, visible }: { campaign: Campaign; paused: boolean; visible: boolean }) {
    const lib = useCampaignMaps(campaign, paused),
        { list, busy, page } = lib
    const [editing, open] = useState<{ map: MapItem; view: boolean }>(),
        [battle, prepare] = useState<{ mapId: string; versionId: string } | null>(),
        [upload, send] = useState<{ map?: MapItem }>(),
        [confirm, ask] = useState<{ map: MapItem; action: keyof typeof labels; operation: string }>(),
        [error, fail] = useState("")
    if (lib.forbidden) return <p role="alert">Acesso à biblioteca indisponível.</p>
    const active = campaign.status === "active",
        locked = paused || list.isError || busy,
        items = list.data?.items ?? [],
        total = list.data?.total ?? 0
    function done(map: MapItem) {
        send(undefined)
        open({ map, view: false })
        lib.filter("active")
        lib.search("")
    }
    return (
        <>
            <div hidden={!visible} className="space-y-5 pt-4">
                {active && battle !== undefined && (
                    <Suspense fallback={<p>Carregando preparação…</p>}>
                        <Battlemap campaign={campaign} source={battle ?? undefined} close={() => prepare(undefined)} />
                    </Suspense>
                )}
                <div className="flex flex-wrap items-center gap-3">
                    <h2 className="mr-auto flex items-center gap-2 font-semibold">
                        <MapIcon className="text-primary" />
                        Mapas · {total}
                    </h2>
                    <Input
                        className="max-w-64"
                        placeholder="Buscar mapa"
                        aria-label="Buscar mapa"
                        maxLength={120}
                        value={lib.q}
                        onChange={(e) => lib.search(e.target.value)}
                    />
                    <OptionTabs
                        aria-label="Exibir mapas"
                        value={lib.status}
                        onChange={lib.filter}
                        options={[
                            { label: "Ativos", value: "active" },
                            { label: "Arquivados", value: "archived" },
                        ]}
                    />
                    {active && (
                        <Button disabled={locked || !!editing} onClick={() => prepare(null)}>
                            Gerar mapa com IA
                        </Button>
                    )}
                    {active && (
                        <Button disabled={locked || !!editing} onClick={() => send({})}>
                            <Upload />
                            Enviar mapa
                        </Button>
                    )}
                </div>
                {editing && <p className="text-sm text-white/65">Feche o editor de {editing.map.name} para abrir ou alterar outro mapa.</p>}
                {list.isLoading ? (
                    <p>Carregando mapas…</p>
                ) : list.isError ? (
                    <p role="alert">
                        Biblioteca indisponível. Salvamento pausado. <Button onClick={() => void list.refetch()}>Tentar novamente</Button>
                    </p>
                ) : !items.length ? (
                    <div className="rounded-xl border border-dashed p-10 text-center text-sm text-white/70">
                        {lib.q || lib.status === "archived" || page > 1
                            ? "Nenhum mapa encontrado."
                            : "Envie um mapa para preparar a grade da sua aventura."}
                    </div>
                ) : null}
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                    {items.map((map) => {
                        const editable = active && map.status === "active"
                        return (
                            <article
                                key={map.id}
                                className="overflow-hidden rounded-2xl border border-white/10 bg-white/5 shadow-lg transition hover:border-primary/60"
                            >
                                {/* eslint-disable-next-line @next/next/no-img-element -- A miniatura exige a sessão do mestre. */}
                                <img
                                    src={map.thumbnail}
                                    alt={map.name}
                                    loading="lazy"
                                    className="aspect-video w-full bg-black/40 object-contain"
                                />
                                <div className="space-y-3 p-4">
                                    <div className="flex items-center gap-2">
                                        <h3 className="mr-auto truncate font-semibold" title={map.name}>
                                            {map.name}
                                        </h3>
                                        <span className="text-xs text-white/60">v{map.version}</span>
                                    </div>
                                    <p className="text-xs text-white/70">
                                        {map.width} × {map.height} px ·{" "}
                                        {!map.calibrated ? (
                                            <span className="text-amber-300">Calibração pendente</span>
                                        ) : map.grid.enabled ? (
                                            `${+map.grid.size.toFixed(3)} px · ${map.grid.distance} ${map.grid.unit}`
                                        ) : (
                                            "Sem grade"
                                        )}
                                        <br />
                                        Atualizado em {new Date(map.updatedAt).toLocaleString("pt-BR")}
                                    </p>
                                    <div className="flex gap-2">
                                        <Button
                                            className="flex-1"
                                            variant="default"
                                            disabled={!!editing}
                                            onClick={() => open({ map, view: !editable })}
                                        >
                                            {editable ? "Abrir editor" : "Visualizar"}
                                        </Button>
                                        {active && (
                                            <DropdownMenu>
                                                <DropdownMenuTrigger asChild>
                                                    <Button
                                                        variant="ghost"
                                                        aria-label={`Ações de ${map.name}`}
                                                        disabled={locked || !!editing}
                                                    >
                                                        <MoreHorizontal />
                                                    </Button>
                                                </DropdownMenuTrigger>
                                                <DropdownMenuContent>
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
                                                            <DropdownMenuItem onSelect={() => send({ map })}>
                                                                Substituir imagem
                                                            </DropdownMenuItem>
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
                                    </div>
                                </div>
                            </article>
                        )
                    })}
                </div>
                {(page > 1 || total > 12) && (
                    <div className="flex justify-center gap-3">
                        <Button disabled={page === 1} onClick={() => lib.go(page - 1)}>
                            Anterior
                        </Button>
                        <Button disabled={page * 12 >= total} onClick={() => lib.go(page + 1)}>
                            Próxima
                        </Button>
                    </div>
                )}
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
            {upload && (
                <MapUploadDialog {...upload} save={lib.save} busy={busy} cancel={lib.cancel} close={() => send(undefined)} done={done} />
            )}
            {editing && (
                <Suspense fallback={<p>Abrindo editor…</p>}>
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
