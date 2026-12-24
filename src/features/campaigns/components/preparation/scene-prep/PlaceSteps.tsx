"use client"

import { useState } from "react"
import { Ban, Grid3x3, ImagePlus, Link2, Save, ScanSearch, Search, Sparkles, Undo2, Wrench } from "lucide-react"
import { EmptyState } from "@/components/ui/empty-state"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Input } from "@/components/ui/opex/input"
import { Label } from "@/components/ui/opex/label"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { cn } from "@/lib/utils"
import { sourceUrl } from "../../../hooks/useCampaignScenePrep"
import { sourceKey } from "../../../scene-prep/candidates"
import { CANDIDATE_SOURCE_LABELS, needsImage, needsMap, PLACE_KIND_LABELS, PLACE_KINDS, PLACE_LIMITS, type PlaceKind } from "../../../scene-prep/constants"
import { isUntouched, turnedArea } from "../../../scene-prep/edit"
import { NO_EDIT, type Finding, type LinkInput } from "../../../scene-prep/schema"
import { attachedOf, exposureOf, replacedOf } from "../../../scene-prep/view"
import { PreparationThumbnail } from "../PreparationThumbnail"
import { plural } from "../materials/materials-ui"
import { ExposureChip, ExposureReview } from "./ExposureReview"
import { ImageCropper } from "./ImageCropper"
import { InspectButton } from "./InspectButton"
import type { PlaceDraft, StepProps } from "./PlaceWindow"
import { ScenePreview } from "./ScenePreview"

const KINDS = PLACE_KINDS.map((value) => ({ value, label: PLACE_KIND_LABELS[value] }))
const NOTHING: readonly Finding[] = []

/** Achados na ordem do plano: mapa da campanha, material, biblioteca e, se nada servir, criar com Battlemaps. */
export function OriginStep({ campaign, place, editable, actions, draft, setDraft, pick, browse, edit }: StepProps) {
    const { run } = place
    const [typed, setKind] = useState<PlaceKind | null>(null)
    const kind = typed ?? draft?.kind ?? run?.kind ?? null
    const candidates = run?.origin.candidates ?? []
    const searched = run !== null && run.origin.state !== "idle"
    const current = draft?.source ?? run?.source
    const wanted = kind && kind !== "none" ? kind : undefined
    return (
        <section aria-label="Origem da imagem" className="space-y-4">
            <div className="space-y-1.5">
                <p className="font-medium text-white">O que esta cena precisa?</p>
                <OptionTabs
                    aria-label="O que esta cena precisa"
                    options={KINDS}
                    value={kind ?? ("" as PlaceKind)}
                    disabled={!editable}
                    onChange={(next) => {
                        setKind(next)
                        if (draft && next !== "none") setDraft({ ...draft, kind: next, touched: true })
                    }}
                />
            </div>
            {kind === "none" ? (
                <div className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 p-3">
                    <p className="min-w-0 flex-1 basis-56">A cena segue sem mapa nem imagem. Você pode mudar de ideia depois.</p>
                    {run?.kind !== "none" && (
                        <Button
                            size="sm"
                            disabled={!editable}
                            onClick={() =>
                                void actions.choose(place.id, run?.revision ?? null, { kind: "none" }).then(({ ok }) => {
                                    if (ok) setDraft(null)
                                })
                            }
                        >
                            <Ban aria-hidden /> Marcar como não precisa
                        </Button>
                    )}
                </div>
            ) : (
                <>
                    <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant={searched ? "outline" : "default"} disabled={!editable} onClick={() => void actions.start({ sessionId: place.sessionId, scenes: [place.id], limitUsd: null })}>
                            <Search aria-hidden /> {searched ? "Buscar de novo" : "Buscar imagens"}
                        </Button>
                        <Button size="sm" variant="outline" disabled={!editable} onClick={browse}>
                            <ImagePlus aria-hidden /> Escolher outra origem
                        </Button>
                        <Button size="sm" variant="outline" disabled={!editable} onClick={() => edit({ type: "battlemap" })}>
                            <Sparkles aria-hidden /> Criar com Battlemaps
                        </Button>
                    </div>
                    {candidates.length > 0 ? (
                        <ul aria-label="Imagens encontradas" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                            {candidates.map((row) => {
                                const chosen = current && sourceKey(current) === row.key
                                return (
                                    <li key={row.key} className={cn("flex flex-col overflow-hidden rounded-xl border bg-white/[0.03]", chosen ? "border-primary" : "border-white/10")}>
                                        <PreparationThumbnail src={sourceUrl(campaign.id, row.source)} alt="" />
                                        <div className="flex flex-1 flex-col gap-1.5 p-3">
                                            <p className="break-words font-medium text-white">{row.name}</p>
                                            <p className="text-xs text-white/60">{[CANDIDATE_SOURCE_LABELS[row.source.source], row.detail].filter(Boolean).join(" · ")}</p>
                                            <p className="text-xs text-white/60">{row.reason}</p>
                                            {row.source.source !== "material" && <ExposureChip exposure={row.exposure} className="self-start" />}
                                            <Button size="sm" className="mt-auto" variant={chosen ? "outline" : "default"} disabled={!editable} aria-label={`Usar ${row.name}${row.detail ? `, ${row.detail}` : ""}`} onClick={() => pick(row, wanted)}>
                                                {chosen ? "Recomeçar desta imagem" : "Usar esta imagem"}
                                            </Button>
                                        </div>
                                    </li>
                                )
                            })}
                        </ul>
                    ) : (
                        searched && !run.running && run.origin.state !== "failed" && <EmptyState card size="sm" title="Nenhuma imagem encontrada para esta cena" description="Escolha outra origem ou crie um mapa com Battlemaps. Planta e arte têm custo e confirmação próprios." />
                    )}
                </>
            )}
        </section>
    )
}

