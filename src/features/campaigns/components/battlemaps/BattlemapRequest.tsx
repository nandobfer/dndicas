import { motion } from "framer-motion"
import { FilePlus2, History, Loader2 } from "lucide-react"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { Badge } from "@/components/ui/opex/badge"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { Checkbox } from "@/core/ui/checkbox"
import { listContainer, listItem } from "@/components/motion/presets"
import { unavailableMessage } from "../../battlemaps/flow"
import type { Setup } from "../../battlemaps/schema"
import type { Workspace } from "../../hooks/useCampaignBattlemaps"
import type { PlaceDescriptionState } from "../../hooks/usePlaceDescription"
import { confirmations } from "./battlemap-confirmations"
import { BriefFields, briefOf } from "./BattlemapBrief"
import type { Ask } from "./BattlemapConfirm"
import { DraftListSkeleton } from "./BattlemapSkeletons"
import { PlaceDescription, PlaceSaveStatus, PlaceSizeSuggestion } from "./PlaceDescription"

type Source = { mapId: string; versionId: string; sceneId?: string }
const group = "space-y-3 rounded-xl border bg-muted/20 p-4"

/** Etapa Solicitar: novo mapa (descrição → planta numa ação só) separado da retomada de rascunhos. */
export function BattlemapRequest({
    w,
    source,
    settings,
    update,
    ask,
    place,
}: {
    w: Workspace
    source?: Source
    /** Ausente enquanto a descrição da cena não chegou. */
    settings?: Setup
    update: (s: Setup) => void
    ask: Ask
    /** A cena do roteiro que pediu o mapa: a descrição é dela e fica salva nela (DND-154). */
    place?: PlaceDescriptionState
}) {
    const plan = w.capacity?.plan,
        drafts = w.list.filter((row) => !source || source.versionId === row.versionId)
    const missing = !settings?.name.trim() || !settings.description.trim()
    const locked = !!place && !place.dto?.canEdit,
        waiting = !!place?.dto?.generating
    return (
        <div className="mx-auto w-full max-w-3xl space-y-5">
            <section className="space-y-3" aria-labelledby="battlemap-new">
                <h2 id="battlemap-new" className="flex items-center gap-2 text-base font-semibold">
                    <FilePlus2 className="h-4 w-4" aria-hidden /> Novo mapa
                </h2>
                {source ? (
                    <div className={group}>
                        <p className="text-sm">Confira se há segredos desenhados na imagem original antes de levá-la à mesa.</p>
                        <Button disabled={w.busy} onClick={() => w.run("create", source)}>
                            Preparar revisão {source.sceneId ? "com as paredes da cena" : "nesta versão"}
                        </Button>
                    </div>
                ) : place?.failed ? (
                    <ErrorState card size="sm" title="Não foi possível abrir a descrição da cena." description={place.failed} onRetry={place.retry} />
                ) : !settings ? (
                    <Skeleton className="h-72 rounded-xl" data-testid="place-description-loading" />
                ) : (
                    <>
                        <fieldset className={group}>
                            <legend className="px-1 text-xs font-semibold uppercase text-muted-foreground">Descrição e estilo</legend>
                            {place && <PlaceDescription place={place} plan={plan} ask={ask} />}
                            <label className="block space-y-1 text-sm">
                                Nome
                                <Input maxLength={120} disabled={locked} value={settings.name} onChange={(e) => update({ ...settings, name: e.target.value })} />
                            </label>
                            <BriefFields value={briefOf(settings)} disabled={locked} update={(change) => update({ ...settings, ...change })} />
                            {place && <PlaceSaveStatus place={place} />}
                        </fieldset>
                        <fieldset className={group}>
                            <legend className="px-1 text-xs font-semibold uppercase text-muted-foreground">Dimensões e escala</legend>
                            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                                {(["columns", "rows", "distance"] as const).map((k, i) => (
                                    <label key={k} className="space-y-1 text-sm">
                                        {["Colunas", "Linhas", "Distância por célula"][i]}
                                        <Input
                                            type="number"
                                            min={k === "distance" ? 0.01 : 2}
                                            step={k === "distance" ? 0.01 : 1}
                                            disabled={locked}
                                            value={settings[k]}
                                            onChange={(e) => update({ ...settings, [k]: Math.max(0, +e.target.value) })}
                                        />
                                    </label>
                                ))}
                                <div className="flex items-end">
                                    <OptionTabs
                                        aria-label="Unidade"
                                        disabled={locked}
                                        value={settings.unit}
                                        options={[
                                            { label: "Metros", value: "m" },
                                            { label: "Pés", value: "ft" },
                                        ]}
                                        onChange={(unit) => update({ ...settings, unit })}
                                    />
                                </div>
                            </div>
                            {place && <PlaceSizeSuggestion place={place} />}
                        </fieldset>
                        <fieldset className={group}>
                            <legend className="px-1 text-xs font-semibold uppercase text-muted-foreground">Opções de geração</legend>
                            <label className="flex items-center gap-2 text-sm">
                                <Checkbox checked={!!settings.controlled} disabled={locked} onCheckedChange={(b) => update({ ...settings, controlled: !!b })} />
                                Reforçar paredes e vãos da planta sobre a arte gerada
                            </label>
                        </fieldset>
                        <div className="flex flex-wrap items-center justify-end gap-3">
                            <p className="text-xs text-muted-foreground">
                                {waiting
                                    ? "Espere a descrição terminar ou pare a geração."
                                    : !plan
                                      ? "Consultando disponibilidade…"
                                      : plan.available
                                        ? "Pode gerar cobrança no provedor de IA."
                                        : unavailableMessage("plan", plan.reason)}
                            </p>
                            <Button
                                disabled={missing || locked || waiting || w.busy || !plan?.available}
                                onClick={() =>
                                    ask(confirmations.plan(false, false, settings.environment), (o) => {
                                        const send = () => w.request(settings, { onSuccess: () => o.onSuccess(), onError: o.onError }, { repair: o.accepted })
                                        // Vindo de uma cena, o texto usado na planta precisa ficar salvo nela.
                                        if (place) void place.flush().then((unsaved) => (unsaved ? o.onError(unsaved) : send()))
                                        else send()
                                    })
                                }
                            >
                                {w.pendingCmd === "create" || w.pendingCmd === "plan" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                                Solicitar planta
                            </Button>
                        </div>
                    </>
                )}
            </section>
            <section className="space-y-3" aria-labelledby="battlemap-resume">
                <h2 id="battlemap-resume" className="flex items-center gap-2 text-base font-semibold">
                    <History className="h-4 w-4" aria-hidden /> Retomar rascunho
                </h2>
                {w.loading.list ? (
                    <DraftListSkeleton />
                ) : drafts.length ? (
                    <motion.ul variants={listContainer} initial="hidden" animate="visible" className="grid gap-2 sm:grid-cols-2">
                        {drafts.map((row) => (
                            <motion.li key={row._id} variants={listItem}>
                                <button
                                    type="button"
                                    onClick={() => w.open(row._id)}
                                    className="flex w-full items-center justify-between gap-2 rounded-xl border bg-muted/20 p-3 text-left text-sm transition-colors hover:border-primary/60"
                                >
                                    <span className="min-w-0">
                                        <span className="block truncate font-medium">{row.name}</span>
                                        {row.updated && (
                                            <span className="block text-xs text-muted-foreground">
                                                {new Date(row.updated).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}
                                            </span>
                                        )}
                                    </span>
                                    <Badge variant={row.job ? "info" : row.saved ? "success" : "secondary"}>
                                        {row.job ? "Processando" : row.saved ? "Salvo" : "Rascunho"}
                                    </Badge>
                                </button>
                            </motion.li>
                        ))}
                    </motion.ul>
                ) : (
                    <p className="text-sm text-muted-foreground">Nenhum rascunho para retomar.</p>
                )}
            </section>
        </div>
    )
}
