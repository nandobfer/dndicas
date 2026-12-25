/** Do Not Track e Global Privacy Control desligam a coleta neste navegador. */
export function optedOut() {
    if (typeof navigator === "undefined") return false
    return navigator.doNotTrack === "1" || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true
}
