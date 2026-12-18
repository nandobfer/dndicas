"use client"

import { useEffect, useState, type FormEvent } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/opex/dialog"
import { Input } from "@/components/ui/opex/input"
import { Label } from "@/components/ui/opex/label"
import { Textarea } from "@/components/ui/opex/textarea"
import { CLIENT_ID_PATTERN } from "../constants"
import { normalizeOrigin } from "../schemas"
import type { ExternalAppDto } from "../hooks/use-external-apps"

export interface AppFormValues {
    clientId: string
    name: string
    allowedOrigins: string[]
}

/** Origens digitadas uma por linha (ou separadas por vírgula) → lista normalizada, ou o erro em pt-BR. */
export function parseOrigins(text: string): { origins: string[]; error: string | null } {
    const entries = text.split(/[\n,]/).map((value) => value.trim()).filter(Boolean)
    const origins: string[] = []
    for (const entry of entries) {
        const origin = normalizeOrigin(entry)
        if (!origin) return { origins: [], error: `Origem inválida: "${entry}". Informe só o endereço, como https://bardin.exemplo.com` }
        if (!origins.includes(origin)) origins.push(origin)
    }
    return { origins, error: null }
}

/** Cadastro (com o identificador) e edição (nome e origens) de um app externo. */
export function AppFormDialog({ open, app, pending, onOpenChange, onSubmit }: { open: boolean; app: ExternalAppDto | null; pending: boolean; onOpenChange: (open: boolean) => void; onSubmit: (values: AppFormValues) => void }) {
    const [clientId, setClientId] = useState("")
    const [name, setName] = useState("")
    const [originsText, setOriginsText] = useState("")
    const [error, setError] = useState<string | null>(null)

    useEffect(() => {
        if (!open) return
        setClientId(app?.clientId ?? "")
        setName(app?.name ?? "")
        setOriginsText(app?.allowedOrigins.join("\n") ?? "")
        setError(null)
    }, [app, open])

    const submit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault()
        const id = clientId.trim()
        if (!app && !CLIENT_ID_PATTERN.test(id)) return setError("Identificador inválido: use de 3 a 40 letras minúsculas, números ou hífens.")
        if (name.trim().length < 2) return setError("Informe o nome do app.")
        const parsed = parseOrigins(originsText)
        if (parsed.error) return setError(parsed.error)
        setError(null)
        onSubmit({ clientId: id, name: name.trim(), allowedOrigins: parsed.origins })
    }

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent>
                <form onSubmit={submit} className="space-y-4">
                    <DialogHeader>
                        <DialogTitle>{app ? `Editar ${app.name}` : "Cadastrar app externo"}</DialogTitle>
                        <DialogDescription>O app poderá pedir que as pessoas entrem com a conta do Dungeons & Dicas.</DialogDescription>
                    </DialogHeader>
                    <div className="space-y-2">
                        <Label htmlFor="external-app-client-id">Identificador</Label>
                        <Input id="external-app-client-id" value={clientId} onChange={(event) => setClientId(event.target.value.toLowerCase())} placeholder="bardin" disabled={Boolean(app)} autoComplete="off" />
                        <p className="text-xs text-muted-foreground">{app ? "O identificador não muda depois do cadastro." : "Usado no link de conexão (?app=). Não pode ser alterado depois."}</p>
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="external-app-name">Nome exibido</Label>
                        <Input id="external-app-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Bardin" autoComplete="off" />
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="external-app-origins">Origens permitidas</Label>
                        <Textarea id="external-app-origins" value={originsText} onChange={(event) => setOriginsText(event.target.value)} placeholder={"https://bardin.exemplo.com"} rows={3} />
                        <p className="text-xs text-muted-foreground">Uma por linha. Só elas podem buscar a configuração de conexão pelo navegador.</p>
                    </div>
                    {error && (
                        <p role="alert" className="text-sm text-red-300">
                            {error}
                        </p>
                    )}
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
                            Cancelar
                        </Button>
                        <Button type="submit" disabled={pending}>
                            {pending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden />} {app ? "Salvar" : "Cadastrar"}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}
