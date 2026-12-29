import type { ComposePlan, ComposeRect, ComposeView } from "@/features/vtt-engine/contracts"
import type { Camera } from "./geometry"
import { onCanvas, type Box } from "./invalidation"
import { resolution, type Frame } from "./renderer"

/** O que um quadro aproveitou em uma superfície. */
export type Composed = { full: boolean; /** Regiões refeitas. */ regions: number; /** Pixels do Canvas, e quantos vieram do quadro anterior. */ area: number; reused: number }
/** Composição de um mapa aberto. Sem ela, todo quadro é desenhado inteiro. */
export interface ComposeScene {
    /**
     * Começo de um quadro. Devolve a identidade de quem planeja, ou nada para o desenho completo. `moved`: a câmera andou desde o último,
     * e vale pedir o motor.
     */
    begin(moved: boolean): object | undefined
    /** Abre a medição do quadro, antes de tudo. Devolve o fechamento: sem superfícies, o quadro falhou. */
    frame?(camera: Camera, asked?: number): (surfaces?: readonly Composed[]) => void
    /** Abre a medição de um quadro só do fundo. Devolve o fechamento, que recebe se o desenho terminou. */
    ground?(): ((done: boolean) => void) | undefined
    /** Quem começou o quadro ainda responde. */
    holds(planner: object): boolean
    /** `null`: refaça tudo. */
    plan(before: ComposeView, now: ComposeView, dirty: readonly ComposeRect[]): ComposePlan | null
    /** O quadro terminou. `ms` é o desenho e `waited`, do pedido ao fim. `askedAt`: quando ele foi pedido, em `performance.now()`. */
    done(ms: number, waited: number, surfaces: readonly Composed[], askedAt: number): void
    /** O gesto em curso foi interrompido. */
    interrupt(): void
    close(): void
}
/** Um Canvas da mesa e a vista do último quadro concluído nele. Um quadro interrompido nunca é aproveitado. */
export function createSurface(ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, opaque: boolean) {
    let last: ComposeView | undefined,
        broken = false
    const at = (frame: Frame): ComposeView => {
        const { camera: c, view: v } = frame,
            density = resolution(frame)
        return { width: Math.round(v.width * density), height: Math.round(v.height * density), x: c.x, y: c.y, zoom: c.zoom, density }
    }
    const fits = ({ width, height }: ComposeView) => canvas.width === width && canvas.height === height
    function whole({ view: v }: Frame, now: ComposeView) {
        // Atribuir o tamanho também desfaz recortes e estados que uma pintura interrompida deixou abertos.
        if (broken || !fits(now)) {
            canvas.width = now.width
            canvas.height = now.height
        }
        broken = false
        ctx.setTransform(now.density, 0, 0, now.density, 0, 0)
        if (opaque) {
            ctx.fillStyle = "#0b1322"
            ctx.fillRect(0, 0, v.width, v.height)
        } else ctx.clearRect(0, 0, v.width, v.height)
    }
    /** Leva o quadro anterior para o lugar novo e limita a pintura ao que precisa ser refeito. */
    function part({ dx, dy, rects }: ComposePlan, { width, height, density }: ComposeView) {
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        if (dx || dy) {
            // `copy` troca também a transparência: somar a frente sobre ela mesma deixaria rastro.
            ctx.globalCompositeOperation = "copy"
            ctx.drawImage(canvas, dx, dy)
            ctx.globalCompositeOperation = "source-over"
        }
        // Um só recorte com todas as regiões, em pixels inteiros: nada é pintado duas vezes nem fica com a borda suavizada.
        ctx.beginPath()
        for (const rect of rects) ctx.rect(...rect)
        ctx.clip()
        if (opaque) {
            ctx.fillStyle = "#0b1322"
            ctx.fillRect(0, 0, width, height)
        } else ctx.clearRect(0, 0, width, height)
        ctx.setTransform(density, 0, 0, density, 0, 0)
    }
    return {
        /** A câmera andou desde o último quadro, sem mudar o tamanho do Canvas. */
        moved({ camera: c }: Frame) {
            return !!last && fits(last) && (last.x !== c.x || last.y !== c.y || last.zoom !== c.zoom)
        },
        reset() {
            last = undefined
        },
        /** O que dá para aproveitar do último quadro. `null`: nada. */
        plan(frame: Frame, boxes: readonly Box[], plan: ComposeScene["plan"]): ComposePlan | null {
            const now = at(frame),
                dirty = last && fits(now) ? onCanvas(boxes, now) : null
            return last && dirty ? plan(last, now, dirty) : null
        },
        /**
         * `draw` recebe o contexto em pixels de CSS. Sem `plan`, o quadro é refeito inteiro. `asked`: pinte mesmo sem nada a mostrar, porque
         * a fonte do mapa anda com a pintura.
         */
        paint(frame: Frame, draw: () => void, plan?: ComposePlan | null, asked?: boolean): Composed {
            const now = at(frame),
                area = now.width * now.height
            last = undefined
            try {
                if (!plan || plan.full) {
                    whole(frame, now)
                    draw()
                } else if (plan.dx || plan.dy || plan.rects.length || asked) {
                    ctx.save()
                    part(plan, now)
                    draw()
                    ctx.restore()
                }
            } catch (error) {
                broken = true
                throw error
            }
            last = now
            if (!plan || plan.full) return { full: true, regions: 1, area, reused: 0 }
            return { full: false, regions: plan.rects.length, area, reused: area - plan.rects.reduce((sum, [, , w, h]) => sum + w * h, 0) }
        },
    }
}
