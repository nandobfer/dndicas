import { acquireWarmDiceBox, getSharedDiceBox, releaseSharedDiceBox, type SharedDiceBox } from "../dice-box-loader"
import { mountDiceSurface, type Lease, type SurfaceEvents } from "./dice-surface"

/** O palco recebe apenas resultados oficiais; publicação e histórico cabem ao consumidor. */
export function mountSharedSurface(host: HTMLElement, events: SurfaceEvents) {
    function attach(shared: SharedDiceBox): Lease {
        const { container, box } = shared
        Object.assign(container.style, { position: "absolute", inset: "0", width: "100%", height: "100%", zIndex: "1" })
        host.appendChild(container)
        return { box, release: invalid => releaseSharedDiceBox(shared, invalid) }
    }
    return mountDiceSurface(host, "lambersond", () => {
        const warm = acquireWarmDiceBox(!events.table)
        return warm ? attach(warm) : getSharedDiceBox(!events.table).then(attach)
    }, events)
}
