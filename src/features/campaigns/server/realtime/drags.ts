import type { Body } from "@/features/vtt-engine/contracts"
import type { Point } from "../../maps/geometry"

export type Lead = { id: string; position: Point }
/** `lead`: token pego que conduz este acompanhante do grupo. */
export type Dragged = { id: string; revision: number; position: Point; lead?: Lead }
/** Tokens pegos, na posição gravada, e o caminho já aceito pela sala, até a posição atual. Trocou a parede, `setGeometry` confere tudo de novo. */
export type Route = { group: readonly Body[]; path: Point[] }
/** `route`: só nos arrastes de jogador. O mestre atravessa paredes. */
export type Drag = { connection: string; session: string; moved: Dragged[]; route?: Route }
/** Arrastes já validados pela sala, um por membro. Só em memória: uma posição intermediária nunca é gravada. */
export class Drags {
    private current = new Map<string, Drag>()
    /** Muda a cada alteração: quem deriva algo dos arrastes compara antes de refazer. */
    version = 0
    set(member: string, drag: Drag) {
        this.current.set(member, drag)
        this.version++
    }
    get(member: string) {
        return this.current.get(member)
    }
    moves() {
        return [...this.current.values()].flatMap((drag) => drag.moved)
    }
    end(member: string) {
        if (!this.current.delete(member)) return false
        this.version++
        return true
    }
    /** Remove os que deixaram de valer e informa se algum saiu. */
    prune(alive: (member: string, drag: Drag) => boolean) {
        let removed = false
        for (const [member, drag] of this.current) if (!alive(member, drag)) removed = this.end(member) || removed
        return removed
    }
}