/** Recorte, giro e cobertura. O arquivo original nunca muda. */
export function ImageStep({ campaign, place, dto, editable, actions, draft, setDraft, go }: StepProps) {
    const { run } = place
    const saved: PlaceDraft | null = run?.source && run.edit && run.kind && run.kind !== "none" ? { source: run.source, edit: run.edit, name: run.name, kind: run.kind, touched: false } : null
    const now = draft ?? saved
    if (!now)
        return (
            <EmptyState card size="sm" title="Nenhuma imagem escolhida" description="Escolha de onde a imagem vem para recortar." action={{ label: "Ir para Origem", variant: "outline", onClick: () => go("origin") }} />
        )
    const change = (next: Partial<PlaceDraft>) => setDraft({ ...now, ...next, touched: true })
    const inspection = run?.inspection?.key === sourceKey(now.source) ? run.inspection : null
    const [replaced, map] = [replacedOf(place), run?.image.map]
    // Salvar de novo devolve ao mapa a imagem deste lugar; o mapa inteiro, sem mudanças, já é uma versão que ficou para trás.
    const again = replaced !== null && !!saved && !(saved.source.source === "map" && isUntouched(saved.edit))
    const save = () =>
        void actions.choose(place.id, run?.revision ?? null, { kind: now.kind, source: now.source, edit: now.edit, name: now.name.trim() }).then(({ ok }) => {
            if (!ok) return
            setDraft(null)
            go(null)
        })
    return (
        <section aria-label="Imagem" className="space-y-4">
            {replaced && map && !draft && (
                <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-amber-100">
                    <span className="mr-auto min-w-0 flex-1 basis-56">O mapa “{map.name}” ganhou outra imagem depois que este lugar foi preparado. {again ? "Use a imagem atual ou salve este recorte de novo." : "Use a imagem atual e confira o que os jogadores podem ver."}</span>
                    <Button size="sm" variant="outline" disabled={!editable} onClick={() => setDraft({ ...now, source: { source: "map", id: map.id, versionId: replaced }, edit: NO_EDIT, touched: true })}>
                        Usar a imagem atual
                    </Button>
                </div>
            )}
            <ImageCropper src={sourceUrl(campaign.id, now.source)} alt={`Original de ${now.name}`} edit={now.edit} disabled={!editable} suggested={inspection?.area ? turnedArea(inspection.area, now.edit.rotation) : null} onChange={(edit) => change({ edit })} />
            <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-0 flex-1 basis-56 space-y-1.5">
                    <Label htmlFor="place-name">Nome</Label>
                    <Input id="place-name" maxLength={120} value={now.name} disabled={!editable} onChange={(event) => change({ name: event.target.value })} />
                </div>
                <InspectButton campaignId={campaign.id} sceneId={place.id} again={inspection !== null} disabled={!editable || !dto.ai.available} busy={actions.busy} onInspect={(limitUsd) => actions.inspect(place.id, run?.revision ?? null, { limitUsd, source: now.source })} />
                {draft && saved && (
                    <Button variant="ghost" disabled={!editable} onClick={() => setDraft(null)}>
                        <Undo2 aria-hidden /> Voltar à salva
                    </Button>
                )}
                <Button disabled={!editable || !now.name.trim() || (!draft && !again && run?.image.state === "done")} onClick={save}>
                    <Save aria-hidden /> Salvar imagem
                </Button>
            </div>
            <p className="text-xs text-white/60">Tipo: {PLACE_KIND_LABELS[now.kind]}. Mude em Origem.</p>
            {!dto.ai.available && dto.ai.reason && <p className="text-xs text-white/60">{dto.ai.reason}</p>}
            {inspection?.failure && (
                <p role="alert" className="text-xs text-amber-200">
                    {inspection.failure}
                </p>
            )}
            {inspection?.state === "done" && <p role="status">A IA {inspection.findings.length ? `apontou ${plural(inspection.findings.length, ["possível segredo", "possíveis segredos"])}` : "não apontou segredos"}. É só sugestão: confira em Jogadores.</p>}
        </section>
    )
}

