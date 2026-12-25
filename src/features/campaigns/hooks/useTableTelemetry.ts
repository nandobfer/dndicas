import { useCallback, useEffect, useMemo, useRef } from "react"
import { useTelemetry } from "@nandobfer/integracoes/telemetria/react"
import type { TelemetryOperation } from "@/features/telemetry/catalog"
import type { TableSession } from "../table/realtime/session"
import { TableSignals } from "../table/telemetry"

/** Instante em que a pessoa abriu a mesa. Vale para uma abertura: a segunda leitura já não o tem. */
export type TableOpening = { take: () => number | undefined }
export function startOpening(at?: number): TableOpening {
    return {
        take() {
            const started = at
            at = undefined
            return started
        },
    }
}
const openNow = () => startOpening(performance.now())
/** Nasce na página, antes de o código da mesa ser baixado, para a espera incluir esse download. */
export const useTableOpening = (table: boolean): TableOpening => useMemo(() => (table ? openNow() : startOpening()), [table])

/** Liga as esperas, os comandos e o desenho da mesa à coleta. Devolve o aviso de que a cena aceita a primeira ação. */
export function useTableTelemetry(
    opening: TableOpening | undefined,
    room: TableSession | null,
    { scene, lost, disconnected }: { scene?: string | null; lost: boolean; disconnected: boolean },
) {
    const client = useTelemetry<TelemetryOperation>(),
        signals = useRef<TableSignals>(undefined)
    useEffect(() => {
        const current = new TableSignals(client, opening?.take())
        signals.current = current
        const abort = new AbortController()
        document.addEventListener("visibilitychange", () => current.visibility(), { signal: abort.signal })
        return () => {
            abort.abort()
            current.leave()
            signals.current = undefined
        }
    }, [client, opening])
    useEffect(() => signals.current?.table({ scene, lost, disconnected }), [scene, lost, disconnected, client, opening])
    useEffect(() => {
        if (!room) return
        room.bindSignals(signals.current)
        return () => room.bindSignals()
    }, [room, client, opening])
    return useCallback(() => signals.current?.usable(), [])
}
