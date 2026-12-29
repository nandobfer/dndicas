/** O que situa um quadro de gesto. `delivery` e `generation` faltam nas mensagens de uma sala anterior à DND-194. */
export type Stamped = { member: string; session?: string; sequence?: number; delivery?: number; generation?: number; items?: { revision: number }[] }
/** `revision`: a mais nova dos tokens que o gesto já moveu. `replaced`: o lote autorizado encerrou o gesto naquela revisão. */
type Session = { sequence: number; revision: number; state: "open" | "ended" | "replaced" }
/** Sessões lembradas para reconhecer um quadro atrasado de um gesto antigo. */
const REMEMBERED = 64
/**
 * Ordem dos gestos recebidos de cada participante. A sessão identifica o gesto, mas não diz qual veio antes: quem diz é `delivery`, que a
 * sala conta por destinatário. Sem ele, vale a sequência dentro da própria sessão, e uma sessão nova aposenta a anterior do participante.
 */
export class FrameOrder {
    private readonly delivered = new Map<string, number>()
    private readonly sessions = new Map<string, Session>()
    /** Sessão mais nova de cada participante. */
    private readonly current = new Map<string, string>()
    /** `false`: quadro repetido, atrasado ou de uma perspectiva já trocada. Não pode mudar nada na tela. */
    accept(m: Stamped, generation: number, ends: boolean) {
        if (m.generation !== undefined && m.generation < generation) return false
        if (m.delivery !== undefined) {
            if (m.delivery <= (this.delivered.get(m.member) ?? 0)) return false
            this.delivered.set(m.member, m.delivery)
            return true
        }
        const { session, sequence } = m
        if (session === undefined || sequence === undefined) return true
        const last = this.sessions.get(session),
            current = this.current.get(m.member)
        if (last?.state === "ended") return false
        if (ends) {
            // O encerramento pode trazer a sequência do gesto que tomou o lugar deste: vale a sessão, não o número.
            this.remember(session, { sequence, revision: last?.revision ?? 0, state: "ended" })
            return current === undefined || current === session
        }
        const revision = Math.max(last?.revision ?? 0, ...(m.items ?? []).map((i) => i.revision))
        // Depois do lote que o encerrou, o mesmo gesto só continua sobre uma revisão nova.
        if (last && (sequence <= last.sequence || (last.state === "replaced" && revision <= last.revision))) return false
        if (current !== undefined && current !== session) this.close(current, "ended")
        this.current.set(m.member, session)
        this.remember(session, { sequence, revision, state: "open" })
        return true
    }
    /** O lote autorizado encerrou o gesto: o que já tinha saído dele não volta. */
    end(session: string) {
        this.close(session, "replaced")
    }
    private close(session: string, state: Session["state"]) {
        const last = this.sessions.get(session)
        if (last && last.state !== "ended") last.state = state
    }
    private remember(session: string, seen: Session) {
        this.sessions.delete(session)
        this.sessions.set(session, seen)
        if (this.sessions.size > REMEMBERED) this.sessions.delete(this.sessions.keys().next().value!)
    }
    clear() {
        this.delivered.clear()
        this.sessions.clear()
        this.current.clear()
    }
}
