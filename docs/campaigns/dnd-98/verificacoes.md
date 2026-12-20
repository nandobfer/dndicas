# Verificações automatizadas · DND-98

Worktree `dnd-98`, 20/12/2026. Comandos executados na raiz, com pnpm e Vitest 5.0.5. O MongoDB dos testes de mídia é um replica set descartável. As integrações da biblioteca são simuladas.

| Verificação | Resultado |
|---|---|
| Campanhas, rodada final | 178 testes passaram nos 22 arquivos abaixo. |
| Dependentes de módulos compartilhados | 1.776 passaram e quatro falharam em três arquivos do Maddox na rodada com dois workers (138 arquivos). Houve estouros de tempo e erro de inserção na preparação de dados. |
| Reexecução integral dos três arquivos afetados, em série | 208 testes passaram, incluindo os quatro casos acima. |
| `pnpm exec tsc --noEmit --pretty false` | Código de saída 0. |

As rodadas têm testes em comum. A reexecução usou tempo ampliado, sem modificar a configuração de CI.

## Evidência de consumo

Em `media-library.test.ts`, duas requisições simultâneas com a mesma operação retornaram a mesma geração e acionaram o gerador uma vez. A exclusão da imagem preservou a cota. Para operações diferentes disputando uma vaga, os códigos foram 200 e 429. Uma referência removida antes do despacho liberou a reserva. Falha de storage após o despacho e perda de vínculo durante a geração preservaram a contabilização. O retrato de outro participante solicitado pelo mestre registrou autoria do mestre.

Em `media-consumption.test.ts`, a segunda resposta simulada chegou primeiro (7 tokens), seguida pela primeira (15 tokens). Cada medição manteve a chave da geração, o assunto e a associação com sua resposta. A requisição ao provedor não continha o identificador bruto do solicitante.

## Reprodução (Bash)

```bash
pnpm exec vitest run --maxWorkers=2 --testTimeout=20000 tests/backend/campaigns/{media-library,media-consumption,tokens,realtime-room,preparation,token-assets,token-history,scenes,vision-assets,exploration-access,realtime-admission,realtime-combat}.test.ts tests/frontend/campaigns/{media-library,media-generation,media-viewer,token-workspace,preparation,preparation-integration,table-sheets,table-header,combat-panel,tokens}.test.tsx
pnpm exec vitest related --run --maxWorkers=2 src/features/ai/server/image-generator.ts src/lib/ai/image.ts src/features/maddox/components/campaigns/member-portrait.tsx src/features/ai/server/image-references.ts src/features/ai/server/image-runtime.ts src/features/ai/image-prompts.ts
pnpm exec vitest run --maxWorkers=1 --testTimeout=30000 --silent=true tests/backend/maddox/{scene-images,interviews,tactical-combat}.test.ts
pnpm exec tsc --noEmit --pretty false
```
