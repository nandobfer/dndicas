import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
export function ResetExplorationDialog({
    scene,
    target,
    close,
    confirm,
}: {
    scene: string
    target: string
    close: () => void
    confirm: () => void
}) {
    return (
        <ConfirmDialog
            open
            title="Reiniciar exploração?"
            description="As áreas lembradas e reveladas manualmente serão apagadas para os participantes selecionados. As regiões que eles enxergam agora continuarão visíveis. Esta ação não pode ser desfeita."
            items={[scene, target]}
            variant="destructive"
            confirmLabel="Reiniciar exploração"
            cancelLabel="Cancelar"
            onOpenChange={close}
            onConfirm={() => {
                close()
                confirm()
            }}
        />
    )
}
