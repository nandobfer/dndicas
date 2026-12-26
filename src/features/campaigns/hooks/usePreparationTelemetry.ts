import { createContext, useContext, useEffect, useLayoutEffect, type RefObject } from "react"
import type { PreparationAction } from "@/lib/observability/umami"
import type { PreparationVisit } from "../preparation/telemetry"
import type { PreparationView } from "../preparation-telemetry-catalog"
import type { PreparationLocation } from "../world/links"

/** Mora no `CampaignScope`, acima da página: ela remonta quando a campanha chega, e a espera não pode recomeçar. */
export const PreparationVisitContext = createContext<PreparationVisit | null>(null)
export const usePreparationVisit = () => useContext(PreparationVisitContext)

/** Esta página conta como visita. `opening`: ela já é a Preparação, e abri-la faz parte da espera. */
export function usePreparationStay(enabled: boolean, opening = false) {
    const visit = usePreparationVisit()
    useEffect(() => (enabled ? visit?.enter(opening) : undefined), [visit, enabled, opening])
}

function viewOf({ area, arcs }: PreparationLocation): PreparationView | null {
    if (area === "linha-do-tempo") return "timeline"
    if (area === "rede") return "network"
    if (area === "atlas") return "atlas"
    return area === "arcos-e-tempo" && arcs === "calendario" ? "calendar" : null
}

/** O roteiro ou o item do plano aberto. As páginas que o substituem (elenco, conferência, caminhos, encontro, revisão) não são a cena. */
function sceneOf({ area, script, cast, ready, routes, encounter, item, divergence, prep, adjust }: PreparationLocation) {
    if (area === "sessoes") return cast || ready || routes || encounter ? null : script
    return area === "linha-do-tempo" && !divergence && !prep && !adjust ? item : null
}

/** Liga a central à visita: para onde a pessoa foi, o que abriu e as interações dentro dela. */
export function usePreparationPlace(location: PreparationLocation | null, root: RefObject<HTMLElement | null>) {
    const visit = usePreparationVisit()
    // Antes dos efeitos das áreas: a que já está pronta avisa no mesmo desenho.
    useLayoutEffect(() => {
        if (!visit || !location) return
        const { area, item, record, spot, script, routes, encounter, cast, ready } = location
        visit.show({ area, view: viewOf(location), scene: sceneOf(location), comparing: area === "sessoes" && script && routes && !encounter && !cast && !ready ? script : null })
        if (area === "linha-do-tempo" && item) visit.did("preparacao_item_expandido")
        if ((area === "mundo" && record) || (area === "atlas" && spot)) visit.did("preparacao_entidade_aberta")
    }, [visit, location])
    const central = location !== null
    useLayoutEffect(() => {
        if (!visit || !central) return
        const unwatch = root.current ? visit.watch(root.current) : undefined
        return () => {
            unwatch?.()
            visit.closed()
        }
    }, [visit, central, root])
}

/** `ready`: o conteúdo atual está à vista; dados antigos mantidos numa troca não contam. `null` em `elements`: não há abertura a medir. */
export function usePreparationView(view: PreparationView | null, { active, ready, elements, error }: { active: boolean; ready: boolean; elements: number | null; error?: unknown }) {
    const visit = usePreparationVisit()
    useEffect(() => {
        if (!visit || !view || !active) return
        if (elements === null) visit.skipped(view)
        else if (ready) visit.ready(view, elements)
        else if (error) visit.failed(view, error)
    }, [visit, view, active, ready, elements, error])
}

/** `scene` nulo: ainda não está à vista. */
export function useSceneShown(scene: string | null) {
    const visit = usePreparationVisit()
    useEffect(() => {
        if (scene) visit?.sceneShown(scene)
    }, [visit, scene])
}

/** A comparação dos caminhos de uma sessão (DND-175): já responde à pessoa, ou não abriu. */
export function useRoutesShown(session: string, ready: boolean, error: unknown) {
    const visit = usePreparationVisit()
    useEffect(() => {
        if (ready) visit?.compared(session)
        else if (error) visit?.compared(session, error)
    }, [visit, session, ready, error])
}

/** Conta o recurso enquanto `on` valer, uma vez por visita. */
export function usePreparationUse(action: PreparationAction, on: boolean) {
    const visit = usePreparationVisit()
    useEffect(() => {
        if (on) visit?.did(action)
    }, [visit, action, on])
}

/** Uma busca respondida. O texto buscado não chega aqui. */
export function usePreparationSearch(searched: boolean, found: number) {
    usePreparationUse("preparacao_busca_feita", searched)
    usePreparationUse("preparacao_busca_vazia", searched && found === 0)
}
