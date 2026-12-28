import { createContext, useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { api } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import { checkInitiative, checkOpen, isBlind, isOpen, MAX_KNOWN, mergeChecks, type CheckMessage, type CheckOpen, type CheckView } from "../checks/schema"
import type { TableSession } from "../table/realtime/session"
import type { Campaign } from "../types"
import { denied } from "./useCampaignTable"

type Waiting = { message: CheckMessage; done: (accepted: boolean) => void; timer: ReturnType<typeof setTimeout> }
/** A recusa de `check-roll` não está aqui: o jogador a vê no próprio diálogo (`refused`). */
const refusals: Partial<Record<CheckMessage["type"], string>> = {
    "check-open": "O pedido foi recusado. Confira os jogadores e os campos.",
    "check-initiative": "A iniciativa não foi solicitada. Confira a ordem do combate e os pedidos em aberto.",
    "check-cancel": "Não foi possível cancelar o teste. Confira o estado atual.",
    "check-dismiss": "Não foi possível fechar a confirmação. Tente de novo.",
}
const RETRY_MS = 9000
/** Consulta sem resposta conta como falha: o jogador espera por ela e precisa poder tentar de novo. */
const READ_LIMIT_MS = 15_000
export const ChecksContext = createContext<ReturnType<typeof useCampaignChecks> | null>(null)

const without = (id: string) => (prev: string[]) => (prev.includes(id) ? prev.filter((other) => other !== id) : prev)

const pendingIn = (items: readonly CheckView[], operation: string) =>
    items.some((c) => c.targets.some((t) => t.operation === operation && t.status === "pending"))

/** Pedidos de teste visíveis para quem está na mesa. */
export function useCampaignChecks(c: Campaign, room: TableSession | null) {
    const [items, set] = useState<CheckView[]>([]),
        [failed, fail] = useState(false),
        [loaded, load] = useState(false),
        [attempt, again] = useState(0),
        /** Conferências obrigatórias: até a consulta terminar, o jogador não pode rolar. */
        [demand, claim] = useState(0),
        [read, conclude] = useState<{ key: string; ok: boolean }>(),
        [late, delay] = useState<string[]>([]),
        [refused, refuse] = useState<string[]>([])
    const latest = useRef(items)
    useEffect(() => {
        latest.current = items
    })
    const waiting = useRef(new Map<string, Waiting>())
    const [busy, mark] = useState<string[]>([])
    const live = !!room?.ready && !room.observing && !room.switching
    const connection = live ? `${room.sceneId}:${room.version}:${room.admission}` : ""
    const reading = `${connection}#${demand}`
    const base = `/campaigns/${c.id}/table/checks`
    const settle = useCallback((operation: string, accepted: boolean) => {
        const entry = waiting.current.get(operation)
        if (!entry) return
        waiting.current.delete(operation)
        clearTimeout(entry.timer)
        mark([...waiting.current.keys()])
        delay(without(operation))
        entry.done(accepted)
        if (accepted) return
        const { type } = entry.message
        if (type === "check-roll") refuse((prev) => [...prev, operation])
        else toast.error(refusals[type])
    }, [])
    const alarm = useCallback((operation: string) => setTimeout(() => delay((prev) => [...prev, operation]), RETRY_MS), [])
    const refresh = useCallback(() => again((n) => n + 1), [])
    const recheck = useCallback(() => claim((n) => n + 1), [])
    useEffect(() => {
        if (!room) return
        room.checks = (event) => {
            if (event.type === "check-state") {
                latest.current = mergeChecks(latest.current, [event.check])
                return set((prev) => mergeChecks(prev, [event.check]))
            }
            settle(event.operation, event.type === "check-ack")
            // Confirmação sem o estado novo, ou recusa: o que está na tela não vale mais.
            if (pendingIn(latest.current, event.operation)) recheck()
            else if (event.type === "check-refused") refresh()
        }
        return () => {
            room.checks = undefined
        }
    }, [room, settle, refresh, recheck])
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
                const { data } = await api.get(base, { params, signal: abort.signal, timeout: READ_LIMIT_MS })
                if (abort.signal.aborted) return
                const found: CheckView[] = data.data.items
                // Todo pedido aberto e toda confirmação não fechada voltam na resposta: o que faltou já foi encerrado ou não é legível para esta pessoa.
                const gone = new Set([...known, ...unseen].filter((id) => !found.some((c) => c.id === id)))
                const merge = (prev: CheckView[]) => mergeChecks(prev.filter((c) => !gone.has(c.id)), found)
                latest.current = merge(latest.current)
                set(merge)
                // A rolagem sem confirmação cujo pedido já terminou não volta a ser enviada.
                for (const { message } of [...waiting.current.values()])
                    if (message.type === "check-roll" && !pendingIn(latest.current, message.operation)) settle(message.operation, true)
                fail(false)
                load(true)
                conclude({ key: reading, ok: true })
            } catch (error) {
                if (abort.signal.aborted) return
                if (denied(error)) {
                    set([])
                    return conclude({ key: reading, ok: false })
                }
                fail(true)
                // Uma consulta de rotina que falha não desfaz a conferência já concluída nesta conexão.
                conclude((prev) => (prev?.key === reading && prev.ok ? prev : { key: reading, ok: false }))
                timer = setTimeout(refresh, RETRY_MS)
            }
        }
        void fetchChecks()
        return () => {
            abort.abort()
            clearTimeout(timer)
        }
    }, [base, connection, reading, attempt, refresh, settle])
    // Conexão ou sala nova: a conferência anterior não vale mais.
    useEffect(() => () => conclude(undefined), [connection, room])
    const reviewed = !connection || read?.key !== reading ? "pending" : read.ok ? "ok" : "failed"
    // Toda operação é idempotente no servidor: sem confirmação, reenvie a mesma, inclusive depois de reconectar.
    useEffect(() => {
        if (!connection || !room) return
        const resend = () => {
            for (const { message } of waiting.current.values()) if (message.type !== "check-roll") room.send(message)
        }
        resend()
        const timer = setInterval(resend, RETRY_MS)
        return () => clearInterval(timer)
    }, [connection, room])
    // A rolagem só é reenviada depois que a consulta desta conexão confirma que o pedido continua aberto.
    useEffect(() => {
        if (reviewed !== "ok" || !room) return
        const resend = () => {
            for (const { message } of waiting.current.values()) if (message.type === "check-roll") room.send(message)
        }
        for (const [operation, entry] of waiting.current) {
            if (entry.message.type !== "check-roll") continue
            clearTimeout(entry.timer)
            waiting.current.set(operation, { ...entry, timer: alarm(operation) })
            delay(without(operation))
        }
        resend()
        const timer = setInterval(resend, RETRY_MS)
        return () => clearInterval(timer)
    }, [reviewed, reading, room, alarm])
    useEffect(() => {
        const entries = waiting.current
        return () => {
            for (const { done, timer } of entries.values()) {
                clearTimeout(timer)
                done(false)
            }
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
            waiting.current.set(message.operation, { message, done, timer: alarm(message.operation) })
            mark([...waiting.current.keys()])
            refuse(without(message.operation))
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
        /** Operações sem confirmação há mais de `RETRY_MS`. */
        late,
        /** Rolagens que o servidor recusou. Um novo envio limpa a marca. */
        refused,
        /** Alguma consulta já terminou bem. Antes disso, não se sabe se há pedido em aberto. */
        loaded,
        /** O estado do servidor nesta conexão: só `ok` libera a rolagem. */
        reviewed: reviewed as "pending" | "ok" | "failed",
        /** Confere os pedidos. A rolagem ainda sem confirmação é reenviada, com a mesma operação, se o pedido continuar aberto. */
        recheck,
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
