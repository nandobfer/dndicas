import type { ComponentProps } from "react"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/core/utils"

/**
 * Comando da mesa que espera a confirmação do anterior. Durante o envio ele ignora o clique, mas continua focável: um
 * botão desabilitado de verdade perderia o foco de quem usa o teclado a cada comando.
 */
export function CommandButton({ busy, onClick, className, ...props }: ComponentProps<typeof Button> & { busy?: boolean }) {
    return (
        <Button
            type="button"
            size="sm"
            {...props}
            aria-disabled={busy || undefined}
            className={cn("aria-disabled:cursor-progress aria-disabled:opacity-60", className)}
            onClick={(e) => {
                if (!busy) onClick?.(e)
            }}
        />
    )
}
