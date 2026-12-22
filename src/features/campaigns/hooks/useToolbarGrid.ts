import { useLayoutEffect, useRef, useState } from "react"

// Medidas em `rem`, as mesmas classes do `TableToolbar`: acompanham o tamanho de fonte da pessoa.
export const cell = 2.25
const gap = 0.25,
    /** Recuo do mapa (0,5 acima e abaixo) e preenchimento da barra (0,375 de cada lado). */
    frame = 1.75,
    /** Bordas da barra, em px. */
    border = 2

/**
 * Distribui os botões da barra em colunas pela altura do mapa: o que não cabe abre outra coluna, sem rolagem.
 * O espaço ocupado fica em `--toolbar-space` no elemento pai, para os painéis abrirem ao lado da última coluna.
 */
export function useToolbarGrid() {
    const ref = useRef<HTMLDivElement>(null),
        [rows, set] = useState(1)
    useLayoutEffect(() => {
        const bar = ref.current!,
            area = bar.parentElement!
        const arrange = () => {
            const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16,
                count = Math.max(1, bar.children.length),
                fit = Math.max(1, Math.floor(((area.clientHeight - border) / rem - frame + gap) / (cell + gap))),
                next = Math.min(count, fit),
                columns = Math.ceil(count / next)
            set(next)
            area.style.setProperty("--toolbar-space", `${4 + (columns - 1) * (cell + gap)}rem`)
        }
        const size = new ResizeObserver(arrange),
            buttons = new MutationObserver(arrange)
        size.observe(area)
        // A barra muda de tamanho junto com a fonte, mesmo que o mapa não mude.
        size.observe(bar)
        buttons.observe(bar, { childList: true })
        arrange()
        return () => {
            size.disconnect()
            buttons.disconnect()
            area.style.removeProperty("--toolbar-space")
        }
    }, [])
    return { ref, rows }
}
