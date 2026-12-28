/** Espaço ocupado nas bordas da mesa, em px. As variáveis são registradas como comprimento em `globals.css`; fora da mesa valem 0. */
export const readInset = (element: Element, name: "--table-top" | "--table-bottom") =>
    parseFloat(getComputedStyle(element).getPropertyValue(name)) || 0

/** O mapa não muda de tamanho quando as bordas mudam: cabeçalho, faixas e janelas minimizadas publicam a medida no `<html>`. */
export function onInsets(run: () => void) {
    const observer = new MutationObserver(run)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "data-table-compact", "data-table-panel"] })
    return () => observer.disconnect()
}
