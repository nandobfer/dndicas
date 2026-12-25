import { useState } from "react"
import { AlertTriangle, Eye, EyeOff } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Switch } from "@/components/ui/opex/switch"
import { Label } from "@/components/ui/opex/label"
import { GlassSelector } from "@/components/ui/glass-selector"
import type { Draft } from "../../battlemaps/schema"
import type { Workspace } from "../../hooks/useCampaignBattlemaps"
import { reconcile } from "../../battlemaps/reconciliation"
import { confirmations } from "./battlemap-confirmations"
import { publicationStamp } from "../../scenes/publish"
import { isOnTable } from "../../scenes/view"
import type { Ask } from "./BattlemapConfirm"

/** Aplicação do mapa salvo a uma cena: privada nas guardadas, na hora na que está na mesa (DND-115, DND-159). */
export function BattlemapApply({ w, d, ask }: { w: Workspace; d: Draft; ask: Ask }) {
    const scene = w.scenes.find((s) => s.id === w.target),
        g = d.current.graph,
        old = w.view?.graph
    const [overwrite, choose] = useState("")
    const replace = !!scene && (scene.mapVersionId !== d.versionId || overwrite === scene.id)
    const live = !!scene && isOnTable(scene)
    const summary = old && reconcile(old, g, replace)
    const changed = scene && scene.id === d.scene && w.view && (scene.revision !== d.sceneRevision || w.view.stamp !== d.stamp)
    return (
        <section className="space-y-3 rounded-xl border bg-muted/20 p-4" aria-labelledby="battlemap-apply">
            <div>
                <h3 id="battlemap-apply" className="font-semibold">
                    Aplicar à cena
                </h3>
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    {live ? <Eye className="h-3.5 w-3.5 text-amber-300" aria-hidden /> : <EyeOff className="h-3.5 w-3.5" aria-hidden />}
                    {live ? "Na mesa: o que você aplicar aparece para o grupo na hora." : "Preparação privada: os jogadores só veem quando você ativar a cena."}
                </p>
            </div>
            <GlassSelector
                layout="grid"
                cols={2}
                smCols={3}
                value={w.target}
                onChange={(v) => w.pick(String(v))}
                options={[{ value: "", label: "Nova cena" }, ...w.scenes.map((s) => ({ value: s.id, label: s.name }))]}
                layoutId="battlemap-apply-scene"
            />
            <p className="text-sm">
                {g.walls.length} paredes · {g.doors.length} portas ({g.doors.filter((o) => o.secret).length} secretas,{" "}
                {g.doors.filter((o) => o.locked).length} trancadas). {d.current.lights.length} sugestões de luz privadas.
            </p>
            {scene && summary && (
                <p className="text-sm">
                    Paredes: {summary.added} adicionadas, {summary.preserved} mantidas, {summary.removed} removidas · {summary.conflicts} conflitos.
                </p>
            )}
            {scene && !!summary?.retyped && (
                <p className="text-sm text-muted-foreground">
                    {summary.retyped === 1 ? "1 parede mantém" : `${summary.retyped} paredes mantêm`} o tipo que está na cena (comum ou invisível), diferente do battlemap. Para usar o do battlemap, substitua a geometria.
                </p>
            )}
            {scene && scene.mapVersionId === d.versionId && !!old?.walls.length && (
                <div className="flex items-center justify-between gap-3 rounded-xl border bg-muted/40 p-3">
                    <Label htmlFor="battlemap-replace" className="text-sm font-medium">
                        Substituir a geometria existente
                    </Label>
                    <Switch id="battlemap-replace" role="switch" aria-checked={replace} checked={replace} onCheckedChange={(b) => choose(b ? scene.id : "")} />
                </div>
            )}
            {replace && scene && (
                <p role="status" className="flex items-start gap-2 text-sm text-amber-300">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                    Substituir {old?.walls.length ?? 0} paredes e {old?.doors.length ?? 0} portas {live ? "da mesa" : "da preparação"}.{" "}
                    {scene.mapVersionId !== d.versionId ? "O mapa e a escala também serão substituídos." : ""}
                </p>
            )}
            {changed && scene && old && (
                <div role="alert" className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
                    <p>
                        A cena mudou para a revisão {scene.revision}. Confira {old.walls.length} paredes e {old.doors.length} portas atuais antes
                        de aplicar.
                    </p>
                    <Button
                        variant="outline"
                        disabled={w.busy}
                        onClick={() =>
                            ask(confirmations.refresh(scene.name, scene.revision), (o) =>
                                w.run(
                                    "refresh-base",
                                    { name: scene.name, sceneId: scene.id, revision: scene.revision, stamp: w.view?.stamp, replace: false },
                                    o,
                                ),
                            )
                        }
                    >
                        Atualizar base da cena
                    </Button>
                </div>
            )}
            <div className="flex justify-end">
                <Button
                    disabled={w.busy || !!changed || !!summary?.conflicts || (!!w.target && (!scene || !w.view))}
                    onClick={() =>
                        ask(
                            confirmations.apply(scene?.name, replace, {
                                mapSwap: !!scene && scene.mapVersionId !== d.versionId,
                                walls: old?.walls.length,
                                doors: old?.doors.length,
                                summary: scene && summary ? summary : undefined,
                                live,
                            }),
                            (o) => {
                                const input = { name: d.settings.name, sceneId: scene?.id, revision: scene?.revision, stamp: scene ? w.view?.stamp : undefined, replace, live }
                                w.run("apply", input, {
                                    onSuccess: o.onSuccess,
                                    onError: (message, code) => {
                                        if (code !== "MASTER_ONLY" || !scene || !d.versionId) return o.onError(message)
                                        const publication = publicationStamp([{ id: scene.id, mapVersionId: d.versionId, exposure: "master" }])
                                        ask(confirmations.expose(message), (again) => w.run("apply", { ...input, confirmed: true, publication }, again))
                                    },
                                })
                            },
                        )
                    }
                >
                    {live ? (replace ? "Substituir na mesa" : "Aplicar na mesa") : replace ? "Substituir preparação" : "Aplicar como preparação privada"}
                </Button>
            </div>
            {d.scene && <p className="text-xs text-muted-foreground">Vinculado à revisão {d.sceneRevision} da cena.{live ? "" : " Ative-a em Cenas ou no Escudo quando quiser mostrá-la."}</p>}
        </section>
    )
}
