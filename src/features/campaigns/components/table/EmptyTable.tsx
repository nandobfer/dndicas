import { Button } from "@/components/ui/opex/button"
import { useCampaignScenes } from "../../hooks/useCampaignScenes"
import type { Campaign } from "../../types"

/** Mesa sem cena, para o mestre: escolher uma que já dá para ativar ou criar a primeira (DND-159). */
export function EmptyTable({ campaign, paused, disabled, open }: { campaign: Campaign; paused: boolean; disabled: boolean; open: (section: "create" | "scenes") => void }) {
    const { list } = useCampaignScenes(campaign, paused)
    const total = (list.data?.items.length ?? 0) + (list.data?.broken.length ?? 0)
    const ready = list.data?.items.some((scene) => scene.state === "ready")
    const create = (
        <Button variant={ready ? "secondary" : "default"} disabled={disabled} onClick={() => open("create")}>
            Criar cena
        </Button>
    )
    return (
        <>
            <p className="text-muted-foreground">{ready ? "Escolha uma cena pronta para mostrar o mapa ao grupo." : total ? "Nenhuma cena está pronta. Veja o que falta em cada uma ou crie outra." : "Prepare uma cena para começar a aventura."}</p>
            <div className="flex flex-wrap justify-center gap-2 pointer-coarse:[&>button]:min-h-11">
                {!ready && create}
                {total > 0 && (
                    <Button variant={ready ? "default" : "secondary"} disabled={disabled} onClick={() => open("scenes")}>
                        {ready ? "Escolher cena" : "Abrir cenas"}
                    </Button>
                )}
                {ready && create}
            </div>
        </>
    )
}
