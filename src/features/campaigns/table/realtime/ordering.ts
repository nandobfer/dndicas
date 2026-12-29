/** O que situa um quadro de gesto. `delivery` e `generation` faltam nas mensagens de uma sala anterior à DND-194. */
export type Stamped = { member: string; session?: string; sequence?: number; delivery?: number; generation?: number }
/** Sessões lembradas para reconhecer um quadro atrasado de um gesto antigo. */
const REMEMBERED = 64
/**
 * Ordem dos gestos recebidos de cada participante. A sessão identifica o gesto, mas não diz qual veio antes: quem diz é `delivery`, que a
 * sala conta por destinatário. Sem ele, vale a sequência dentro da própria sessão.
 */
export class FrameOrder {
    private readonly delivered = new Map<string, number>()
    private readonly sessions = new Map<string, { sequence: number; ended: boolean }>()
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
        const last = this.sessions.get(session)
        if (last && (sequence < last.sequence || (last.ended && sequence === last.sequence))) return false
        this.remember(session, sequence, ends)
        return true
    }
    /** O lote autorizado encerrou o gesto: o que já tinha saído dele não volta. */
    end(session: string) {
        const last = this.sessions.get(session)
        if (last) last.ended = true
    }
    private remember(session: string, sequence: number, ended: boolean) {
        this.sessions.delete(session)
        this.sessions.set(session, { sequence, ended })
        if (this.sessions.size > REMEMBERED) this.sessions.delete(this.sessions.keys().next().value!)
    }
    clear() {
        this.delivered.clear()
        this.sessions.clear()
    }
}
