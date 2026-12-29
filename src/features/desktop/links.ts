import { BASE_PATH } from "@/lib/base-path"
import { isDesktop, openExternalLink } from "./runtime"

/** Textos públicos: não usam a sessão, e abri-los na janela apagaria o cadastro que está sendo preenchido. */
const PUBLIC_TEXTS = ["/termos", "/privacidade"]

/** Página do próprio site: fica na janela, porque o navegador padrão tem outra sessão. */
function belongsHere(address: string) {
    const url = new URL(address)
    if (url.origin !== window.location.origin || !(url.pathname === BASE_PATH || url.pathname.startsWith(`${BASE_PATH}/`))) return false
    return !PUBLIC_TEXTS.includes(url.pathname.slice(BASE_PATH.length))
}

function linkOf(event: MouseEvent) {
    const link = event.composedPath().find((node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement && Boolean(node.href))
    if (!link || link.hasAttribute("download") || !/^https?:$/.test(new URL(link.href).protocol)) return null
    const apart = event.button === 1 || event.ctrlKey || event.metaKey || event.shiftKey || (link.target !== "" && link.target !== "_self")
    return apart || new URL(link.href).origin !== window.location.origin ? link.href : null
}

let nativeOpen: typeof window.open | undefined
/** Só para as janelas autorizadas pelo aplicativo: qualquer outro endereço ele recusa. */
export const openNativeWindow = (url: string) => (nativeOpen ?? window.open).call(window, url, "_blank", "popup")

function openLink(url: string, onRefused: () => void) {
    if (belongsHere(url)) window.location.assign(url)
    else void openExternalLink(url).catch(onRefused)
}
let refused = () => {}

/** Links de uma janela destacada: ela não navega, então quem os abre é a página principal ou o navegador padrão. */
export function followLinks(view: Window): () => void {
    const abort = new AbortController()
    const click = (event: MouseEvent) => {
        if (!event.isTrusted || event.button > 1) return
        const url = linkOf(event)
        if (!url) return
        event.preventDefault()
        openLink(url, refused)
    }
    // Um link comum que ninguém atendeu trocaria a página da janela destacada.
    const plain = (event: MouseEvent) => {
        const link = event.composedPath().find((node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement && Boolean(node.href))
        if (!link || event.defaultPrevented || link.hasAttribute("download") || !/^https?:$/.test(new URL(link.href).protocol)) return
        event.preventDefault()
        openLink(link.href, refused)
    }
    view.addEventListener("click", click, { capture: true, signal: abort.signal })
    view.addEventListener("auxclick", click, { capture: true, signal: abort.signal })
    view.addEventListener("click", plain, { signal: abort.signal })
    return () => abort.abort()
}

/**
 * Na janela do aplicativo não existem novas abas nem outros sites: o que abriria à parte no próprio site troca a página
 * atual, com os avisos de alteração não salva, e o resto vai para o navegador padrão, só com ação da pessoa. O aplicativo
 * confere o endereço de novo antes de abrir.
 */
export function watchExternalLinks(onRefused: () => void): () => void {
    if (!isDesktop()) return () => undefined
    const abort = new AbortController()
    const open = (url: string) => openLink(url, onRefused)
    refused = onRefused
    const click = (event: MouseEvent) => {
        if (!event.isTrusted || event.button > 1) return
        const url = linkOf(event)
        if (!url) return
        event.preventDefault()
        open(url)
    }
    // Na captura: componentes que interrompem a propagação do clique também têm links externos.
    window.addEventListener("click", click, { capture: true, signal: abort.signal })
    window.addEventListener("auxclick", click, { capture: true, signal: abort.signal })
    const original = window.open
    const replacement: typeof window.open = (url) => {
        if (url && navigator.userActivation?.isActive !== false) open(new URL(String(url), document.baseURI).href)
        return null
    }
    nativeOpen = original
    window.open = replacement
    return () => {
        abort.abort()
        if (window.open === replacement) window.open = original
        nativeOpen = undefined
    }
}
