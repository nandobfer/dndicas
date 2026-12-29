import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react"
import { useTelemetry } from "@nandobfer/integracoes/telemetria/react"
import { desktopTableWatch } from "@/features/desktop/diagnostics"
import type { TelemetryOperation } from "@/features/telemetry/catalog"
import type { TableSession } from "../table/realtime/session"
import { TableSignals } from "../table/telemetry"

/**
 * Guarda a abertura acima da página. Quando a campanha chega, `CampaignScope` a envolve com a chamada e a página remonta: sem isto, cada
 * link direto para a mesa contaria uma desistência e só metade da espera.
 */
export class TableOpening {
    private pages = 0
    private signals?: TableSignals
    private exit?: () => void
    current(client: ConstructorParameters<typeof TableSignals>[0]) {
        return (this.signals ??= new TableSignals(client))
    }
    /** Uma página da mesa montou. Devolve a desmontagem dela. */
    enter(signals: TableSignals) {
        this.pages++
        this.exit ??= signals.enter()
        return () => {
            this.pages--
            // Na remontagem, a página nova entra antes desta microtarefa. Se nenhuma entrou, a pessoa saiu da mesa.
            queueMicrotask(() => {
                if (this.pages) return
                this.exit?.()
                this.exit = this.signals = undefined
            })
        }
    }
}
export const TableOpeningContext = createContext<TableOpening | null>(null)

/**
 * Espera de quem abriu a mesa. Nasce na página, no primeiro desenho: a consulta da campanha e o download do código da mesa entram na
 * conta, e a abertura que termina antes da mesa também é medida.
 */
export function useTableOpening(table: boolean, { error, absent }: { error?: unknown; absent: boolean }) {
    const client = useTelemetry<TelemetryOperation>()
    const opening = useContext(TableOpeningContext)!
    const signals = useMemo(() => (table ? opening.current(client) : undefined), [client, table, opening])
    useEffect(() => (signals ? opening.enter(signals) : undefined), [signals, opening])
    useEffect(() => {
        if (error) signals?.refused(error)
        else if (absent) signals?.absent()
    }, [signals, error, absent])
    return signals
}

/** Liga as esperas, os comandos e o desenho da mesa à coleta. Devolve o aviso de que a cena aceita a primeira ação. */
export function useTableTelemetry(
    signals: TableSignals | undefined,
    room: TableSession | null,
    { scene, lost, disconnected }: { scene?: string | null; lost: boolean; disconnected: boolean },
) {
    const [desktop] = useState(desktopTableWatch)
    useEffect(() => signals?.table({ scene, lost, disconnected }), [scene, lost, disconnected, signals])
    useEffect(() => {
        if (lost) desktop?.settle()
        else if (disconnected) desktop?.disconnected()
    }, [desktop, lost, disconnected])
    useEffect(() => () => desktop?.settle(), [desktop])
    useEffect(() => {
        if (!room) return
        room.bindSignals(signals, () => desktop?.disconnected())
        return () => room.bindSignals()
    }, [room, signals, desktop])
    return useCallback(() => {
        signals?.usable()
        desktop?.usable()
    }, [signals, desktop])
}
