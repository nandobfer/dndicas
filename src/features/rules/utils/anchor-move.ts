const MOVED = "dndicas:anchor-move"

/** O conteúdo mudou de lugar na tela sem a página rolar. Avisa o que está aberto em outra camada, ancorado nele. */
export const announceAnchorMove = () => void window.dispatchEvent(new Event(MOVED))
export function onAnchorMove(follow: () => void) {
    window.addEventListener(MOVED, follow)
    return () => window.removeEventListener(MOVED, follow)
}
