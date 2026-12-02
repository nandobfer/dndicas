import "@/lib/integrations/runtime"
import { acceptLegal, getCurrentLegal, getMyLegal } from "@nandobfer/integracoes/termos/server"
import type { LegalVersionDto, MyLegalDto } from "@nandobfer/integracoes/termos"

/**
 * Termos e privacidade no dndicas (DND-79), sobre o módulo `@nandobfer/integracoes/termos`: a versão vigente (páginas
 * públicas `/termos` e `/privacidade` e o cadastro), o aceite de quem já tem conta (aviso não bloqueante) e o aceite no
 * cadastro, exigido só quando há versão publicada.
 */

export const LEGAL_ACCEPT_REQUIRED_CODE = "LEGAL_ACCEPT_REQUIRED"
export const LEGAL_ACCEPT_REQUIRED_MESSAGE = "Para criar a conta, leia e aceite os termos de uso e a política de privacidade."

export async function currentLegal(): Promise<LegalVersionDto | null> {
    return getCurrentLegal()
}

export async function myLegal(userId: string): Promise<MyLegalDto> {
    return getMyLegal(userId)
}

/** Aceite da versão vigente pela pessoa logada (409 quando a versão não é mais a vigente). */
export async function acceptCurrentLegal(userId: string, versao: number): Promise<{ versao: number; aceitoEm: string }> {
    const current = (await getCurrentLegal())?.versao ?? 0
    return acceptLegal(versao, userId, current)
}

/**
 * Regra do cadastro (D5): com versão publicada, a conta só é criada com o aceite DESSA versão; sem versão publicada, o
 * cadastro segue aberto, sem aceite. Devolve a versão a gravar no usuário (ou `null`) ou o motivo da recusa.
 */
export async function signupLegalDecision(acceptedVersion: number | null | undefined): Promise<{ ok: true; versao: number | null } | { ok: false; code: string; message: string }> {
    const current = await getCurrentLegal()
    if (!current) return { ok: true, versao: null }
    if (acceptedVersion !== current.versao) return { ok: false, code: LEGAL_ACCEPT_REQUIRED_CODE, message: LEGAL_ACCEPT_REQUIRED_MESSAGE }
    return { ok: true, versao: current.versao }
}
