import { useCallback, useEffect, useLayoutEffect } from "react"
import { trimDiceBoxPool } from "@/features/dice-roller/dice-box-loader"
import type { TableEngine } from "../engine/measurement"
import type { Table } from "../scenes/schema"
import { limitQuality } from "../table/quality"
import type { Campaign } from "../types"

/** Liga a mesa ao dono da memória dela: quem está nela, qual cena mostra e quanto o aparelho aguenta. Devolve o aviso de cena utilizável. */
export function useTableResources({ resources, profiler }: TableEngine, campaign: Campaign, scene: Table["activeScene"] | undefined, lost: boolean, usable: () => void) {
    const { id, accessVersion, me } = campaign
    // Antes dos efeitos que abrem o mapa: outra pessoa, papel ou acesso não aproveita o que ficou guardado.
    useLayoutEffect(() => resources.identify([id, me.userId, me.role, accessVersion, lost].join(":")), [resources, id, me.userId, me.role, accessVersion, lost])
    const at = scene?.id,
        pixels = scene ? scene.width * scene.height : 0
    useLayoutEffect(() => {
        if (!at) return
        resources.usage.enter(at, pixels)
        profiler.show(at, pixels)
    }, [resources, profiler, at, pixels])
    useEffect(() => {
        const follow = () => limitQuality(resources.budget.level())
        follow()
        const off = [resources.budget.subscribe(follow), resources.onStrain(trimDiceBoxPool)]
        return () => {
            off.forEach((stop) => stop())
            limitQuality(0)
        }
    }, [resources])
    return useCallback(() => {
        resources.usage.usable()
        profiler.usable()
        usable()
    }, [resources, profiler, usable])
}
