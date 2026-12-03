"use client"

import Link from "next/link"
import type { PasswordResetFieldProps, PasswordResetSlots } from "@nandobfer/integracoes/auth/react"
import { Button } from "@/core/ui/button"
import { Input } from "@/core/ui/input"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/core/ui/card"
import { cn } from "@/core/utils"

/**
 * Peças do dndicas nas telas públicas da Autenticação (DND-79: "Esqueci minha senha", nova senha e convite): o mesmo
 * cartão de vidro, campos e botão da tela de entrada. O fluxo, a validação e os textos vêm da biblioteca
 * `@nandobfer/integracoes`.
 */

function Field({ id, label, autoComplete, placeholder, error, disabled, registration, type }: PasswordResetFieldProps & { type: "email" | "password" }) {
    return (
        <div className="space-y-2">
            <label htmlFor={id} className="text-sm font-medium text-white/80">
                {label}
            </label>
            <Input id={id} type={type} autoComplete={autoComplete} placeholder={placeholder} disabled={disabled} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} {...registration} />
            {error && (
                <p id={`${id}-error`} className="text-sm text-red-300">
                    {error}
                </p>
            )}
        </div>
    )
}

export const PASSWORD_RESET_SLOTS: Partial<PasswordResetSlots> = {
    Frame: ({ children, testId }) => (
        <Card data-testid={testId} className="w-full max-w-md border-white/10 bg-black/40 text-white shadow-2xl backdrop-blur-xl">
            <CardContent className="space-y-4 pt-6">{children}</CardContent>
        </Card>
    ),
    Heading: ({ title, description }) => (
        <CardHeader className="px-0 pt-0">
            <CardTitle>{title}</CardTitle>
            {description && <CardDescription className="text-white/60">{description}</CardDescription>}
        </CardHeader>
    ),
    EmailField: (props) => <Field {...props} type="email" />,
    PasswordField: (props) => <Field {...props} type="password" />,
    SubmitButton: ({ children, loading }) => (
        <Button type="submit" className="w-full bg-primary text-primary-foreground hover:bg-primary/90" disabled={loading}>
            {children}
        </Button>
    ),
    ErrorMessage: ({ message }) => (message ? <p className="text-sm text-red-300">{message}</p> : null),
    Message: ({ tone, children }) => (
        <p role="status" className={cn("text-sm", tone === "error" ? "text-red-300" : tone === "success" ? "text-emerald-300" : "text-white/70")}>
            {children}
        </p>
    ),
    BackLink: ({ href, children }) => (
        <Link href={href} className="text-sm text-blue-300 hover:text-blue-200">
            {children}
        </Link>
    ),
}
