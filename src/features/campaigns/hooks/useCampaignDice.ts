import { createContext, useEffect, useRef, useState } from "react"
import type { DiceRollMode } from "@/features/dice-roller/types"
import type { Unit } from "../dice/preview"
import { randomId } from "@/lib/random-id"
import { groupDice, singleD20 } from "../dice/composition"
import { intent, type Entry, type Intent } from "../dice/schema"
import { useCampaignDiceHistory } from "./useCampaignDiceHistory"
import { lookupRoll, sendRoll } from "../table/realtime/dice"
import type { TableSession } from "../table/realtime/session"
import type { Campaign } from "../types"
import { denied } from "./useCampaignTable"

export type Part = { label: string; value: string }
type Draft = { dice: Unit[]; parts: Part[]; mode: DiceRollMode }
const empty: Draft = { dice: [], parts: [], mode: "normal" }
type Pending = { draft?: Draft; input: Intent | import("../combat/schema").Linked; room: TableSession; admission: number }
export const DiceContext = createContext<ReturnType<typeof useCampaignDice> | null>(null)

export function useCampaignDice(c: Campaign, room: TableSession | null) {
    const [draft, edit] = useState(empty),
        [pending, setPending] = useState<Pending>(),
        [error, warn] = useState(""),
        [retry, again] = useState(0)
    const current = useRef<Pending | undefined>(undefined)
    const play = useRef<((row: Entry) => void) | null>(null),
        animated = useRef(new Set<string>())
    const [rolling, mark] = useState<string[]>([])
    const ready = !!room?.ready
    const history = useCampaignDiceHistory(c, ready ? `${room.sceneId}:${room.version}:${room.admission}` : "")
    const { base, lost, add } = history
    const terms = groupDice(draft.dice.map((u) => u.die))
    const modifierParts = draft.parts.map((p, i) => ({ label: p.label.trim() || `Modificador ${i + 1}`, value: Number(p.value) }))
    function changeDice(dice: Unit[]) {
        const next =
            current.current?.draft === draft && dice.length > draft.dice.length
                ? { ...empty, dice: dice.slice(draft.dice.length) }
                : { ...draft, dice }
        edit({ ...next, mode: singleD20(groupDice(next.dice.map((u) => u.die))) ? next.mode : "normal" })
    }
    function launch() {
        if (!room?.ready || room.observing || room.switching || current.current || lost) return
        // A seleção do início da rolagem fica congelada no pedido, inclusive nas recuperações.
        const parsed = intent.safeParse({
            operation: randomId(),
            terms,
            mode: draft.mode,
            modifierParts,
            ...(room.acting ? { as: room.acting } : {}),
        })
        if (!parsed.success) return warn("Use de 1 a 20 dados e modificadores inteiros de −100 a +100, diferentes de zero.")
        const request = { draft, input: parsed.data, room, admission: room.admission }
        again(0)
        current.current = request
        setPending(request)
        warn("")
        sendRoll(room, request.input)
    }
    function finish(request: Pending, entry?: Entry) {
        if (current.current !== request) return
        current.current = undefined
        setPending(undefined)
        if (entry) {
            add(entry)
            edit((prev) => (prev === request.draft ? empty : prev))
            warn("")
        } else
            warn(
                request.draft
                    ? "Rolagem recusada. Confira a mesa e tente novamente."
                    : "Confira a ficha e a visibilidade. Para fórmulas incompatíveis, use a barra manual.",
            )
    }
    useEffect(() => {
        if (lost) {
            current.current = undefined
            setPending(undefined)
            edit(empty)
            animated.current.clear()
            return
        }
        if (!room) return
        room.dice = (event) => {
            if (event.type === "dice-result") {
                const id = event.entry.result.rollId
                // O HTTP pode ler o commit antes da entrega stateless. Só o palco consome a animação.
                if (event.entry.sequence <= room.diceSince || animated.current.has(id)) return
                add(event.entry)
                if (play.current) {
                    animated.current.add(id)
                    mark((prev) => [...prev, id])
                    play.current(event.entry)
                }
            } else if (current.current?.input.operation === event.operation)
                finish(current.current, event.type === "dice-ack" ? event.entry : undefined)
        }
        return () => {
            room.dice = undefined
        }
    }, [room, lost])
    useEffect(() => {
        if (!pending || lost) return
        const request = pending
        const abort = new AbortController()
        const { signal } = abort
        let timer: ReturnType<typeof setTimeout>
        async function recover() {
            try {
                const entry = await lookupRoll(base, request.input.operation, signal)
                if (signal.aborted || current.current !== request) return
                if (entry) return finish(request, entry)
                if (!room?.ready) return
                if (
                    room.version !== request.room.version ||
                    room.sceneId !== request.room.sceneId ||
                    room.campaign.me.id !== request.room.campaign.me.id ||
                    room.campaign.accessVersion !== request.room.campaign.accessVersion
                )
                    return finish(request)
                if (room.observing) return finish(request)
                sendRoll(room, request.input)
                timer = setTimeout(() => warn("Confirmação pendente."), 9000)
            } catch (e) {
                if (signal.aborted || current.current !== request) return
                if (denied(e)) return finish(request)
                warn("Não foi possível confirmar a rolagem.")
            }
        }
        timer = setTimeout(recover, !ready || pending.room !== room || pending.admission !== room?.admission || retry ? 0 : 9000)
        return () => {
            abort.abort()
            clearTimeout(timer)
        }
    }, [pending, room, ready, room?.admission, base, lost, retry])
    return {
        draft,
        edit,
        changeDice,
        terms,
        modifierParts,
        launch,
        sheet(input: import("../combat/schema").Linked) {
            if (!room?.ready || room.observing || room.switching || current.current || lost) return
            const request = { input, room, admission: room.admission }
            current.current = request
            setPending(request)
            again(0)
            warn("")
            sendRoll(room, input)
        },
        clear: () => {
            edit(empty)
            if (!pending) warn("")
        },
        color: c.me.primaryColor,
        history,
        play,
        mark,
        rolling,
        error,
        pending: !!pending,
        submitting: pending?.draft === draft,
        enabled: ready && !room?.observing && !room?.switching && !pending && !lost,
        retry: () => {
            warn("")
            again((n) => n + 1)
        },
    }
}
export type TableDice = ReturnType<typeof useCampaignDice>
