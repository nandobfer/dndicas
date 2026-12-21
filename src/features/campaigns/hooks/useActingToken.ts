import { useEffect, useRef } from "react"
import { nextActing } from "../table/acting"
import type { TableSession } from "../table/realtime/session"

/**
 * Mantém `room.acting` alinhado à seleção e à ferramenta. A ferramenta entra na chave: voltar à
 * seleção com nada selecionado devolve o padrão mesmo quando a seleção já estava vazia.
 */
export function useActingToken(room: TableSession | null | undefined, selection: { type: string; id: string }[], mode: string) {
    const tokens = selection.flatMap((r) => (r.type === "token" ? [r.id] : [])),
        key = `${mode}|${tokens.join()}`,
        seen = useRef<{ room: TableSession; key: string }>(undefined),
        latest = useRef(tokens)
    latest.current = tokens
    useEffect(() => {
        if (!room || (seen.current?.room === room && seen.current.key === key)) return
        seen.current = { room, key }
        room.setActing(nextActing(room.acting, latest.current, mode))
    }, [room, key, mode])
}
