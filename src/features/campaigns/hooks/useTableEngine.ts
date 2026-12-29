import { createContext, useContext, useEffect, useState } from "react"
import { TableEngine } from "../engine/measurement"

/** Motor da mesa aberta. `null` fora dela, como na prévia de uma cena. */
export const MeasureEngineContext = createContext<TableEngine | null>(null)
export const useMeasureEngine = () => useContext(MeasureEngineContext)

/** Um motor por mesa, mantido entre cenas e solto na saída. */
export function useTableEngine() {
    const [engine] = useState(() => new TableEngine())
    useEffect(() => engine.enter(), [engine])
    return engine
}
