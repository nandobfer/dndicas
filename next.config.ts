import type { NextConfig } from "next";
import { BASE_PATH } from './src/lib/base-path'
import { CONNECT_PAGE_HEADER_SOURCES, CONNECT_PAGE_SECURITY_HEADERS } from "./src/features/external-apps/security-headers";
import { DESKTOP_AUTH_HEADERS } from "./src/features/desktop/security-headers";

const nextConfig: NextConfig = {
    basePath: BASE_PATH,
    // DND-127: os leitores de materiais usam as fontes, os CMaps e o canvas nativo do pacote instalado.
    serverExternalPackages: ["pdfjs-dist"],
    images: {
        unoptimized: true,
        remotePatterns: [
            {
                protocol: "https",
                hostname: "img.clerk.com"
            }
        ]
    },
    async headers() {
        return [
            {
                source: "/favicon.ico",
                headers: [
                    { key: "Access-Control-Allow-Origin", value: "*" },
                    { key: "Access-Control-Allow-Methods", value: "GET, OPTIONS" },
                    { key: "Access-Control-Allow-Headers", value: "Content-Type" },
                ],
            },
            {
                source: "/dndicas-1.svg",
                headers: [
                    { key: "Access-Control-Allow-Origin", value: "*" },
                    { key: "Access-Control-Allow-Methods", value: "GET, OPTIONS" },
                    { key: "Access-Control-Allow-Headers", value: "Content-Type" },
                ],
            },
            ...[
                "/owlbear/catalog.svg",
                "/owlbear/sheet.svg",
                "/owlbear/npc.svg",
                "/owlbear/dice.svg",
            ].map((source) => ({
                source,
                headers: [
                    { key: "Access-Control-Allow-Origin", value: "*" },
                    { key: "Access-Control-Allow-Methods", value: "GET, OPTIONS" },
                    { key: "Access-Control-Allow-Headers", value: "Content-Type" },
                ],
            })),
            // DND-82: a página de consentimento dos apps externos não pode ser enquadrada (clickjacking).
            ...CONNECT_PAGE_HEADER_SOURCES.map((source) => ({ source, headers: [...CONNECT_PAGE_SECURITY_HEADERS] })),
            DESKTOP_AUTH_HEADERS,
        ]
    },
}

export default nextConfig;
