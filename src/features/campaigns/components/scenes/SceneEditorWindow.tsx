import { lazy, Suspense, useContext, useImperativeHandle, useState, useRef } from "react"
import { isAxiosError } from "axios"
import { onlineManager } from "@tanstack/react-query"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { apiErrorMessage } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { Campaign } from "../../types"
import type { Scene } from "../../scenes/schema"
import type { Command } from "../../hooks/useCampaignScenes"
import { useCampaignMaps } from "../../hooks/useCampaignMaps"
import { SceneViewport } from "../maps/SceneViewport"
import { TokenWorkspace } from "../tokens/TokenWorkspace"
import { PreparationCloseGuard, PreparationWindow } from "../table/PreparationWindow"

const Battlemap = lazy(() => import("../battlemaps/BattlemapWindow"))

// A consulta compartilhada pode ficar pausada até a reconexão. O editor pode parar de esperar por ela.
async function reloadAfterDiscard(reload: () => Promise<Scene | undefined>) {
    const interrupted = Promise.withResolvers<undefined>()
    const timeout = setTimeout(() => interrupted.resolve(undefined), 10_000)
    const unsubscribe = onlineManager.subscribe((online) => {
        if (!online) interrupted.resolve(undefined)
    })
    try {
        const request = reload().catch(() => undefined)
        if (!onlineManager.isOnline()) return undefined
        return await Promise.race([request, interrupted.promise])
    } finally {
        clearTimeout(timeout)
        unsubscribe()
    }
}

