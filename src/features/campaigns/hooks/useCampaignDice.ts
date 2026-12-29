import { createContext, useCallback, useEffect, useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import type { DiceRollMode } from "@/features/dice-roller/types"
import type { Unit } from "../dice/preview"
import { randomId } from "@/lib/random-id"
import { trackCampaignAction } from "@/lib/observability/umami"
import { groupDice, singleD20 } from "../dice/composition"
import { intent, type Entry, type Intent, type Roll } from "../dice/schema"
import { describeChoice, isMaster, playersOf, publicChoice, secrecyLabel, type RollChoice } from "../dice/destination"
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
    const play = useRef<((row: Roll) => void) | null>(null),
        animated = useRef(new Set<string>())
    const [rolling, mark] = useState<string[]>([]),
        /** Rolagens com cartão na mesa. Quem as põe e retira é o palco. */
        [shown, show] = useState<Roll[]>([])
    const ready = !!room?.ready
    // Durante o "Ver como" o mestre não recebe as rolagens restritas: a volta à própria visão recupera o intervalo.
    const watching = !!room?.observing || !!room?.switching
    const history = useCampaignDiceHistory(c, ready && !watching ? `${room.sceneId}:${room.version}:${room.admission}` : "")
    const { to, setTo } = useRollChoice(c)
    const destination = describeChoice(to, c)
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
        if (destination.blocked) return warn(destination.blocked)
        // A seleção e o destino do início da rolagem ficam congelados no pedido, inclusive nas recuperações.
        const parsed = intent.safeParse({
            operation: randomId(),
            terms,
            mode: draft.mode,
            modifierParts,
            ...(room.acting ? { as: room.acting } : {}),
            ...(destination.value ? { to: destination.value } : {}),
        })
        if (!parsed.success) return warn("Use de 1 a 20 dados e modificadores inteiros de −100 a +100, diferentes de zero.")
        const request = { draft, input: parsed.data, room, admission: room.admission }
        again(0)
        current.current = request
        setPending(request)
        warn("")
        sendRoll(room, request.input)
    }
    function finish(request: Pending, entry?: Entry | null, recorded = !!entry) {
        if (current.current !== request) return
        current.current = undefined
        setPending(undefined)
        if (recorded) {
            trackCampaignAction("mesa_rolagem_confirmada")
            if (entry) add(entry)
            edit((prev) => (prev === request.draft ? empty : prev))
            warn("")
        } else
            warn(
                request.draft
                    ? "Rolagem recusada. Confira a mesa e tente novamente."
                    : "Confira a ficha e a visibilidade. Para fórmulas incompatíveis, use a barra manual.",
            )
    }
    const animate = useCallback((roll: Roll) => {
        const id = roll.result.rollId
        animated.current.add(id)
        if (!play.current) return false
        mark((prev) => [...prev, id])
        play.current(roll)
        return true
    }, [])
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
                // Perspectiva observada: outra contagem. A volta à visão do mestre recupera estas rolagens com a posição dele.
                if (event.as) return
                const id = event.entry.result.rollId
                // O HTTP pode ler o commit antes da entrega stateless. Só o palco consome a animação.
                if (event.entry.sequence <= room.diceSince) return
                add(event.entry)
                if (play.current && !animated.current.has(id)) animate(event.entry)
            } else if (current.current?.input.operation === event.operation)
                finish(current.current, event.type === "dice-ack" ? event.entry : undefined, event.type === "dice-ack")
        }
        return () => {
            room.dice = undefined
        }
    }, [room, lost, add, animate])
    useEffect(() => {
        if (!pending || lost) return
        const request = pending
        const abort = new AbortController()
        const { signal } = abort
        let timer: ReturnType<typeof setTimeout>
        async function recover() {
            try {
                const { entry, recorded } = await lookupRoll(base, request.input.operation, signal)
                if (signal.aborted || current.current !== request) return
                if (entry || recorded) return finish(request, entry, true)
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
        /** Rolagem de ficha no destino escolhido. A iniciativa que entra na ordem (`encounter`) é sempre pública. */
        sheet(choice: import("../combat/schema").Linked) {
            if (!room?.ready || room.observing || room.switching || current.current || lost) return
            if (!choice.encounter && destination.blocked) return warn(destination.blocked)
            const input = choice.encounter || !destination.value ? choice : { ...choice, to: destination.value }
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
        to,
        setTo(next: RollChoice) {
            setTo(next)
            if (!pending) warn("")
        },
        master: isMaster(c),
        players: playersOf(c),
        destination,
        secrecy: (entry: Roll) => secrecyLabel(entry, c),
        history,
        play,
        mark,
        rolling,
        shown,
        show,
        /** A rolagem ainda vai ganhar cartão: o palco não a recebeu, e ela não é anterior à entrada na sala (essas não são animadas). */
        awaited(rollId: string) {
            if (animated.current.has(rollId)) return false
            const entry = history.items.find((r) => r.result.rollId === rollId)
            return !entry || entry.sequence > (room?.diceSince ?? 0)
        },
        /** Põe na mesa um resultado já conhecido, sem esperar mais pelo evento dele, que deixa de animar. Falso sem palco montado. */
        present: (roll: Roll) => !animated.current.has(roll.result.rollId) && animate(roll),
        error,
        pending: !!pending,
        submitting: pending?.draft === draft,
        enabled: ready && !watching && !pending && !lost,
        /** Só falta a mesa confirmar a rolagem anterior. */
        waiting: ready && !watching && !!pending && !lost,
        retry: () => {
            warn("")
            again((n) => n + 1)
        },
    }
}
export type TableDice = ReturnType<typeof useCampaignDice>

/**
 * O destino permanece até a pessoa trocar ou recarregar a página. Fica no cache, fora do controlador,
 * porque a troca de cena o desmonta: voltar sozinho para Pública exporia a próxima rolagem de uma sequência secreta.
 */
function useRollChoice(c: Campaign) {
    const client = useQueryClient()
    const queryKey = ["campaign-roll-destination", c.me.userId, c.id]
    const [to, set] = useState(() => client.getQueryData<RollChoice>(queryKey) ?? publicChoice)
    return {
        to,
        setTo(next: RollChoice) {
            set(next)
            // Sem observador, o cache descartaria a escolha após alguns minutos.
            client.setQueryDefaults(queryKey, { gcTime: Infinity })
            client.setQueryData(queryKey, next)
        },
    }
}
