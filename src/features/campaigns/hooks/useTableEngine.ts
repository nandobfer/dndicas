import { createContext, useContext, useEffect, useState } from "react"
import { standaloneMaps, type MapEngine } from "../engine/map"
import { TableEngine } from "../engine/measurement"

/** Motor da mesa aberta. `null` fora dela, como na prévia de uma cena. */
export const MeasureEngineContext = createContext<TableEngine | null>(null)
export const useMeasureEngine = () => useContext(MeasureEngineContext)

/** Mapas de tudo o que abre na mesa, inclusive a Preparação sobre ela. Fora da mesa vale o motor avulso. */
export const MapEngineContext = createContext<MapEngine>(standaloneMaps)
export const useMapEngine = () => useContext(MapEngineContext)

/** Um motor por mesa, mantido entre cenas e solto na saída. */
export function useTableEngine() {
    const [engine] = useState(() => new TableEngine())
    useEffect(() => engine.enter(), [engine])
    return engine
}
