/**
 * Intervalo da revalidação da sessão pela tela aberta (DND-79). Na estratégia JWT, a renovação da sessão
 * (`sessionRenewedAt`) só chega ao navegador pelo `Set-Cookie` de `/api/auth/session`: as rotas da API leem a sessão com
 * `getServerSession`, que não devolve cookies. O `SessionProvider` consulta o endpoint neste intervalo, e quem segue
 * usando a mesma tela tem a renovação gravada antes de o prazo vencer (o intervalo é bem menor que o de renovação).
 */
export const SESSION_REFETCH_INTERVAL_SECONDS = 30 * 60
