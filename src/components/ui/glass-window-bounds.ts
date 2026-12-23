/**
 * Limites das janelas glass (`GlassWindow`) no desktop (DND-150).
 *
 * A área útil vai do fim do header fixo (`[data-app-header]`) até a parte de baixo da tela. Sem header, começa no
 * topo da tela (ou da área segura). A janela se move nos dois eixos e fica inteira dentro dessa área.
 */

/** Topo em que as janelas abrem. É só a posição inicial: não limita o movimento. */
export const WINDOW_OPEN_TOP = 64

/** Camada das janelas e da barra de minimizadas: acima do header (z-40) e dos FABs (z-[45]), abaixo dos overlays (z-50+). */
export const WINDOWS_LAYER_Z = 48

/** Avisa que o header fixo entrou ou saiu da tela, o que muda a área útil sem mudar o tamanho da tela. */
export const APP_HEADER_EVENT = "dndicas:app-header"

export type WindowPosition = { x: number, y: number }
export type WindowSize = { width: number, height: number }
export type WindowRect = WindowPosition & WindowSize
export type WindowArea = { left: number, top: number, right: number, bottom: number }
export type WindowEdge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw"

/** O que a janela guarda entre minimizar e reabrir. `size` só existe depois de redimensionar ou maximizar. */
export type WindowLayout = { position: WindowPosition, size?: WindowSize, maximized: boolean }

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max))

/** Fim do header fixo em px; 0 sem header, com header oculto ou fora do navegador. */
export function getHeaderBottom(doc: Document | undefined = typeof document === "undefined" ? undefined : document): number {
    const bottom = doc?.querySelector("[data-app-header]")?.getBoundingClientRect().bottom ?? 0
    return Number.isFinite(bottom) ? Math.max(0, bottom) : 0
}

export function getWindowArea({ viewportWidth, viewportHeight, headerBottom, safeTop = 0, safeBottom = 0 }: {
    viewportWidth: number
    viewportHeight: number
    headerBottom: number
    safeTop?: number
    safeBottom?: number
}): WindowArea {
    const top = Math.max(headerBottom, safeTop)
    return { left: 0, top, right: Math.max(0, viewportWidth), bottom: Math.max(top, viewportHeight - safeBottom) }
}

/** Altura do teclado virtual quando ele sobe as janelas, pela mesma condição da regra do `globals.css`. */
export function getWindowKeyboard(): number {
    const root = document.documentElement
    if (!root.matches("[data-table-keyboard]:not([data-table-compact])")) return 0
    return Number.parseFloat(getComputedStyle(root).getPropertyValue("--keyboard")) || 0
}

/** Mede a área útil da camada em que a janela está. `keyboard` é a altura já coberta pelo teclado virtual. */
export function measureWindowArea(layer?: Element | null, keyboard = 0): WindowArea {
    if (typeof window === "undefined") return { left: 0, top: 0, right: 0, bottom: 0 }
    const root = getComputedStyle(document.documentElement)
    const inset = (name: string) => Number.parseFloat(root.getPropertyValue(name)) || 0
    return getWindowArea({
        viewportWidth: layer?.clientWidth || window.innerWidth,
        viewportHeight: window.innerHeight,
        headerBottom: getHeaderBottom(),
        safeTop: inset("--safe-top"),
        safeBottom: Math.max(inset("--safe-bottom"), keyboard),
    })
}

/** Traz a janela inteira para dentro da área. Maior que a área, ela fica no canto superior esquerdo. */
export function clampWindowPosition(position: WindowPosition, size: WindowSize, area: WindowArea): WindowPosition {
    return {
        x: clamp(Number.isFinite(position.x) ? position.x : area.left, area.left, area.right - size.width),
        y: clamp(Number.isFinite(position.y) ? position.y : area.top, area.top, area.bottom - size.height),
    }
}

/** Um eixo do redimensionamento. `side` diz qual borda se move: -1 a inicial, 1 a final, 0 nenhuma. */
function resizeAxis(start: number, length: number, delta: number, side: -1 | 0 | 1, min: number, from: number, to: number) {
    if (!side) return { start, length }
    // A borda oposta não se move, nem quando o mínimo não cabe no espaço que resta.
    if (side > 0) return { start, length: clamp(length + delta, Math.min(min, to - start), to - start) }
    const end = start + length
    const next = clamp(start + delta, from, Math.max(from, end - min))
    return { start: next, length: end - next }
}

/** Retângulo da janela ao arrastar uma borda ou um canto, a partir do retângulo do início do gesto. */
export function resizeWindow({ rect, edge, dx, dy, min, area }: {
    rect: WindowRect
    edge: WindowEdge
    dx: number
    dy: number
    min: WindowSize
    area: WindowArea
}): WindowRect {
    const x = resizeAxis(rect.x, rect.width, dx, edge.includes("w") ? -1 : edge.includes("e") ? 1 : 0, min.width, area.left, area.right)
    const y = resizeAxis(rect.y, rect.height, dy, edge.includes("n") ? -1 : edge.includes("s") ? 1 : 0, min.height, area.top, area.bottom)
    return { x: x.start, y: y.start, width: x.length, height: y.length }
}

/** Altura máxima da janela para caber na área útil. */
export function getMaxWindowHeight(top: number): string {
    return `calc(100dvh - ${top}px - var(--safe-bottom))`
}