export function ReviewStep({ place, editable, actions, setDraft, go }: StepProps) {
    const { run } = place
    const image = run?.image.map?.image ?? run?.image.asset?.image
    if (!run || run.image.state !== "done" || !image) return <EmptyState card size="sm" title="A imagem ainda não está pronta" description="Salve o recorte antes de conferir o que os jogadores podem ver." action={{ label: "Ir para Imagem", variant: "outline", onClick: () => go("image") }} />
    const { source, edit, kind, name } = run
    const suggested = source && run.inspection?.state === "done" && run.inspection.key === sourceKey(source) ? run.inspection.findings : NOTHING
    const cover = (areas: readonly Finding[]) => {
        if (!source || !edit || !kind || kind === "none") return
        // Os achados ficam na imagem original; as coberturas, na imagem já girada.
        const covers = areas.flatMap(({ area }) => (area ? [{ area: turnedArea(area, edit.rotation), mode: "fill" as const }] : []))
        setDraft({ source, name, kind, edit: { ...edit, covers: [...edit.covers, ...covers].slice(0, PLACE_LIMITS.covers) }, touched: true })
        go("image")
    }
    return (
        <ExposureReview
            key={`${image}:${run.review.confirmedAt}`}
            image={image}
            edit={edit}
            exposure={exposureOf(run)}
            // O que o mestre já conferiu vale; a sugestão da IA fica ao lado.
            findings={run.review.confirmedAt ? run.review.findings : suggested}
            suggested={suggested}
            disabled={!editable}
            onCover={cover}
            onConfirm={(input) => void actions.review(place.id, run.revision, input).then(({ ok }) => ok && go(null))}
        />
    )
}

