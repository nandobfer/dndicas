/** Do Not Track e Global Privacy Control desligam a coleta neste navegador. */
export function optedOut() {
    if (typeof navigator === "undefined") return false
    return navigator.doNotTrack === "1" || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true
}
/** Avisa quando o pedido pode ter mudado: a configuração do navegador fica fora da página, então basta olhar na volta a ela. */
export function watchOptOut(notify: () => void) {
    document.addEventListener("visibilitychange", notify)
    window.addEventListener("focus", notify)
    return () => {
        document.removeEventListener("visibilitychange", notify)
        window.removeEventListener("focus", notify)
    }
}
