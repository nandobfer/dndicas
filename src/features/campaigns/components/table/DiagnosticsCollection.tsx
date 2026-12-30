import { useSyncExternalStore } from "react"
import type { CollectionStatus, DiagnosticCollection } from "../../engine/diagnostic-transport"
import { ENOUGH, type FramesReport, type GroupReport } from "../../engine/frame-samples"

function sending({ phase, waiting, confirmedAt, lost, unknown, failing }: CollectionStatus) {
    if (phase === "off" && waiting) return "Envio ao Opex desativado. Aguardando a confirmação do que já foi enviado."
    // Já houve envio: dizer que os dados ficam só no aparelho valeria apenas para os próximos.
    if (phase === "off" && (unknown || lost || confirmedAt !== null)) return "Envio ao Opex desativado. As novas medições ficam só neste aparelho."
    if (phase === "off") return "Envio ao Opex desativado aqui. Os dados ficam só neste aparelho."
    if (phase === "unsampled") return "Esta abertura da mesa ficou fora da amostragem. Os dados ficam só neste aparelho."
    if (phase === "resampled") return "A amostragem da coleta mudou. Recarregue a página quando for conveniente para voltar a enviar os dados."
    if (phase === "stale") return "A mesa foi atualizada. Recarregue a página quando for conveniente para voltar a enviar os dados."
    // Sem nada na fila nem à espera de confirmação, a mesa parada não faz outro pedido.
    if (failing && (waiting || phase === "checking")) return "Envio ao Opex temporariamente indisponível. A mesa tenta de novo sozinha."
    if (failing) return "Envio ao Opex indisponível na última tentativa. O próximo sai quando houver novas medições."
    if (phase === "checking") return "Verificando o envio ao Opex."
    if (waiting) return "Aguardando a confirmação do Opex."
    return confirmedAt === null ? "Envio ao Opex ativo, uma vez por minuto de uso." : null
}

/** Situação da amostra deste aparelho e do envio ao Opex. */
export function DiagnosticsCollection({ report: { dropped, overhead, ground }, group, collection }: { report: FramesReport; group?: GroupReport; collection: Pick<DiagnosticCollection, "snapshot" | "subscribe"> }) {
    const status = useSyncExternalStore(collection.subscribe, collection.snapshot, collection.snapshot)
    const states = [
        !group ? `${ground ? "Só o vídeo do mapa foi redesenhado no período." : "Sem atividade no período."} Mova a câmera ou um token para iniciar a amostra.` : group.frames < ENOUGH && "Amostra insuficiente nesta atividade.",
        dropped > 0 && `Coleta parcial: ${dropped.toLocaleString("pt-BR")} quadros fora da amostra.`,
        sending(status),
        status.confirmedAt !== null && `Recebimento confirmado pelo Opex às ${new Date(status.confirmedAt).toLocaleTimeString("pt-BR")}.`,
        status.lost > 0 && `Envio parcial: ${status.lost.toLocaleString("pt-BR")} medições não chegaram.`,
        status.unknown > 0 && `Desfecho indisponível: ${status.unknown.toLocaleString("pt-BR")} medições enviadas ficaram sem resposta.`,
    ].filter((state) => typeof state === "string")
    return (
        <div role="status" className="space-y-1 text-xs text-muted-foreground" data-frame-collection>
            {states.map((state) => (
                <p key={state}>{state}</p>
            ))}
            {overhead && <p>Custo da própria medição: {overhead.median.toLocaleString("pt-BR", { maximumFractionDigits: 3 })} ms por quadro (mediana).</p>}
        </div>
    )
}
