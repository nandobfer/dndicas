/** Opção "Enviar diagnóstico detalhado da mesa em produção". A instrumentação e as rotas do Next dividem o mesmo valor. */
const runtime = globalThis as typeof globalThis & { __dndicasDiagnosticDetail?: boolean }
export const detailEnabled = () => runtime.__dndicasDiagnosticDetail === true
export const setDetail = (enabled: boolean) => void (runtime.__dndicasDiagnosticDetail = enabled)
