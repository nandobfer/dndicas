import { createContext, useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { api } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import { checkInitiative, checkOpen, isBlind, isOpen, MAX_KNOWN, mergeChecks, type CheckMessage, type CheckOpen, type CheckView } from "../checks/schema"
import type { TableSession } from "../table/realtime/session"
import type { Campaign } from "../types"
import { denied } from "./useCampaignTable"

type Waiting = { message: CheckMessage; done: (accepted: boolean) => void }
const refusals = {
    "check-open": "O pedido foi recusado. Confira os jogadores e os campos.",
    "check-initiative": "A iniciativa não foi solicitada. Confira a ordem do combate e os pedidos em aberto.",
    "check-cancel": "Não foi possível cancelar o teste. Confira o estado atual.",
    "check-roll": "Este teste mudou. Confira o estado atual.",
    "check-dismiss": "Não foi possível fechar a confirmação. Tente de novo.",
}
const RETRY_MS = 9000
export const ChecksContext = createContext<ReturnType<typeof useCampaignChecks> | null>(null)

/** Pedidos de teste visíveis para quem está na mesa. Nada aqui bloqueia as outras ações. */
export function useCampaignChecks(c: Campaign, room: TableSession | null) {
    const [items, set] = useState<CheckView[]>([]),
        [failed, fail] = useState(false),
        [loaded, load] = useState(false),
        [attempt, again] = useState(0)
    const latest = useRef(items)
    useEffect(() => {
        latest.current = items
    })
    const waiting = useRef(new Map<string, Waiting>())
    const [busy, mark] = useState<string[]>([])
    const live = !!room?.ready && !room.observing && !room.switching
    const connection = live ? `${room.sceneId}:${room.version}:${room.admission}` : ""
    const base = `/campaigns/${c.id}/table/checks`
    const settle = useCallback((operation: string, accepted: boolean) => {
        const entry = waiting.current.get(operation)
        if (!entry) return
        waiting.current.delete(operation)
        mark([...waiting.current.keys()])
        entry.done(accepted)
        if (!accepted) toast.error(refusals[entry.message.type])
    }, [])
    const refresh = useCallback(() => again((n) => n + 1), [])
    useEffect(() => {
        if (!room) return
        room.checks = (event) => {
            if (event.type === "check-state") return set((prev) => mergeChecks(prev, [event.check]))
            settle(event.operation, event.type === "check-ack")
            if (event.type === "check-refused") refresh()
        }
        return () => {
            room.checks = undefined
        }
    }, [room, settle, refresh])
    useEffect(() => {
        if (!connection) return
        const abort = new AbortController()
        let timer: ReturnType<typeof setTimeout> | undefined
        async function fetchChecks() {
            try {
                // O desfecho pode ter ocorrido durante a queda, e a consulta comum só traz os abertos e os mais recentes.
                const known = latest.current.filter(isOpen).map((c) => c.id)
                // Outra aba pode ter fechado a confirmação às cegas durante a queda.
                const unseen = latest.current.filter((c) => c.targets.some((t) => isBlind(c, t) && !t.dismissed)).map((c) => c.id)
                const params = known.length ? { known: known.slice(0, MAX_KNOWN).join() } : {}
                const { data } = await api.get(base, { params, signal: abort.signal })
                if (abort.signal.aborted) return
                const found: CheckView[] = data.data.items
                // Todo pedido aberto e toda confirmação não fechada voltam na resposta: o que faltou já foi encerrado ou não é legível para esta pessoa.
                const gone = new Set([...known, ...unseen].filter((id) => !found.some((c) => c.id === id)))
                set((prev) => mergeChecks(prev.filter((c) => !gone.has(c.id)), found))
                fail(false)
                load(true)
            } catch (error) {
                if (abort.signal.aborted) return
                if (denied(error)) return set([])
                fail(true)
                timer = setTimeout(refresh, RETRY_MS)
            }
        }
        void fetchChecks()
        return () => {
            abort.abort()
            clearTimeout(timer)
        }
    }, [base, connection, attempt, refresh])
    // Toda operação é idempotente no servidor: sem confirmação, reenvie a mesma, inclusive depois de reconectar.
    useEffect(() => {
        if (!connection || !room) return
        const resend = () => {
            for (const { message } of waiting.current.values()) room.send(message)
        }
        resend()
        const timer = setInterval(resend, RETRY_MS)
        return () => clearInterval(timer)
    }, [connection, room])
    useEffect(() => {
        const entries = waiting.current
        return () => {
            for (const { done } of entries.values()) done(false)
            entries.clear()
        }
    }, [])
    function send(message: CheckMessage) {
        if (!live || !room) {
            toast.warning("Aguarde a conexão com a mesa.")
            return Promise.resolve(false)
        }
        if (waiting.current.has(message.operation)) return Promise.resolve(false)
        return new Promise<boolean>((done) => {
            waiting.current.set(message.operation, { message, done })
            mark([...waiting.current.keys()])
            room.send(message)
        })
    }
    return {
        items,
        failed,
        /** Ainda não houve nenhuma resposta: a lista vazia não quer dizer que não há pedidos. */
        loading: !loaded && !failed,
        live,
        refresh,
        /** Operações sem confirmação. A resposta usa o UUID do próprio alvo. */
        busy,
        open(input: Omit<CheckOpen, "operation">) {
            const parsed = checkOpen.safeParse({ ...input, operation: randomId() })
            if (parsed.success) return send({ type: "check-open", ...parsed.data })
            toast.error("Confira os campos do pedido.")
            return Promise.resolve(false)
        },
        /** Pede a iniciativa ao responsável pelo personagem, só para o encontro informado. */
        initiative(character: string, encounter: string) {
            const parsed = checkInitiative.safeParse({ operation: randomId(), character, encounter })
            if (parsed.success) return send({ type: "check-initiative", ...parsed.data })
            toast.error(refusals["check-initiative"])
            return Promise.resolve(false)
        },
        cancel: (check: string, target?: string) => send({ type: "check-cancel", operation: randomId(), check, ...(target ? { target } : {}) }),
        roll: (check: string, operation: string) => send({ type: "check-roll", operation, check }),
        dismiss: (check: string, target: string) => send({ type: "check-dismiss", operation: randomId(), check, target }),
    }
}
export type TableChecks = ReturnType<typeof useCampaignChecks>
