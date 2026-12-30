"use client"

import { useEffect, useLayoutEffect, useState, type ReactNode } from "react"
import { AppWindow, ArrowUpRight, PanelTopClose, RotateCcw, Undo2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/opex/dropdown-menu"
import { hasCapability, useDesktop } from "../runtime"
import { attachAll, collapseWindows, decideExit, focusDetached, resetWindows, restoreWindows, startWindows } from "./coordinator"
import { DesktopWindowsContext, useDesktopWindows } from "./useDetachable"

/** Liga as janelas destacáveis à mesa aberta. A organização é de cada conta, campanha e papel. */
export function DesktopWindows({ userId, campaignId, role, simulating = false, children }: { userId: string; campaignId: string; role: string; /** O mestre está em "Ver como jogador", ou entrando e saindo dela. */ simulating?: boolean; children: ReactNode }) {
    const enabled = hasCapability("desktop.windows", useDesktop())
    const context = enabled ? `${userId}:${campaignId}:${role}` : null
    useEffect(() => (context ? startWindows(context) : undefined), [context])
    const collapsed = enabled && simulating
    // Antes de a tela ser pintada: a visão do jogador nunca divide o monitor com o que é só do mestre.
    useLayoutEffect(() => {
        if (!collapsed) return
        collapseWindows(true)
        return () => collapseWindows(false)
    }, [collapsed])
    return (
        <DesktopWindowsContext.Provider value={context}>
            {children}
            {enabled && <ExitDialog />}
        </DesktopWindowsContext.Provider>
    )
}

function ExitDialog() {
    const { exiting } = useDesktopWindows()
    return (
        <ConfirmDialog
            open={exiting}
            onOpenChange={(open) => !open && decideExit(false)}
            title="Fechar o Dndicas Desktop?"
            description="Há alterações que ainda não foram salvas. Se você fechar agora, elas serão perdidas."
            confirmLabel="Fechar e perder alterações"
            variant="destructive"
            onConfirm={() => decideExit(true)}
        />
    )
}

/** Menu "Janelas" da mesa. Só existe no aplicativo. */
export function DesktopWindowsMenu() {
    const { context, slots, collapsed } = useDesktopWindows()
    const [resetting, askReset] = useState(false)
    if (!context) return null
    const detached = slots.filter(({ phase }) => phase === "detached")
    const restore = async () => {
        if (!(await restoreWindows())) toast.info("Nenhuma outra janela para restaurar.")
    }
    const reset = () => {
        askReset(false)
        resetWindows().then(
            () => toast.success("Organização das janelas redefinida."),
            () => toast.error("Não foi possível redefinir as janelas", { description: "Tente de novo." }),
        )
    }
    return (
        <>
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <Button size="sm" variant="ghost">
                        <AppWindow aria-hidden /> Janelas{detached.length > 0 && ` · ${detached.length}`}
                    </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="max-w-80">
                    <DropdownMenuLabel>{detached.length ? "Trazer à frente" : "Nenhuma janela destacada"}</DropdownMenuLabel>
                    {detached.map(({ key, title }) => (
                        <DropdownMenuItem key={key} onSelect={() => focusDetached(key)}>
                            <ArrowUpRight aria-hidden /> <span className="truncate">{title}</span>
                        </DropdownMenuItem>
                    ))}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem disabled={!detached.length} onSelect={attachAll}>
                        <PanelTopClose aria-hidden /> Reintegrar todas
                    </DropdownMenuItem>
                    <DropdownMenuItem disabled={collapsed} onSelect={() => void restore()}>
                        <Undo2 aria-hidden /> Restaurar janelas
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => askReset(true)}>
                        <RotateCcw aria-hidden /> Redefinir organização…
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
            <ConfirmDialog
                open={resetting}
                onOpenChange={askReset}
                title="Redefinir a organização das janelas?"
                description="As janelas voltam para a mesa e as posições salvas nesta campanha são apagadas. Nenhum conteúdo é perdido."
                confirmLabel="Redefinir"
                onConfirm={reset}
            />
        </>
    )
}
