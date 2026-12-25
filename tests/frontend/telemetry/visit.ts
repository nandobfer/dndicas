import { vi } from "vitest"
import { PreparationVisit, type PreparationPlace } from "@/features/campaigns/preparation/telemetry"

/** Uma visita de verdade já no lugar pedido, e o que ela mediu, como `operação/resultado`. */
export function visiting(place: Partial<PreparationPlace> = {}) {
    const record = vi.fn()
    const visit = new PreparationVisit({ record, settings: () => ({ enabled: true, sampleRate: 1 }) })
    visit.enter(false)
    visit.show({ area: "visao-geral", view: null, scene: null, ...place })
    return { visit, measured: () => record.mock.calls.map(([operation, { outcome }]) => `${operation}/${outcome}`) }
}
