import { Button } from "@/components/ui/opex/button"

/** Sai do "Ver como". Fica entre a borda e a coluna do zoom, e os pedidos de travessia descem para baixo dele (`--table-watch`). */
export function ReturnToMaster({ name, onReturn }: { name?: string; onReturn: () => void }) {
    return (
        <div
            data-table-watch
            className="pointer-events-none absolute left-[calc(var(--table-left,0px)_+_0.5rem)] right-[calc(var(--table-right,0px)_+_var(--table-zoom,0px)_+_0.5rem)] top-[calc(var(--table-top,0px)_+_0.5rem)] z-30 flex justify-center"
        >
            {/* Nome longo encurta: a altura não muda e a ação continua à vista. */}
            <Button className="pointer-events-auto max-w-full gap-1" onClick={onReturn}>
                <span className="min-w-0 truncate">Ver como {name}</span>{" "}
                <span className="shrink-0">· Voltar à visão do mestre</span>
            </Button>
        </div>
    )
}
