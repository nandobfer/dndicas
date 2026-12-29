import { isDesktop, openExternalLink } from "./runtime"

function linkOf(event: MouseEvent) {
    const link = event.composedPath().find((node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement && Boolean(node.href))
    if (!link || link.hasAttribute("download") || !/^https?:$/.test(new URL(link.href).protocol)) return null
    const apart = event.button === 1 || event.ctrlKey || event.metaKey || event.shiftKey || (link.target !== "" && link.target !== "_self")
    return apart || new URL(link.href).origin !== window.location.origin ? link.href : null
}

/**
 * Na janela do aplicativo não existem novas abas nem outros sites: esses links vão para o navegador padrão, e só com ação
 * da pessoa. O aplicativo confere o endereço de novo antes de abrir.
 */
export function watchExternalLinks(onRefused: () => void): () => void {
    if (!isDesktop()) return () => undefined
    const abort = new AbortController()
    const open = (url: string) => void openExternalLink(url).catch(onRefused)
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
    window.open = replacement
    return () => {
        abort.abort()
        if (window.open === replacement) window.open = original
    }
}