/** Grade, paredes, portas, visão e luz continuam nos editores de sempre. */
export function MapStep({ place, editable, edit, go }: StepProps) {
    const { run, linked } = place
    if (run?.kind && !needsMap(run.kind)) return <EmptyState card size="sm" title="Este lugar não usa mapa" description="Só a imagem de ambientação será ligada ao roteiro." />
    const map = run?.image.map ?? null
    if (!map && !linked) return <EmptyState card size="sm" title="Nenhum mapa ainda" description="Escolha e salve a imagem antes de calibrar." action={{ label: "Ir para Origem", variant: "outline", onClick: () => go("origin") }} />
    const mapId = map?.id ?? linked!.mapId
    const versionId = map?.versionId ?? linked!.mapVersionId
    const own = linked?.mapId === mapId
    // Os editores abririam a imagem nova, que este lugar ainda não conferiu.
    const replaced = replacedOf(place) !== null
    return (
        <section aria-label="Mapa" className="space-y-4">
            {map && (
                <div className="flex flex-wrap items-center gap-3">
                    <PreparationThumbnail src={map.thumbnail} alt={map.name} className="w-40 rounded-lg" />
                    <div className="min-w-0 flex-1 basis-48 space-y-1">
                        <p className="break-words font-medium text-white">{map.name}</p>
                        <p className="text-xs text-white/60">
                            Versão {map.version} · {map.width} × {map.height} px
                        </p>
                        <p className={cn("text-xs", map.calibrated && !replaced ? "text-emerald-200" : "text-amber-200")}>{replaced ? "Este mapa ganhou outra imagem. Escolha em Imagem qual usar." : map.archived ? "Este mapa foi arquivado. Restaure-o em Mapas." : map.calibrated ? "Grade e escala conferidas" : "Confira a grade e a escala: uma sugestão da IA nunca conta como conferida"}</p>
                    </div>
                </div>
            )}
            <div className="flex flex-wrap gap-2">
                <Button size="sm" variant={map && !map.calibrated ? "default" : "outline"} disabled={!editable || replaced || map?.archived} onClick={() => edit({ type: "map", id: mapId })}>
                    <Grid3x3 aria-hidden /> Grade e escala
                </Button>
                <Button size="sm" variant="outline" disabled={!editable || !own} onClick={() => linked && edit({ type: "scene", id: linked.id })}>
                    <Wrench aria-hidden /> Paredes, portas e luz
                </Button>
                <Button size="sm" variant="outline" disabled={!editable || replaced || (map !== null && !map.calibrated)} onClick={() => edit({ type: "battlemap", source: { mapId, versionId, ...(own ? { sceneId: linked.id } : {}) } })}>
                    <ScanSearch aria-hidden /> Detectar paredes
                </Button>
            </div>
            <p className="text-xs text-white/60">
                {own ? `Cena “${linked.name}”: ${plural(linked.walls, ["parede", "paredes"])} e ${plural(linked.doors, ["porta", "portas"])} em preparação. ` : "As paredes, as portas e a luz ficam na cena da mesa: crie-a em Conferir e volte aqui. "}
                Detectar é opcional; dá para revisar tudo à mão, e o que você corrigiu continua ao repetir.
            </p>
        </section>
    )
}

