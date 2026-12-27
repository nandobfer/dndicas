import { needsImage, needsMap, PLACE_LIMITS, type Exposure, type PlaceState } from "./constants"
import type { PlaceDto, PlaceRunDto } from "./dto"

/** O que a tela mostra de cada etapa (DND-136). Módulo puro. */
export const PLACE_TABS = ["origin", "image", "review", "map", "check"] as const
export type PlaceTab = (typeof PLACE_TABS)[number]
export const PLACE_TAB_LABELS: Record<PlaceTab, string> = { origin: "Origem", image: "Imagem", review: "Jogadores", map: "Mapa", check: "Conferir" }

/** Quem pode ver o que a preparação produziu: vale o mais restrito. */
export function exposureOf(run: Pick<PlaceRunDto, "image">): Exposure | null {
    const found = [run.image.map, run.image.asset].flatMap((row) => (row ? [row.exposure] : []))
    if (!found.length || found.includes(null)) return found.includes("master") ? "master" : null
    return found.includes("master") ? "master" : "players"
}

/** O mapa ganhou outra imagem fora daqui, e o roteiro ainda não usa a que este lugar preparou: a nova precisa ser escolhida e conferida. */
export const replacedOf = (place: PlaceDto) => (attachedOf(place) ? null : (place.run?.image.map?.replacedBy ?? null))

/** Estado de cada etapa. A calibração e o vínculo saem dos próprios recursos, e não do que a preparação lembra. */
export function tabStates(place: PlaceDto): Record<PlaceTab, PlaceState> {
    const { run, linked } = place
    if (!run) return { origin: linked ? "done" : "idle", image: "idle", review: "idle", map: linked ? "done" : "idle", check: linked ? "done" : "idle" }
    if (run.kind === "none") return { origin: "done", image: "done", review: "done", map: "done", check: "done" }
    const replaced = replacedOf(place) !== null
    const ready = run.image.state === "done" && !replaced
    const reviewed = ready && exposureOf(run) !== null
    const map = !run.kind || !needsMap(run.kind)
    const calibrated = map || Boolean(run.image.map?.calibrated)
    const attached = ready && attachedOf(place)
    return {
        origin: run.origin.state,
        image: replaced ? "waiting" : run.image.state === "idle" && run.origin.state === "waiting" ? "idle" : run.image.state,
        review: !ready ? "idle" : reviewed ? "done" : "waiting",
        map: !ready ? "idle" : calibrated ? "done" : "waiting",
        check: !ready || !reviewed || !calibrated ? "idle" : attached ? "done" : "waiting",
    }
}
/** O roteiro já aponta para o que esta preparação produziu. */
export function attachedOf({ run, linked, imageId }: PlaceDto): boolean {
    if (!run?.kind || run.kind === "none") return false
    if (needsMap(run.kind) && (!linked || !run.image.map || linked.mapVersionId !== run.image.map.versionId)) return false
    return !needsImage(run.kind) || (run.image.asset !== null && imageId === run.image.asset.id)
}

/** A primeira etapa que espera algo do mestre. */
export function nextTab(place: PlaceDto): PlaceTab {
    const states = tabStates(place)
    return PLACE_TABS.find((tab) => states[tab] !== "done") ?? "check"
}

export type PlaceSummary = { state: PlaceState | "ready"; text: string }
export function summaryOf(place: PlaceDto): PlaceSummary {
    const { run } = place
    if (!run) return place.linked ? { state: "ready", text: "Cena da mesa ligada" } : { state: "idle", text: "Lugar não preparado" }
    if (run.running) return { state: "queued", text: "Preparando o lugar…" }
    if (run.kind === "none") return { state: "ready", text: "Não precisa de mapa nem imagem" }
    const failed = [run.image, run.origin].find((step) => step.state === "failed")
    if (failed) return { state: "failed", text: failed.failure ?? "Falhou" }
    if (replacedOf(place)) return { state: "waiting", text: "O mapa ganhou outra imagem" }
    const tab = nextTab(place)
    if (tabStates(place)[tab] === "done") return { state: "ready", text: "Lugar pronto" }
    return {
        state: "waiting",
        text: { origin: run.origin.candidates.length ? "Escolha a imagem" : "Nenhuma imagem encontrada", image: "Confira o recorte", review: "Confira o que os jogadores podem ver", map: "Calibre a grade", check: "Confira e ligue ao roteiro" }[tab],
    }
}

/** A última busca terminou e não achou nada. Parada ou com falha, ela não chegou ao fim. */
export const searchedInVain = ({ run }: Pick<PlaceDto, "run">) => !!run && !run.source && !run.origin.candidates.length && (run.origin.state === "waiting" || run.origin.state === "done")
/** Cenas que cabem num lote: as que ainda não aconteceram e não estão andando nem prontas. */
export const batchable = (places: readonly PlaceDto[]) => places.filter((place) => !place.played && !place.run?.running && summaryOf(place).state !== "ready").slice(0, PLACE_LIMITS.batch)