export function SceneEditorWindow({
    campaign,
    initial,
    close,
    save,
    locked,
    busy: saving,
    maps,
    reload,
    onDiscarded,
    visible,
}: {
    campaign: Campaign
    initial?: Scene
    close: () => void
    save: (cmd: Command) => Promise<void>
    locked: boolean
    busy: boolean
    maps: () => void
    reload: () => Promise<Scene | undefined>
    onDiscarded?: (sceneId: string, revision: number) => void
    visible: boolean
}) {
    const [base, setBase] = useState(initial),
        [battle, prepare] = useState(false),
        [restore, setRestore] = useState<"loading" | "failed">(),
        [name, rename] = useState(initial?.name ?? ""),
        [map, pick] = useState(initial),
        [error, fail] = useState(""),
        [discard, ask] = useState<() => void>(),
        [conflict, block] = useState(false),
        [remote, compare] = useState<Scene>(),
        [replaceMap, setReplaceMap] = useState(false)
    const lib = useCampaignMaps(campaign, locked),
        op = useRef("")
    const busy = saving || restore === "loading"
    const dirty = name !== (base?.name ?? "") || map?.mapVersionId !== base?.mapVersionId
    function requestClose(finish: () => void) {
        if (busy) return
        if (dirty) ask(() => finish)
        else finish()
    }
    const parentGuard = useContext(PreparationCloseGuard)
    useImperativeHandle(parentGuard, () => requestClose)
    const leave = () => requestClose(close)
    async function persist() {
        if (!map) return
        op.current ||= randomId()
        try {
            await save({
                action: base ? "edit" : "create",
                scene: base,
                operation: op.current,
                input: {
                    name: name.trim(),
                    mapId: map.mapId,
                    mapVersionId: map.mapVersionId,
                },
            })
            close()
        } catch (e) {
            block(isAxiosError(e) && e.response?.status === 409)
            fail(apiErrorMessage(e, "Falha ao salvar. Tente novamente."))
        }
    }
    function submit() {
        if (!map) return
        if (base && map.mapVersionId !== base.mapVersionId) {
            setReplaceMap(true)
            return
        }
        void persist()
    }
    return (
        <PreparationWindow editor hidden={!visible} title={`Preparando: ${name || "Nova cena"}`} close={leave}>
            {base && battle && (
                <Suspense>
                    <Battlemap
                        campaign={campaign}
                        source={{ mapId: base.mapId, versionId: base.mapVersionId, sceneId: base.id }}
                        close={() => {
                            prepare(false)
                            void reload().then((next) => {
                                if (next) {
                                    setBase(next)
                                    pick(next)
                                }
                            })
                        }}
                    />
                </Suspense>
            )}
            <div
                className="flex h-full flex-col gap-3 overflow-auto p-1"
                onKeyDown={(e) => {
                    if (e.key === "Escape" && !e.defaultPrevented) leave()
                }}
            >
                <Input
                    aria-label="Nome da cena"
                    placeholder="Nome da cena"
                    value={name}
                    disabled={busy}
                    maxLength={120}
                    onChange={(e) => {
                        rename(e.target.value)
                        op.current = ""
                    }}
                />
                {base && (
                    <Button disabled={locked || busy || dirty || !!restore} onClick={() => prepare(true)}>
                        Detectar paredes e portas
                    </Button>
                )}
                {map && (
                    <>
                        {base && base.mapVersionId === map.mapVersionId ? (
                            <TokenWorkspace
                                draft
                                publication={base.revision}
                                reload={async () => {
                                    block(true)
                                    const latest = await reload()
                                    compare(latest)
                                    if (!latest) fail("Cena indisponível. Confira a biblioteca.")
                                }}
                                map={base}
                                campaign={campaign}
                                paused={locked || !visible || !!restore}
                                saved={async (from, to, discarded) => {
                                    if (!discarded) {
                                        setBase((prev) => (prev?.revision === from ? { ...prev, revision: to } : prev))
                                        return
                                    }
                                    // A revisão também identifica a consulta de barreiras. Só avance com o mapa correspondente.
                                    setRestore("loading")
                                    onDiscarded?.(base.id, to)
                                    compare(undefined)
                                    const latest = await reloadAfterDiscard(reload)
                                    if (!latest || latest.revision !== to) {
                                        setRestore("failed")
                                        block(true)
                                        compare(latest && latest.revision >= to ? latest : undefined)
                                        fail(onlineManager.isOnline()
                                            ? "Rascunho descartado. Confira a revisão atual da cena antes de continuar."
                                            : "Rascunho descartado. Sem conexão. Recarregue a cena quando a conexão voltar.")
                                        return
                                    }
                                    setRestore(undefined)
                                    setBase(latest)
                                    pick((selected) => selected?.mapVersionId === base.mapVersionId ? latest : selected)
                                    op.current = ""
                                    fail("")
                                    block(false)
                                }}
                            />
                        ) : (
                            <SceneViewport key={map.mapVersionId} map={map} />
                        )}
                        <p className="text-sm">
                            {map.mapName} · v{map.mapVersion}
                            {(!base || base.mapVersionId !== map.mapVersionId) && " · Salve a cena para posicionar tokens."}
                        </p>
                    </>
                )}
                <div className="flex flex-wrap gap-2">
                    <Input
                        className="min-w-32 flex-1"
                        aria-label="Buscar mapa para cena"
                        placeholder="Buscar mapa"
                        value={lib.q}
                        onChange={(e) => lib.search(e.target.value)}
                    />
                    <Button variant="secondary" onClick={maps}>
                        Abrir mapas
                    </Button>
                </div>
                <div className="flex shrink-0 gap-2 overflow-x-auto py-1">
                    {lib.list.data?.items.map((m) => (
                        <button
                            key={m.id}
                            disabled={!m.calibrated || busy}
                            aria-pressed={map?.mapVersionId === m.versionId}
                            className="w-36 shrink-0 overflow-hidden rounded-xl border bg-black/20 text-xs disabled:opacity-50 aria-pressed:border-primary"
                            onClick={() => {
                                pick({
                                    ...m,
                                    mapId: m.id,
                                    mapVersionId: m.versionId,
                                    mapVersion: m.version,
                                    mapName: m.name,
                                })
                                op.current = ""
                                if (!base) block(false)
                            }}
                        >
                            {/* eslint-disable-next-line @next/next/no-img-element -- miniatura autenticada */}
                            <img src={m.thumbnail} alt="" className="h-16 w-full object-contain" />
                            <span className="block truncate p-1">
                                {m.name} · v{m.version}
                            </span>
                            {!m.calibrated && "Calibração pendente"}
                        </button>
                    ))}
                    {lib.list.isError
                        ? "Falha ao consultar mapas."
                        : lib.list.isLoading
                          ? "Carregando mapas…"
                          : !lib.list.data?.items.length
                            ? "Nenhum mapa encontrado. Abra Mapas para enviar e calibrar."
                            : null}
                </div>
                {(lib.list.data?.total ?? 0) > 12 && (
                    <div>
                        <Button disabled={lib.page === 1} onClick={() => lib.go(lib.page - 1)}>
                            Anterior
                        </Button>
                        <Button disabled={lib.page * 12 >= (lib.list.data?.total ?? 0)} onClick={() => lib.go(lib.page + 1)}>
                            Próxima
                        </Button>
                    </div>
                )}
                {error && <p role="alert">{error}</p>}
                {conflict && base && (
                    <Button
                        variant="secondary"
                        onClick={async () => {
                            const latest = await reload()
                            compare(latest)
                            if (!latest) fail("Cena indisponível. Confira a biblioteca.")
                        }}
                    >
                        Recarregar sem perder rascunho
                    </Button>
                )}
                {remote && (
                    <>
                        <p>
                            Salvo: {remote.name} · {remote.mapName} v{remote.mapVersion} · revisão {remote.revision}
                        </p>
                        <Button
                            onClick={() => {
                                if (map?.mapVersionId === base?.mapVersionId) pick(remote)
                                if (name === base?.name) rename(remote.name)
                                setBase(remote)
                                setRestore(undefined)
                                block(false)
                                compare(undefined)
                                fail("")
                                op.current = ""
                            }}
                        >
                            Usar revisão atual e manter rascunho
                        </Button>
                    </>
                )}
                <div className="flex flex-wrap justify-end gap-2">
                    <Button variant="ghost" disabled={busy} onClick={leave}>
                        Cancelar
                    </Button>
                    <Button disabled={locked || busy || !dirty || !name.trim() || !map || conflict} onClick={submit}>
                        Salvar preparação
                    </Button>
                </div>
            </div>
            <ConfirmDialog
                open={replaceMap}
                onOpenChange={(open) => {
                    if (!open) setReplaceMap(false)
                }}
                title="Trocar o mapa desta cena?"
                description="Os desenhos, textos, anotações, paredes e portas manterão as coordenadas atuais. Confira o alinhamento das barreiras com o novo mapa antes de publicar."
                confirmLabel="Salvar com novo mapa"
                onConfirm={() => {
                    setReplaceMap(false)
                    void persist()
                }}
            />
            <ConfirmDialog
                open={!!discard}
                onOpenChange={(open) => {
                    if (!open) ask(undefined)
                }}
                title="Descartar alterações da cena?"
                confirmLabel="Descartar"
                variant="destructive"
                pending={busy}
                onConfirm={() => {
                    if (!busy) discard?.()
                }}
            />
        </PreparationWindow>
    )
}