/** Ver como jogador e ligar ao roteiro. */
export function CheckStep({ campaign, place, dto, editable, actions, go }: StepProps) {
    const { run, linked } = place
    const [typed, setTyped] = useState<string | null>(null)
    /** A pergunta de troca, com o pedido que a originou: a resposta vale só para a cena que ela cita. */
    const [replacing, setReplacing] = useState<{ message: string; revision: number; input: LinkInput; exposing: boolean } | null>(null)
    if (run?.kind === "none") return <EmptyState card size="sm" title="Este lugar não precisa de mapa nem imagem" />
    const name = typed ?? place.title.slice(0, 120)
    const attached = attachedOf(place)
    const map = !!run?.kind && needsMap(run.kind)
    const pending: { text: string; tab: "image" | "review" | "map" }[] = !run
        ? []
        : run.image.state !== "done"
          ? [{ text: "Salve a imagem", tab: "image" }]
          : replacedOf(place)
            ? [{ text: "Escolha de novo a imagem do mapa", tab: "image" }]
            : [...(exposureOf(run) ? [] : [{ text: "Confira o que os jogadores podem ver", tab: "review" as const }]), ...(map && !run.image.map?.calibrated ? [{ text: "Calibre a grade", tab: "map" as const }] : [])]
    const link = (revision: number, input: LinkInput) =>
        void actions.link(place.id, revision, input).then((answer) => setReplacing(!answer.ok && (answer.code === "SCENE_LINKED" || answer.code === "MASTER_ONLY") ? { message: answer.message, revision, input, exposing: answer.code === "MASTER_ONLY" } : null))
    return (
        <section aria-label="Conferir e ligar" className="space-y-4">
            {run && pending.length > 0 && (
                <ul aria-label="O que falta" className="space-y-1.5">
                    {pending.map(({ text, tab }) => (
                        <li key={tab}>
                            <Button size="sm" variant="outline" onClick={() => go(tab)}>
                                {text}
                            </Button>
                        </li>
                    ))}
                </ul>
            )}
            {run && !pending.length && !attached && (
                <div className="flex flex-wrap items-end gap-3 rounded-xl border border-white/10 p-3">
                    {map && (
                        <div className="min-w-0 flex-1 basis-56 space-y-1.5">
                            <Label htmlFor="place-scene">Nome da cena da mesa</Label>
                            <Input id="place-scene" maxLength={120} value={name} disabled={!editable} onChange={(event) => setTyped(event.target.value)} />
                        </div>
                    )}
                    <Button disabled={!editable || !name.trim()} onClick={() => link(run.revision, { name: name.trim(), replace: false, confirmed: false, seen: { sceneId: place.sceneId, planRevision: dto.planRevision } })}>
                        <Link2 aria-hidden /> {map ? "Criar cena e ligar ao roteiro" : "Ligar imagem ao roteiro"}
                    </Button>
                    <p className="w-full text-xs text-white/60">Uma cena nova fica em preparação, e o mapa da mesa não muda. Se a cena ligada já está na mesa, o grupo passa a ver a imagem corrigida.</p>
                </div>
            )}
            {attached && <p className="text-emerald-200">{map ? "Cena ligada ao roteiro. Ativar continua sendo uma ação sua, em Cenas ou no Escudo." : "Imagem ligada ao roteiro. Mostrar aos jogadores continua sendo uma ação sua, na Biblioteca ou no Escudo."}</p>}
            {run?.image.asset && needsImage(run.kind!) && (
                // eslint-disable-next-line @next/next/no-img-element -- arquivo privado, pela rota autenticada
                <img src={run.image.asset.image} alt={`Ambientação: ${run.image.asset.name}`} className="mx-auto max-h-[40dvh] max-w-full rounded-xl object-contain" />
            )}
            {linked ? (
                <>
                    {run && map && !attached && !pending.length && <p className="text-xs text-amber-200">A prévia abaixo é da cena que o roteiro usa hoje, “{linked.name}”.</p>}
                    <ScenePreview key={linked.id} campaignId={campaign.id} scene={linked} center={linked} />
                </>
            ) : (
                !run && <EmptyState card size="sm" title="Nada para conferir ainda" description="Escolha a imagem deste lugar primeiro." action={{ label: "Ir para Origem", variant: "outline", onClick: () => go("origin") }} />
            )}
            <ConfirmDialog open={replacing !== null} onOpenChange={(open) => !open && setReplacing(null)} title={replacing?.exposing ? "Mostrar este mapa aos jogadores?" : "Trocar a cena ligada?"} description={replacing?.message} confirmLabel={replacing?.exposing ? "Mostrar aos jogadores" : "Criar outra e trocar"} pending={actions.busy} onConfirm={() => replacing && link(replacing.revision, { ...replacing.input, ...(replacing.exposing ? { confirmed: true } : { replace: true }) })} />
        </section>
    )
}
