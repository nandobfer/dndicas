import { ENOUGH, type FramesReport, type GroupReport } from "../../engine/frame-samples"

/** Situação da amostra deste aparelho. O envio ao Opex depende do receptor de lá (`docs/campaigns/dnd-207/contrato-agregados.md`). */
export function DiagnosticsCollection({ report: { dropped, overhead }, group }: { report: FramesReport; group?: GroupReport }) {
    const states = [
        !group ? "Sem atividade no período. Mova a câmera ou um token para iniciar a amostra." : group.frames < ENOUGH && "Amostra insuficiente nesta atividade.",
        dropped > 0 && `Coleta parcial: ${dropped.toLocaleString("pt-BR")} quadros fora da amostra.`,
    ].filter((state) => typeof state === "string")
    return (
        <div role="status" className="space-y-1 text-xs text-muted-foreground" data-frame-collection>
            {states.map((state) => (
                <p key={state}>{state}</p>
            ))}
            <p>Dados só neste aparelho. O envio ao Opex ainda não está disponível.</p>
            {overhead && <p>Custo da própria medição: {overhead.median.toLocaleString("pt-BR", { maximumFractionDigits: 3 })} ms por quadro (mediana).</p>}
        </div>
    )
}
