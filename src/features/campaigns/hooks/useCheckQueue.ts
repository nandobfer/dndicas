import { createContext, useContext, useEffect, useEffectEvent, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import { advance, checkRows, emptyQueue, pendingRows, position, PRESENTATION_LIMIT_MS, QUIET_MS, release, type CheckRow } from "../checks/queue"
import { isBlind } from "../checks/schema"
import type { Campaign } from "../types"
import type { TableChecks } from "./useCampaignChecks"
import { DiceContext } from "./useCampaignDice"

export const CheckQueueContext = createContext<ReturnType<typeof useCheckQueue> | null>(null)
const none: CheckRow[] = []

/** Pedidos do jogador, um por vez, e os desfechos que ele acompanhou. Fica fora da cena: sobrevive às pausas da mesa. */
export function useCheckQueue(campaign: Campaign, checks: TableChecks) {
    const dice = useContext(DiceContext)
    const owner = campaign.me.role === "owner"
    const rows = useMemo(() => (owner ? none : checkRows(checks.items)), [owner, checks.items])
    const [stored, set] = useState(emptyQueue),
        [seen, see] = useState<string[]>([]),
        [closed, setClosed] = useState<string[]>([])
    // Ajuste durante a renderização: o pedido respondido ou cancelado nunca chega a ser pintado de novo.
    const queue = advance(stored, rows)
    if (queue !== stored) set(queue)
    const pending = pendingRows(rows)
    if (pending.some((r) => !seen.includes(r.target.operation))) see([...new Set([...seen, ...pending.map((r) => r.target.operation)])])

    const { presenting, dropped } = queue
    const operation = presenting?.operation
    const onTable = !!presenting?.roll && !!dice?.shown.some((r) => r.result.rollId === presenting.roll)
    const awaited = !!presenting?.roll && !onTable && !!dice?.awaited(presenting.roll)
    const presented = useRef<string>(undefined)
    const expire = useEffectEvent((operation: string) => {
        // O evento dos dados não veio, mas a consulta trouxe o resultado: ele ganha o cartão agora, antes do próximo pedido.
        const result = awaited && rows.find((r) => r.target.operation === operation)?.target.result
        if (!result || !dice?.present(result)) set((prev) => release(prev, operation))
    })
    useEffect(() => {
        if (!operation) return
        if (onTable) {
            presented.current = operation
            return
        }
        // O evento dos dados pode chegar bem depois da confirmação: quem espera por ele é só o limite abaixo.
        if (awaited) return
        // O cartão já apareceu e saiu: nada mais a esperar. Sem cartão previsto, uma pausa curta.
        const timer = setTimeout(() => set((prev) => release(prev, operation)), presented.current === operation ? 0 : QUIET_MS)
        return () => clearTimeout(timer)
    }, [operation, onTable, awaited])
    useEffect(() => {
        if (!operation) return
        const timer = setTimeout(() => expire(operation), PRESENTATION_LIMIT_MS)
        return () => clearTimeout(timer)
        // A chegada do cartão recomeça o prazo: o que chega no fim dele também fica visível até sair.
    }, [operation, onTable])

    const ended = dropped?.target.operation
    const initiative = dropped?.check.kind === "initiative"
    useEffect(() => {
        if (ended) toast.info(initiative ? "O pedido de iniciativa foi encerrado." : "O mestre cancelou o pedido.")
    }, [ended, initiative])

    return {
        /** O jogador entrou e ainda não se sabe se há pedido para ele: a mesa espera pela primeira consulta. */
        checking: !owner && checks.live && !checks.loaded,
        current: queue.current ? rows.find((r) => r.target.operation === queue.current) : undefined,
        ...position(queue, rows),
        // O desfecho só aparece para quem acompanhou o pedido. Ao entrar de novo, os encerrados ficam no histórico,
        // menos o teste às cegas: o jogador não o vê no histórico, então a confirmação fica aqui até ser fechada.
        outcomes: rows.filter(
            ({ check, target }) =>
                target.status === "done" &&
                (isBlind(check, target) || seen.includes(target.operation)) &&
                !target.dismissed &&
                !closed.includes(target.operation),
        ),
        /** O fechamento do teste às cegas fica no servidor, para valer nas outras abas e ao recarregar. Os demais só voltam nesta tela. */
        async close({ check, target }: CheckRow) {
            const { operation } = target
            setClosed((prev) => [...prev, operation])
            if (isBlind(check, target) && !(await checks.dismiss(check.id, operation))) setClosed((prev) => prev.filter((id) => id !== operation))
        },
    }
}
export type PlayerChecks = ReturnType<typeof useCheckQueue>
