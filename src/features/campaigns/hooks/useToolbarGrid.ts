import { useLayoutEffect, useRef, useState } from "react"
import { onInsets, readInset } from "../table/insets"

// Medidas em `rem`, as mesmas classes do `TableToolbar`: acompanham o tamanho de fonte da pessoa.
export const cell = 2.25
/** Botão de 44 px, para o dedo. */
export const largeCell = 2.75
const gap = 0.25,
    /** Recuo da área livre (0,5 acima e abaixo) e preenchimento da barra (0,375 de cada lado). */
    frame = 1.75,
    /** Bordas da barra, em px. */
    border = 2

/**
 * Distribui os botões da barra em colunas pela altura livre entre o cabeçalho e a base: o que não cabe abre outra coluna, sem rolagem.
 * O espaço ocupado fica em `--toolbar-space` no elemento pai, para os painéis abrirem ao lado da última coluna.
 * Em tela pequena a barra vira um painel do dock e não ocupa o mapa.
 */
export function useToolbarGrid(size = cell, docked = false) {
    const ref = useRef<HTMLDivElement>(null),
        [rows, set] = useState(1)
    useLayoutEffect(() => {
        const bar = ref.current!,
            area = bar.parentElement!,
            // A camada dos vídeos fica fora do palco e também começa depois da barra.
            hosts = [area, bar.closest<HTMLElement>("[data-campaign-table]")]
        const arrange = () => {
            const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16,
                count = Math.max(1, bar.children.length),
                fit = Math.max(1, Math.floor(((area.clientHeight - readInset(area, "--table-top") - readInset(area, "--table-bottom") - border) / rem - frame + gap) / (size + gap))),
                next = Math.min(count, fit),
                columns = Math.ceil(count / next)
            set(next)
            const space = `calc(var(--table-left, 0px) + ${docked ? 0.5 : 4 + size - cell + (columns - 1) * (size + gap)}rem)`
            hosts.forEach((host) => host?.style.setProperty("--toolbar-space", space))
        }
        const observer = new ResizeObserver(arrange),
            buttons = new MutationObserver(arrange)
        observer.observe(area)
        // A barra muda de tamanho junto com a fonte, mesmo que o mapa não mude.
        observer.observe(bar)
        buttons.observe(bar, { childList: true })
        const off = onInsets(arrange)
        arrange()
        return () => {
            off()
            observer.disconnect()
            buttons.disconnect()
            hosts.forEach((host) => host?.style.removeProperty("--toolbar-space"))
        }
    }, [size, docked])
    return { ref, rows }
}
