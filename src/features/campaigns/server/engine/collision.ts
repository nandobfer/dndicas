import { failureReason, type Body, type EngineCore, type Obstacles, type Point } from "@/features/vtt-engine/contracts"
import { loadServerCore } from "@/features/vtt-engine/server/wasm-loader"
import { loggerFor } from "@/lib/logger"
import type { Segment } from "../../barriers/schema"
import { classicCore } from "../../engine/classic"

const origin = { x: 0, y: 0 }
/** Um aviso por motivo em cada processo: sem o binário, toda sala cairia aqui. */
const warned = new Set<string>()

/**
 * Colisão de uma sala, com a geometria oficial dela. Usa o Rust quando ele está pronto e refaz a conta no clássico se ele falhar; depois
 * disso a sala segue no clássico. Só vale para as prévias: quem grava o movimento confere tudo de novo em TypeScript (`checkMovement`).
 */
export class RoomCollision {
    private segments: Segment[] = []
    private classic?: Obstacles
    private rust?: Obstacles
    private core?: EngineCore
    private asked = false
    private closed = false

    constructor(private readonly load: () => Promise<EngineCore> = loadServerCore) {}

    /** Troca as paredes. O índice anterior deixa de valer na hora. */
    set(segments: Segment[]) {
        this.segments = segments
        this.classic = this.rust = undefined
        if (segments.length && !this.asked) {
            this.asked = true
            // Ninguém espera por isto: até ligar, a sala responde no clássico.
            this.load().then(
                (core) => {
                    const problem = core.problem("collision")
                    if (problem) this.fail(problem)
                    else if (!this.closed) this.core = core
                },
                (error) => this.fail(failureReason(error)),
            )
        }
    }
    /** Quantos deslocamentos seguidos o grupo consegue fazer a partir de `start`. */
    prefix(bodies: readonly Body[], path: readonly Point[], cell: number, start: Point = origin) {
        if (this.core) {
            try {
                return (this.rust ??= this.core.collision.prepare(this.segments)).prefix(bodies, path, cell, start)
            } catch (error) {
                this.core = this.rust = undefined
                this.fail(failureReason(error))
            }
        }
        return (this.classic ??= classicCore.collision.prepare(this.segments)).prefix(bodies, path, cell, start)
    }
    /** A sala fechou: solta o núcleo e ignora o que ainda estiver carregando. */
    close() {
        this.closed = true
        this.core = this.rust = this.classic = undefined
    }
    private fail(reason: string) {
        if (warned.has(reason)) return
        warned.add(reason)
        loggerFor({ module: "campaign-collision" }).warn({ reason }, "campaign.collision.classic")
    }
}
