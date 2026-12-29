"use client"

import { useState } from "react"
import Link from "next/link"
import { ArrowLeft, Download, MonitorDown } from "lucide-react"
import { Button } from "@/core/ui/button"
import { GlassCard } from "@/components/ui/glass-card"
import { GlassSelector } from "@/components/ui/glass-selector"
import type { PublicChannel, ReleaseResult } from "../server/releases"
import { ReleaseNotes } from "./ReleaseNotes"

const ABOUT: Record<PublicChannel, string> = {
    estavel: "Recomendado para jogar. Recebe só versões prontas.",
    beta: "Recebe as novidades antes, e pode ter falhas. É instalado ao lado do Estável, sem substituí-lo.",
}

/** Página pública de download. Os canais são aplicativos independentes. */
export function DesktopDownload({ releases }: { releases: Record<PublicChannel, ReleaseResult> }) {
    const [channel, setChannel] = useState<PublicChannel>("estavel")
    const result = releases[channel]
    return (
        <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col justify-center gap-6 px-4 py-10">
            <Link href="/" className="flex items-center gap-2 self-start text-sm text-white/60 hover:text-white">
                <ArrowLeft className="size-4" aria-hidden />
                Voltar ao Dndicas
            </Link>
            <header className="space-y-2">
                <h1 className="flex items-center gap-3 text-2xl font-bold">
                    <MonitorDown className="size-7 text-primary" aria-hidden />
                    Dndicas Desktop
                </h1>
                <p className="text-white/70">O Dndicas em uma janela própria no Windows 10 ou 11 de 64 bits, com atualização automática.</p>
            </header>
            <GlassSelector
                value={channel}
                onChange={(value) => setChannel(value as PublicChannel)}
                options={[
                    { value: "estavel", label: "Estável" },
                    { value: "beta", label: "Beta" },
                ]}
                layoutId="desktop-channel"
            />
            <GlassCard className="space-y-4 p-6">
                <p className="text-sm text-white/60">{ABOUT[channel]}</p>
                {result.status === "available" ? (
                    <>
                        <div>
                            <h2 className="text-lg font-semibold">Versão {result.release.version}</h2>
                            <p className="text-sm text-white/50">
                                {new Date(result.release.published).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })} · {Math.max(1, Math.round(result.release.size / 1024 / 1024)).toLocaleString("pt-BR")} MB
                            </p>
                        </div>
                        <Button asChild>
                            <a href={result.release.url} rel="noopener noreferrer">
                                <Download aria-hidden />
                                Baixar para Windows
                            </a>
                        </Button>
                        <section className="space-y-2">
                            <h3 className="text-sm font-semibold">Novidades</h3>
                            <ReleaseNotes text={result.release.notes} />
                        </section>
                        <p className="break-all text-xs text-white/40">SHA-256: {result.release.sha256}</p>
                    </>
                ) : (
                    <p role="status">
                        {result.status === "none" ? "Este canal ainda não está disponível para download público." : "Não foi possível consultar as versões agora. Tente de novo em alguns minutos."}
                    </p>
                )}
            </GlassCard>
        </main>
    )
}
