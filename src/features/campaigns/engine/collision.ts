import { EngineFailure, type Body, type EngineCore, type Obstacles, type Point } from "@/features/vtt-engine/contracts"
import type { Diagnostics } from "@/features/vtt-engine/diagnostics"
import type { EngineRuntime } from "@/features/vtt-engine/runtime"
import type { Segment } from "../barriers/schema"
import { decodeWalls, solidWalls, type Wall } from "../vision/scene"
import { classicCore } from "./classic"
import { checking } from "./frame-profiler"
import type { CheckedUsage } from "./telemetry"

const origin = { x: 0, y: 0 }
const names = ["collision"] as const
/** Intervalo mínimo entre duas conferências do Rust com o clássico, em ms. Os dois nunca rodam juntos a cada quadro. */
export const COMPARE_MS = 1000

/** Paredes que barram o jogador neste andar, vistas pelas ferramentas. */
export interface Walls {
    /** Começo e fim do gesto: o motor não muda no meio. */
    begin(): void
    end(): void
    /** Quantos deslocamentos seguidos o grupo consegue fazer a partir de `start`. */
    prefix(bodies: readonly Body[], path: readonly Point[], cell: number, start?: Point): number
}

/** Direto no TypeScript: fora da mesa, como na prévia de uma cena, não há motor a escolher. */
export function classicWalls(segments: Segment[]): Walls {
    const obstacles = classicCore.collision.prepare(segments)
    return { begin() {}, end() {}, prefix: (bodies, path, cell, start = origin) => obstacles.prefix(bodies, path, cell, start) }
}
export const segmentsOf = (walls?: Wall[], voids?: Wall[]) => decodeWalls(solidWalls({ walls, voids }))

const sameWalls = (a: Wall[] = [], b: Wall[] = []) => a === b || (a.length === b.length && a.every((wall, i) => wall.every((n, j) => n === b[i][j])))
type Field = { walls?: Wall[]; voids?: Wall[]; count: number; on: (core: EngineCore) => Obstacles; /** Solta os índices dos núcleos que saíram de uso, ou todos. */ release: (keep?: (core: EngineCore) => boolean) => void; view: Walls }

/**
 * Colisão da mesa pelo motor escolhido. Recebe só o que a projeção do jogador já traz: coordenadas, sem dizer o que é porta. O índice é
 * montado uma vez para cada conjunto de paredes e trocado inteiro quando elas mudam.
 */
export class TableCollision {
    private field?: Field
    private comparedAt = -Infinity

    constructor(
        private readonly runtime: EngineRuntime,
        private readonly diagnostics: () => Diagnostics,
        private readonly usage: CheckedUsage,
    ) {
        // Uma nova tentativa troca o núcleo sem mudar a geometria: o índice do anterior sairia só na próxima parede.
        runtime.subscribe(this.prune)
    }
    private readonly prune = () => this.field?.release((core) => this.runtime.holds(core))

    /** As mesmas paredes devolvem o mesmo objeto, ainda que cheguem noutra lista: o índice só é refeito quando a geometria muda. */
    readonly walls = (walls?: Wall[], voids?: Wall[]): Walls => this.of(walls, voids).view
    /**
     * Teste da animação entre dois quadros recebidos, sempre no clássico: perto de uma parede quase na mesma linha, a resposta depende de
     * como a ordenação do JavaScript desempata o índice, e o Rust não a repete em todos os casos. Tem amostra própria no Diagnóstico.
     */
    readonly crosses = (walls: Wall[] | undefined, voids: Wall[] | undefined, a: Point, b: Point) => {
        const field = this.of(walls, voids),
            index = field.on(classicCore),
            began = performance.now(),
            built = index.settle(),
            ready = performance.now(),
            crossed = index.crosses(a, b)
        this.diagnostics().crossing(field.count, performance.now() - ready, built ? ready - began : null)
        return crossed
    }
    private of(walls?: Wall[], voids?: Wall[]) {
        const held = this.field
        if (held && sameWalls(held.walls, walls) && sameWalls(held.voids, voids)) {
            // Guarda as listas novas: a próxima comparação volta a ser por referência.
            held.walls = walls
            held.voids = voids
            return held
        }
        const segments = segmentsOf(walls, voids),
            indexes = new Map<EngineCore, Obstacles>()
        const on = (core: EngineCore) => {
            let index = indexes.get(core)
            if (!index) indexes.set(core, (index = core.collision.prepare(segments)))
            return index
        }
        const field: Field = {
            walls,
            voids,
            count: segments.length,
            on,
            release(keep) {
                for (const [core, index] of indexes) {
                    if (keep?.(core)) continue
                    indexes.delete(core)
                    try {
                        index.release()
                    } catch {
                        // Um núcleo que parou não impede trocar de andar.
                    }
                }
            },
            view: {
                // Sem parede não há o que carregar: vale o motor que estiver pronto.
                begin: () => this.runtime.begin(names, !segments.length),
                end: () => {
                    this.runtime.end(names)
                    this.prune()
                },
                prefix: (bodies, path, cell, start = origin) =>
                    this.runtime.use("collision", (core) => this.prefix(field, core, bodies, path, cell, start), !segments.length),
            },
        }
        held?.release()
        return (this.field = field)
    }
    private prefix(field: Field, core: EngineCore, bodies: readonly Body[], path: readonly Point[], cell: number, start: Point) {
        const index = field.on(core),
            began = performance.now(),
            built = index.settle(),
            ready = performance.now(),
            passed = index.prefix(bodies, path, cell, start),
            done = performance.now()
        this.diagnostics().passage(core.kind, field.count, done - ready, built ? ready - began : null)
        if (core.kind === "rust" && field.count && done - this.comparedAt >= COMPARE_MS) {
            this.comparedAt = done
            const agreed = checking(() => field.on(classicCore).prefix(bodies, path, cell, start) === passed)
            this.usage.compared(agreed)
            // Vale a resposta do clássico, e o Rust sai de uso até alguém pedir nova tentativa.
            if (!agreed) throw new EngineFailure("divergence")
        }
        return passed
    }
    /** Saída da mesa. */
    release() {
        this.runtime.end(names)
        this.field?.release()
        this.field = undefined
        this.comparedAt = -Infinity
    }
}
