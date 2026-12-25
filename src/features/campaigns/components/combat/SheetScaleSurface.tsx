import { useLayoutEffect, useRef, type ReactNode } from "react"
import { measureWindowArea } from "@/components/ui/glass-window-bounds"
import { contentAt, type SheetScale } from "../../table/sheet-scale"
import { bindSheetGestures, type Grab } from "./sheet-gestures"

const HEADER = "[data-window-handle]"
const isField = (target: unknown): target is HTMLElement => target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement

type Props = {
    scale: SheetScale
    /** Em tela pequena a janela já ocupa tudo: ela mesma é a referência. */
    docked: boolean
    touch: boolean
    /** A ficha está na tela, com a escala certa. Chamado a cada medida válida. */
    onFit: () => void
    children: ReactNode
}

/**
 * Mostra a ficha na largura de referência e muda só a escala do desenho. Tudo aqui é aplicado direto nos elementos: durante o
 * redimensionamento a ficha não é renderizada de novo, então o foco, o cursor e o rascunho ficam onde estão.
 */
export function SheetScaleSurface({ children, ...props }: Props) {
    const { scale } = props
    const holder = useRef<HTMLDivElement>(null),
        stage = useRef<HTMLDivElement>(null)
    const latest = useRef(props)
    useLayoutEffect(() => {
        latest.current = props
    })
    useLayoutEffect(() => {
        const box = holder.current!,
            sheet = stage.current!
        const scroller = box.closest<HTMLElement>("[data-window-scroll]"),
            frame = box.closest<HTMLElement>("[data-glass-window]"),
            view = box.closest<HTMLElement>("[data-sheet-view]")
        if (!scroller || !frame || !view) return
        const abort = new AbortController(),
            listen = { signal: abort.signal, capture: true }

        /** Trecho da ficha no canto da área visível. Sem valor, o canto está fora dela, na barra de ações ou na margem. */
        let reading: { x?: number; y?: number } = {}
        let placed = { left: 0, top: 0 }
        let field: HTMLElement | null = null
        let hidden = false

        const edges = () => {
            const outer = scroller.getBoundingClientRect(),
                { left, top } = box.getBoundingClientRect()
            // A janela abre e fecha com `scale`, que entra nas medidas da tela.
            const ratio = outer.width / scroller.offsetWidth || 1
            return { outer, left, top, ratio }
        }
        const remember = () => {
            const { outer, left, top, ratio } = edges(),
                { scale: size, manual } = scale.current()
            const x = contentAt(outer.left, left, size * ratio),
                y = contentAt(outer.top, top, size * ratio)
            reading = { x: manual && x > 0 ? x : undefined, y: y > 0 ? y : undefined }
            placed = { left: scroller.scrollLeft, top: scroller.scrollTop }
        }
        /** Rola até o trecho ficar no ponto pedido da tela. */
        const place = (content: { x?: number; y?: number }, at: { x: number; y: number }) => {
            const { left, top, ratio } = edges(),
                size = scale.current().scale * ratio
            const move = (axis: "scrollLeft" | "scrollTop", start: number, content: number | undefined, target: number) => {
                if (content === undefined) return
                const delta = (start + content * size - target) / ratio
                // Escrever a mesma posição interromperia a rolagem por inércia do toque.
                if (Math.abs(delta) >= 1) scroller[axis] += delta
            }
            move("scrollLeft", left, content.x, at.x)
            move("scrollTop", top, content.y, at.y)
            placed = { left: scroller.scrollLeft, top: scroller.scrollTop }
        }
        const draw = () => {
            const { scale: size, manual } = scale.current()
            box.dataset.sheetScale = manual ? "manual" : "auto"
            sheet.style.width = `${scale.reference}px`
            sheet.style.transform = `scale(${size})`
            box.style.width = `${scale.reference * size}px`
            box.style.height = `${sheet.offsetHeight * size}px`
            const { outer } = edges()
            place(reading, { x: outer.left, y: outer.top })
        }
        const refocus = () => {
            const active = document.activeElement
            // No toque, o foco abriria o teclado. Fora dele, só volta se a pessoa não foi para outro lugar.
            if (latest.current.touch || !field?.isConnected) return
            if (active && active !== document.body && !(frame.contains(active) && active.closest(HEADER))) return
            field.focus({ preventScroll: true })
        }
        const measure = () => {
            const { paddingLeft, paddingRight } = getComputedStyle(scroller)
            const width = scroller.clientWidth && scroller.clientWidth - (Number.parseFloat(paddingLeft) || 0) - (Number.parseFloat(paddingRight) || 0)
            const area = measureWindowArea(frame.parentElement)
            const shown = scale.measure({ area: latest.current.docked ? frame.offsetWidth : area.right - area.left, frame: frame.offsetWidth, view: width })
            if (!shown) {
                hidden = true
                return
            }
            view.style.setProperty("--sheet-view", `${width}px`)
            draw()
            if (hidden) refocus()
            hidden = false
            latest.current.onFit()
        }
        const zoomed = () => {
            draw()
            // A lista de @ aberta fica em outra camada e só se reposiciona quando a página rola.
            const active = document.activeElement
            if (active instanceof HTMLElement && active.isContentEditable && sheet.contains(active)) window.dispatchEvent(new Event("scroll"))
        }
        const grab: Grab = (at) => {
            const { left, top, ratio } = edges(),
                size = scale.current().scale * ratio
            const x = contentAt(at.x, left, size),
                y = contentAt(at.y, top, size)
            const content = { x: x > 0 ? x : undefined, y: y > 0 ? y : undefined }
            return (next, to) => {
                scale.zoomTo(next)
                place(content, to)
                remember()
            }
        }

        /** Minimizar tira o foco do campo: guarda qual era, até a pessoa ir para outro lugar. */
        const track = ({ target }: Event) => {
            if (!scroller.clientWidth || !(target instanceof Element)) return
            if (frame.contains(target) && target.closest(HEADER)) return
            field = isField(target) && sheet.contains(target) ? target : null
        }
        document.addEventListener("focusin", track, listen)
        document.addEventListener("pointerdown", track, listen)
        scroller.addEventListener(
            "scroll",
            () => {
                if (!scroller.clientWidth) return
                // A própria escala rolou a área: o trecho lido continua sendo o que a pessoa escolheu.
                if (scroller.scrollTop === placed.top && scroller.scrollLeft === placed.left) return
                remember()
            },
            { signal: abort.signal },
        )
        bindSheetGestures(frame, scroller, () => scale.current().scale, grab, abort.signal)

        const unsubscribe = scale.subscribe(zoomed)
        const observer = new ResizeObserver(measure)
        // A camada muda com a tela; a área de rolagem, com a janela; a vista e a ficha, com o conteúdo.
        for (const element of [frame.parentElement, scroller, view, sheet]) if (element) observer.observe(element)
        measure()
        return () => {
            abort.abort()
            unsubscribe()
            observer.disconnect()
        }
    }, [scale])
    return (
        <div ref={holder} data-sheet-scale="auto" className="mx-auto">
            <div ref={stage} data-sheet-stage className="origin-top-left">
                {children}
            </div>
        </div>
    )
}
