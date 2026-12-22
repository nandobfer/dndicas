import { useLayoutEffect, useRef, useState } from "react"

const cell = 36,
    gap = 4,
    /** Recuo do mapa (8 px acima e abaixo), preenchimento e borda da barra. */
    frame = 16 + 14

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
            const count = Math.max(1, bar.children.length),
                fit = Math.max(1, Math.floor((area.clientHeight - frame + gap) / (cell + gap))),
                next = Math.min(count, fit),
                columns = Math.ceil(count / next)
            set(next)
            area.style.setProperty("--toolbar-space", `${64 + (columns - 1) * (cell + gap)}px`)
        }
        const size = new ResizeObserver(arrange),
            buttons = new MutationObserver(arrange)
        size.observe(area)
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
