import { useState } from "react"
import { Building2, RefreshCw, Trash2, Wrench } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { apiErrorMessage } from "@/lib/api"
import { elevationLabel, type Place } from "../../floors/schema"
import type { CampaignPlaces as Places } from "../../hooks/useCampaignPlaces"

/** Lugares da Preparação: cada um reúne as cenas que são andares do mesmo prédio, navio ou masmorra. */
export function CampaignPlaces({ places, published, locked, edit }: { places: Places; published: string[]; locked: boolean; edit: (id: string) => void }) {
    const [removing, remove] = useState<Place>(),
        [error, fail] = useState("")
    if (places.failed)
        return (
            <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
                <span className="mr-auto">Não foi possível consultar os lugares.</span>
                <Button size="sm" variant="outline" onClick={() => void places.refetch()}>
                    <RefreshCw />
                    Tentar novamente
                </Button>
            </div>
        )
    if (!places.items.length) return null
    return (
        <section aria-label="Lugares" className="space-y-2">
            {places.items.map((place) => {
                const live = place.floors.length > 1 && place.floors.every((f) => published.includes(f.sceneId))
                return (
                    <article key={place.id} aria-label={place.name} className="flex flex-wrap items-center gap-3 rounded-2xl border border-white/15 bg-black/20 p-3">
                        <Building2 className="size-5 shrink-0 text-primary" aria-hidden />
                        <div className="min-w-40 flex-1">
                            <h4 className="break-words font-semibold">
                                {place.name}
                                {live && <span className="ml-2 rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">Na mesa</span>}
                            </h4>
                            <p className="text-sm text-muted-foreground">
                                {place.floors.map((f) => `${f.name} (${elevationLabel(f.elevation, place.unit)})`).join(" · ")}
                            </p>
                            <p className="text-xs text-muted-foreground">
                                {place.passages.length === 1 ? "1 passagem" : `${place.passages.length} passagens`}
                            </p>
                            {!!place.repeated.length && (
                                <p className="mt-1 text-xs text-amber-300">
                                    Com token em mais de um andar: {place.repeated.join(", ")}. Deixe um token só para poder trocar de andar.
                                </p>
                            )}
                        </div>
                        <Button size="sm" variant="secondary" disabled={locked || places.busy} onClick={() => edit(place.id)}>
                            <Wrench />
                            Andares e passagens
                        </Button>
                        <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`Excluir ${place.name}`}
                            disabled={locked || places.busy}
                            onClick={() => {
                                fail("")
                                remove(place)
                            }}
                        >
                            <Trash2 />
                        </Button>
                    </article>
                )
            })}
            {removing && (
                <ConfirmDialog
                    open
                    onOpenChange={() => remove(undefined)}
                    title={`Excluir ${removing.name}?`}
                    description="As passagens são excluídas. As cenas e os tokens continuam na biblioteca, como cenas separadas."
                    confirmLabel="Excluir lugar"
                    variant="destructive"
                    pending={places.busy}
                    onConfirm={async () => {
                        try {
                            await places.save({ kind: "place", target: removing })
                            remove(undefined)
                        } catch (e) {
                            fail(apiErrorMessage(e, "Não foi possível excluir o lugar."))
                        }
                    }}
                >
                    {error && <p role="alert">{error}</p>}
                </ConfirmDialog>
            )}
        </section>
    )
}
