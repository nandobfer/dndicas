# Componentes de Interface (UI)

## Visão Geral

O core fornece uma biblioteca completa de **27 componentes** de interface baseados em:
- **Radix UI**: Componentes acessíveis e headless
- **Tailwind CSS v4**: Estilização moderna e responsiva
- **Class Variance Authority (CVA)**: Variantes e estados
- **Lucide React**: Ícones
- **Sonner**: Toast notifications

## Localização dos Componentes

Todos os componentes estão em `src/core/ui/`:
- Componentes são reutilizáveis e seguem padrões de design consistentes
- Componentes usam `cn()` utility para merge de classes
- Acessibilidade é prioridade (ARIA, keyboard navigation)

## Componentes Disponíveis

### Botões e Ações

#### Button
Botão principal com variantes e tamanhos.

```typescript
import { Button } from '@/core/ui/button';

// Variantes
<Button variant="default">Default</Button>
<Button variant="secondary">Secondary</Button>
<Button variant="destructive">Destructive</Button>
<Button variant="outline">Outline</Button>
<Button variant="ghost">Ghost</Button>
<Button variant="link">Link</Button>

// Tamanhos
<Button size="sm">Small</Button>
<Button size="default">Default</Button>
<Button size="lg">Large</Button>
<Button size="icon"><Icon /></Button>

// Com ícones
<Button>
  <Mail className="mr-2 h-4 w-4" />
  Enviar Email
</Button>

// Estados
<Button disabled>Desabilitado</Button>
```

**Localização**: `src/core/ui/button.tsx`

#### Dropdown Menu
Menu dropdown com itens, separadores e labels.

```typescript
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator
} from '@/core/ui/dropdown-menu';

<DropdownMenu>
  <DropdownMenuTrigger asChild>
    <Button variant="outline">Menu</Button>
  </DropdownMenuTrigger>
  <DropdownMenuContent>
    <DropdownMenuLabel>Minha Conta</DropdownMenuLabel>
    <DropdownMenuSeparator />
    <DropdownMenuItem>
      <User className="mr-2 h-4 w-4" />
      Perfil
    </DropdownMenuItem>
    <DropdownMenuItem>Configurações</DropdownMenuItem>
  </DropdownMenuContent>
</DropdownMenu>
```

**Localização**: `src/core/ui/dropdown-menu.tsx`

### Formulários e Inputs

#### Input
Campo de texto com suporte a tipos HTML.

```typescript
import { Input } from '@/core/ui/input';
import { Label } from '@/core/ui/label';

<div>
  <Label htmlFor="email">Email</Label>
  <Input id="email" type="email" placeholder="email@exemplo.com" />
</div>
```

**Localização**: `src/core/ui/input.tsx`

#### Textarea
Campo de texto multilinha.

```typescript
import { Textarea } from '@/core/ui/textarea';

<Textarea placeholder="Digite seu texto..." rows={4} />
```

**Localização**: `src/core/ui/textarea.tsx`

#### Select
Seletor dropdown usando Radix UI.

```typescript
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/core/ui/select';

<Select>
  <SelectTrigger>
    <SelectValue placeholder="Selecione..." />
  </SelectTrigger>
  <SelectContent>
    <SelectItem value="1">Opção 1</SelectItem>
    <SelectItem value="2">Opção 2</SelectItem>
    <SelectItem value="3">Opção 3</SelectItem>
  </SelectContent>
</Select>
```

O `Select` mantém a API do shadcn, mas abre o `SearchPicker`: campo de busca (ignora acentos), opção atual marcada,
fundo opaco, teclado (setas, Enter, Esc) e fechamento ao clicar fora ou no próprio campo, inclusive dentro das janelas
Glass, que interrompem a propagação do `pointerdown`. O `Select` lê as opções dos próprios filhos: coloque os
`SelectItem` direto no JSX (fragmentos, condições e `map` valem), nunca dentro de outro componente. Quando a opção não
for texto simples, informe `textValue` para a busca.

Ao passar o mouse entre opções, só o destaque muda. No `SearchPicker`, anime apenas a opacidade das linhas:
como a lista abre em um portal, animar a posição das opções aplica indevidamente o deslocamento da janela Glass.

**Localização**: `src/components/ui/opex/select.tsx` (`src/core/ui/select.tsx` só o reexporta; teste em
`tests/frontend/components/select.test.tsx`)

#### Switch
Toggle switch para configurações.

```typescript
import { Switch } from '@/core/ui/switch';

<Switch
  checked={enabled}
  onCheckedChange={setEnabled}
/>
```

**Localização**: `src/core/ui/switch.tsx`

#### Checkbox
Caixa de seleção.

```typescript
import { Checkbox } from '@/core/ui/checkbox';

<div className="flex items-center space-x-2">
  <Checkbox id="terms" checked={accepted} onCheckedChange={setAccepted} />
  <Label htmlFor="terms">Aceito os termos</Label>
</div>
```

**Localização**: `src/core/ui/checkbox.tsx`

#### Form
Wrapper para formulários com validação.

```typescript
import { Form } from '@/core/ui/form';

// Usar com react-hook-form + zod
// Ver exemplos nas páginas de CRUD
```

**Localização**: `src/core/ui/form.tsx`

### Feedback e Mensagens

#### Alert
Mensagens de alerta com variantes de cor.

```typescript
import { Alert, AlertTitle, AlertDescription } from '@/core/ui/alert';

<Alert variant="default">
  <AlertTitle>Informação</AlertTitle>
  <AlertDescription>Mensagem informativa.</AlertDescription>
</Alert>

<Alert variant="success">
  <AlertTitle>Sucesso!</AlertTitle>
  <AlertDescription>Operação concluída.</AlertDescription>
</Alert>

<Alert variant="warning">
  <AlertTitle>Atenção</AlertTitle>
  <AlertDescription>Requer confirmação.</AlertDescription>
</Alert>

<Alert variant="destructive">
  <AlertTitle>Erro</AlertTitle>
  <AlertDescription>Algo deu errado.</AlertDescription>
</Alert>

<Alert variant="info">
  <AlertTitle>Dica</AlertTitle>
  <AlertDescription>Informação útil.</AlertDescription>
</Alert>
```

**Localização**: `src/core/ui/alert.tsx`

#### Progress
Barra de progresso.

```typescript
import { Progress } from '@/core/ui/progress';

<Progress value={60} showLabel />
```

**Localização**: `src/core/ui/progress.tsx`

#### Skeleton
Loading placeholder.

```typescript
import { Skeleton } from '@/core/ui/skeleton';

<div className="space-y-2">
  <Skeleton className="h-4 w-full" />
  <Skeleton className="h-4 w-3/4" />
</div>
```

**Localização**: `src/core/ui/skeleton.tsx`

#### Toast
Notificações toast usando Sonner.

```typescript
import { toast } from 'sonner';
import { Toaster } from '@/core/ui/toast';

// No layout principal (já incluído)
<Toaster />

// Uso
toast.success("Operação realizada com sucesso!");
toast.error("Ocorreu um erro!");
toast.info("Informação importante");
toast.warning("Atenção necessária");

// Com ação
toast("Mensagem", {
  action: {
    label: "Desfazer",
    onClick: () => toast.success("Ação desfeita!"),
  },
});
```

**Localização**: `src/core/ui/toast.tsx`

**IMPORTANTE**: O componente `<Toaster />` já está incluído no layout principal (`src/app/layout.tsx`).

### Dados e Display

#### Badge
Indicadores de status, tags, contadores.

```typescript
import { Badge } from '@/core/ui/badge';

// Variantes
<Badge variant="default">Default</Badge>
<Badge variant="secondary">Secondary</Badge>
<Badge variant="destructive">Destructive</Badge>
<Badge variant="outline">Outline</Badge>
<Badge variant="success">Success</Badge>
<Badge variant="warning">Warning</Badge>
<Badge variant="info">Info</Badge>

// Exemplos de uso
<Badge variant="success">Ativo</Badge>
<Badge variant="destructive">Alta Prioridade</Badge>
<Badge variant="outline">12</Badge>
```

**Localização**: `src/core/ui/badge.tsx`

#### Card
Container para conteúdo agrupado.

```typescript
import { Card } from '@/core/ui/card';

<Card className="p-6">
  <h3>Título do Card</h3>
  <p>Conteúdo do card...</p>
</Card>
```

**Localização**: `src/core/ui/card.tsx`

#### Avatar
Imagens de perfil circulares.

```typescript
import { Avatar } from '@/core/ui/avatar';

<Avatar>
  <img src="/avatar.png" alt="User" />
</Avatar>

<Avatar>
  <div className="flex h-full w-full items-center justify-center bg-primary text-primary-foreground">
    JD
  </div>
</Avatar>
```

**Localização**: `src/core/ui/avatar.tsx`

### Layout e Organização

#### Tabs
Navegação em abas.

```typescript
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/core/ui/tabs';

<Tabs defaultValue="tab1">
  <TabsList>
    <TabsTrigger value="tab1">Tab 1</TabsTrigger>
    <TabsTrigger value="tab2">Tab 2</TabsTrigger>
  </TabsList>
  <TabsContent value="tab1">
    Conteúdo da Tab 1
  </TabsContent>
  <TabsContent value="tab2">
    Conteúdo da Tab 2
  </TabsContent>
</Tabs>
```

**Localização**: `src/core/ui/tabs.tsx`

#### Separator
Divisores horizontais ou verticais.

```typescript
import { Separator } from '@/core/ui/separator';

<div>
  <p>Conteúdo acima</p>
  <Separator className="my-4" />
  <p>Conteúdo abaixo</p>
</div>

// Vertical
<div className="flex gap-4">
  <span>Item 1</span>
  <Separator orientation="vertical" className="h-4" />
  <span>Item 2</span>
</div>
```

**Localização**: `src/core/ui/separator.tsx`

#### Sheet
Side panel (drawer).

```typescript
import { Sheet, SheetContent, SheetTrigger, SheetTitle } from '@/core/ui/sheet';

<Sheet>
  <SheetTrigger asChild>
    <Button>Abrir Menu</Button>
  </SheetTrigger>
  <SheetContent side="left">
    <SheetTitle>Título</SheetTitle>
    <div>Conteúdo do sheet...</div>
  </SheetContent>
</Sheet>
```

**Localização**: `src/core/ui/sheet.tsx`

#### VisuallyHidden
Oculta visualmente mantendo acessibilidade.

```typescript
import { VisuallyHidden } from '@/core/ui/visually-hidden';

<VisuallyHidden>
  <h1>Título para leitores de tela</h1>
</VisuallyHidden>
```

**Localização**: `src/core/ui/visually-hidden.tsx`

#### Accordion
Conteúdo expansível com animações.

```typescript
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/core/ui/accordion';

<Accordion type="single" collapsible>
  <AccordionItem value="item-1">
    <AccordionTrigger>Item 1</AccordionTrigger>
    <AccordionContent>
      Conteúdo do primeiro item.
    </AccordionContent>
  </AccordionItem>
  <AccordionItem value="item-2">
    <AccordionTrigger>Item 2</AccordionTrigger>
    <AccordionContent>
      Conteúdo do segundo item.
    </AccordionContent>
  </AccordionItem>
</Accordion>
```

**Localização**: `src/core/ui/accordion.tsx`

### Overlays e Modais

#### Dialog
Modal/Dialog com overlay.

```typescript
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/core/ui/dialog';

<Dialog>
  <DialogTrigger asChild>
    <Button>Abrir Dialog</Button>
  </DialogTrigger>
  <DialogContent>
    <DialogHeader>
      <DialogTitle>Título do Dialog</DialogTitle>
      <DialogDescription>
        Descrição do modal.
      </DialogDescription>
    </DialogHeader>
    <div>Conteúdo...</div>
    <DialogFooter>
      <Button variant="outline">Cancelar</Button>
      <Button>Salvar</Button>
    </DialogFooter>
  </DialogContent>
</Dialog>
```

**Localização**: `src/core/ui/dialog.tsx`

#### Popover
Menu flutuante posicionado.

```typescript
import { Popover, PopoverContent, PopoverTrigger } from '@/core/ui/popover';

<Popover>
  <PopoverTrigger asChild>
    <Button variant="outline">Abrir</Button>
  </PopoverTrigger>
  <PopoverContent>
    <div className="space-y-2">
      <h4 className="font-medium">Popover Title</h4>
      <p>Conteúdo do popover.</p>
    </div>
  </PopoverContent>
</Popover>
```

**Localização**: `src/core/ui/popover.tsx`

#### Tooltip
Dica de contexto ao passar o mouse.

```typescript
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/core/ui/tooltip';

<TooltipProvider>
  <Tooltip>
    <TooltipTrigger asChild>
      <Button variant="outline">Hover me</Button>
    </TooltipTrigger>
    <TooltipContent>
      <p>Informação adicional</p>
    </TooltipContent>
  </Tooltip>
</TooltipProvider>
```

**Localização**: `src/core/ui/tooltip.tsx`

**IMPORTANTE**: Envolva os tooltips com `<TooltipProvider>` uma vez no nível superior ou por grupo.

#### EntityPopover (tooltip de entidade, DND-125)
Comportamento comum do `EntityPreviewTooltip` (catálogo) e das menções das campanhas. Use-o em todo tooltip rico de entidade em vez de montar abertura e fechamento à mão.

```tsx
<EntityPopover entityKey="Magia:abc" onOpen={abrirDetalhes} menu={<GlassDropdownMenuItem>…</GlassDropdownMenuItem>} content={({ close }) => <Resumo close={close} />}>
  <button type="button">Bola de Fogo</button>
</EntityPopover>
```

- O gatilho é um único elemento que aceita foco, eventos e `ref`.
- Mouse: passar abre, clique chama `onOpen`, botão direito abre `menu`. Teclado: seta para baixo entra, Enter abre, Shift+F10 mostra o menu. Toque: tocar abre o tooltip, toque longo abre o menu; inclua `EntityPopoverActions` no conteúdo para dar os botões "Abrir" e "Mais".
- Até 3 níveis abertos (`ENTITY_POPOVER_MAX_LEVELS`), sem reabrir uma entidade dentro dela mesma. Escape fecha um nível por vez e devolve o foco ao gatilho.
- `MentionChip` é só a aparência do badge (ícone, miniatura, `muted`), sem tooltip.

**Localização**: `src/features/rules/components/entity-popover.tsx`

### Seleção e Escolha

#### Radio Group
Seleção única entre opções.

```typescript
import { RadioGroup, RadioGroupItem } from '@/core/ui/radio-group';
import { Label } from '@/core/ui/label';

<RadioGroup value={value} onValueChange={setValue}>
  <div className="flex items-center space-x-2">
    <RadioGroupItem value="option1" id="option1" />
    <Label htmlFor="option1">Opção 1</Label>
  </div>
  <div className="flex items-center space-x-2">
    <RadioGroupItem value="option2" id="option2" />
    <Label htmlFor="option2">Opção 2</Label>
  </div>
</RadioGroup>
```

**Localização**: `src/core/ui/radio-group.tsx`

#### Combobox
Select com busca integrada.

```typescript
import { Combobox, ComboboxOption } from '@/core/ui/combobox';

const options: ComboboxOption[] = [
  { value: "react", label: "React" },
  { value: "vue", label: "Vue" },
  { value: "angular", label: "Angular" },
];

<Combobox
  options={options}
  value={value}
  onValueChange={setValue}
  placeholder="Selecione um framework..."
  searchPlaceholder="Buscar..."
  emptyText="Nenhum resultado."
/>
```

**Localização**: `src/core/ui/combobox.tsx`

### Tabelas e Dados

#### DataTable
Tabela com filtro, ordenação e paginação.

```typescript
import { DataTable, Column } from '@/core/ui/data-table';

interface Item {
  id: string;
  name: string;
  status: string;
}

const columns: Column<Item>[] = [
  { key: "id", header: "ID", sortable: true },
  { key: "name", header: "Nome", sortable: true },
  {
    key: "status",
    header: "Status",
    sortable: true,
    render: (item) => <Badge>{item.status}</Badge>
  },
];

<DataTable
  data={items}
  columns={columns}
  pageSize={10}
/>
```

**Localização**: `src/core/ui/data-table.tsx`

**Features**:
- Filtro de texto global
- Ordenação por colunas (clique no header)
- Paginação automática
- Customização de renderização por coluna
- Responsiva

## Layout do app: header translúcido e botões flutuantes (DND-20)

O app **não tem sidebar** (nem o drawer do mobile). Todas as rotas de `src/app/(dashboard)/layout.tsx`,
inclusive `/sign-in`, `/sign-up` e `/campanhas/convite/[token]`, montam o mesmo header fixo, o conteúdo
na largura toda (`pt-16` para compensar o header) e o rodapé (`GlassFooter`).

**Espaço do topo igual ao lateral.** Abaixo do header fixo vai **só** a compensação exata da altura dele (`pt-16` =
`h-16`); o `<main data-dashboard-content>` tem o mesmo padding nos quatro lados (`p-4`, `lg:p-6`), então o título de
cada página fica a 16px/24px do header, igual à margem lateral. Nada pode entrar no fluxo acima do conteúdo: um
elemento ali fica escondido atrás do header fixo e empurra a página para baixo (foi o caso da antiga faixa do
"Visualizar como", 48px). A entrada das páginas só esmaece (`motionConfig.variants.fade`), sem deslocamento vertical.
O "Visualizar como" do administrador real fica no header (`GlassHeader actions`, `HeaderViewAs`), antes do usuário, e
a faixa amarela da simulação (`ViewAsBanner`) fica logo abaixo do header, só enquanto simula.

### Header (`src/components/ui/glass-header.tsx`)

- Vidro escuro fixo no topo (`fixed inset-x-0 top-0 z-40 h-16 bg-black/40 backdrop-blur-sm border-b border-white/10`): o conteúdo passa por baixo ao rolar.
- Marcações usadas por quem posiciona algo sobre o conteúdo: o header tem `data-app-header` e o `<motion.main>` do layout tem `data-dashboard-content`. O painel maximizado (`useMaximizedFrame`, ex.: Integrações › Logs) ocupa só a parte visível do conteúdo, abaixo do header.
- **Espaçamento igual nos quatro lados:** a barra usa `p-2.5` (10px), em todas as larguras: 10 + logo de 44 + 10 = 64. Não use padding horizontal diferente do vertical. A barra do topo do painel mobile segue a mesma regra (`p-2`).
- **Esquerda:** o logo (`/dndicas-logo.webp`, link para o Início) e, logo após ele (`gap-2.5`), a navegação, alinhada à esquerda e nunca centralizada. **Direita:** `HeaderUserMenu`, empurrado com `ml-auto`.
- **Desktop (a partir de `lg`, 1024px):** `HeaderCategoryMenu`, com **Início** (link direto) e as
  categorias **Fichas**, **Campanhas**, **Catálogo** e **Administração**. Hover do mouse ou clique abrem um
  container glass único com os itens, ancorado na própria categoria: a borda esquerda alinha com a dela
  (`anchorPanelLeft`, medida na tela e limitada a 10px das bordas da janela). Trocar de categoria
  reposiciona e troca o conteúdo do mesmo container, sem fechar; com mouse, o clique
  depois do hover mantém aberto, no toque e no teclado ele alterna. Esc (ouvido no `document`, vale mesmo
  aberto só pelo hover; o foco volta à categoria se estava no menu), clique fora, escolha de item ou mudança
  de rota fecham. Teclado: ↓/Enter/Espaço abrem e focam o
  primeiro item; ↑/↓/Home/End percorrem. O hover só vale para `pointerType === "mouse"` (no toque, o clique).
- **Abaixo de `lg`:** só o avatar e o hambúrguer (`HeaderMobileMenu`), que abre um painel glass (Dialog do
  Radix) com **Início** e as categorias em seções expansíveis; a seção da tela atual abre expandida.
- **Usuário (`HeaderUserMenu`):** avatar, nome (`fullName || email || "Usuário"`) e `APP_VERSION` a partir de
  `lg` (só o avatar abaixo). O menu (`GlassDropdownMenu`) tem **Perfil**, **Feedback** e **Sair** ("Saindo...",
  volta a `/sign-in`). O visitante vê **"Entrar / Cadastrar"** (só o ícone abaixo de `lg`) e não tem menu.
- **Catálogo dentro do Owlbear** (`/?owlbearCatalogEmbed=1`): sem header e sem rodapé. O hook
  `useIsOwlbearCatalogEmbed` (`src/features/owlbear/hooks/`) lê o parâmetro no primeiro render e guarda uma
  marca no `sessionStorage` do iframe, para manter o modo ao navegar dentro dele.
- **Mesa das campanhas** (`/campanhas/[id]?mesa=1` e `/campanhas-maddox/[id]/mesa`): sem header e sem rodapé. A regra é
  `isCampaignTable` (`src/features/campaign-shared/layout.ts`); as demais telas da campanha (lobby, Preparação, Diário,
  entrevistas) mantêm os dois.

### Categorias e itens (`src/lib/config/navigation.ts`)

Para adicionar uma tela à navegação, inclua o item em `NAV_CATEGORIES` (mesmo ícone em desktop e mobile).
`getVisibleNavigation` filtra pelos itens `authenticated` e pelas permissões de `NAV_PERMISSIONS`
(`src/features/perfix/navigation.ts`, perfil efetivo, inclusive "Visualizar como") e **remove categorias
vazias**. `resolveActiveNav` define o destaque por segmento de rota (`/spells` casa `/spells/x`, não
`/spellsx`); um item com regra própria usa `match`: a ficha aberta (`/sheets/[...slug]`) destaca **Fichas ›
Minhas Fichas** e só a lista exata `/sheets` destaca **Administração › Todas as fichas**. No Início o destaque
fica só em **Início**. **Perfil** e **Feedback** ficam só no menu do usuário. Não há título de página nem
breadcrumb no header.

### Botões flutuantes (`src/features/dice-roller/components/global-fab-group.tsx`)

- Grupo fixo no canto inferior direito (`fixed bottom-6 right-6 z-[45]`, abaixo das janelas glass desde DND-68), em linha a partir de `sm` e em
  coluna abaixo. Ordem padrão: **Dados → Agente Opex (`OpexFab`) → Busca**.
- Reordenável por arraste (`@dnd-kit`): `MouseSensor` só ativa após 6px e `TouchSensor` após segurar 250ms
  (tolerância 8px), então clique e rolagem não viram arraste; o clique que encerra um arraste é engolido.
  O arraste só começa em eventos nascidos dentro do botão na DOM (`onlyFromOwnDom`): selecionar texto no chat
  do Opex, aberto em portal, não arrasta. A colisão (`createRowCollisionDetection`) só aceita destino com o
  ponteiro sobre a linha (folga de 16px): solto fora, o botão volta à posição de onde saiu sem mudar a ordem. O arraste fica desligado enquanto a Busca está aberta.
- A ordem fica no `localStorage` (`dndicas:fab-order`, ids `dice`, `opex`, `search`), vale para visitante e
  em todas as telas. Só uma permutação exata dos ids é aceita; qualquer outro valor volta ao padrão
  (`normalizeFabOrder` em `fab-order.ts`).
- O grupo publica a própria largura em `--fab-group-width`, no `<html>`, e a barra de janelas minimizadas termina antes dele. A busca
  aberta não muda essa medida. Não reserve um número fixo: a largura muda com a tela e com os botões à vista.
- Botões ocultos não ocupam espaço e os demais mantêm a ordem salva entre si (`moveFab`): a **Busca** não
  aparece no Início, **Dados** não aparece no Owlbear (SDK disponível ou catálogo embutido) e o **Agente Opex**
  some quando não está liberado (`useOpexFabEnabled`). Um botão que reaparece volta à posição salva.
- Na mesa de campanha, **Dados** só aparece com a barra de dados recolhida e, nesse caso, expande a barra em vez
  de abrir o roller (`table-dice-fab.ts`, DND-121; regras em `modules/campaign-dice.md`).

### Janelas glass (`GlassWindow` + `WindowProvider`, DND-68)

`renameWindow(id, title)` atualiza apenas o título, inclusive na barra, preservando foco, ordem e minimização.
Janelas com `privateContent: true` descartam o conteúdo e o título ao sair, sem mantê-los durante a animação
de fechamento. O Diário da campanha usa essa opção e id estável por campanha, tipo e item (DND-185).

- **Camadas:** header `z-40` < FABs (`global-fab-group`, `global-search-fab`) `z-[45]` < janelas
  `z-[48]` (`WINDOWS_LAYER_Z` em `src/components/ui/glass-window-bounds.ts`) < barra de minimizadas `z-[49]`, para uma
  janela maximizada não a cobrir (DND-183) < popovers, selects,
  dropdowns, tooltips e modais (`z-50` ou mais, via portal). Assim a janela fica por cima do header e dos FABs (o X
  e o minimizar sempre clicáveis) e o que abre de dentro dela continua por cima. Não suba a camada das janelas
  para `z-50` ou mais: os overlays abertos de dentro da janela passariam a ficar atrás dela. Também não suba os
  FABs acima de `z-[48]`.
- **Portais:** todo `container` de portal vem de `usePortalHost()` (`src/components/ui/portal-host.tsx`), porque a janela pode estar
  [destacada](modules/desktop.md#janelas-destacadas) em outra janela do Windows (DND-198). Para medir a tela, use `viewOf(elemento)`.
- **Painel de categorias do header:** é um popover nativo (`popover="manual"` + `showPopover()`), que o navegador desenha
  acima das janelas sem tirá-lo do lugar no DOM: clique fora, Esc e ordem do Tab continuam iguais. Fica em `fixed`, com
  posição relativa à tela. Só ele sobe: o header fica sempre em `z-40`. Não volte a subir o header inteiro com o painel
  aberto (era `has-[#header-category-panel]:z-[49]`): ele cobriria a barra de uma janela no topo da tela. Em navegador sem
  popover, o painel abre na camada do header, atrás das janelas. O menu mobile e o menu do usuário usam portal
  (`z-[60]`/`z-[61]`).
- **Botões da janela sob o painel de categorias:** o painel abre um recorte (`clip-path`) na parte à vista de cada
  `data-window-actions`, então minimizar, maximizar e fechar continuam visíveis e recebem o clique. O que outra janela ou
  o chat já cobre não é recortado (`elementsFromPoint`). No resto da sobreposição, vale o painel.
  Mantenha esse atributo no grupo de botões da `GlassWindow`. Ao mexer nessas camadas, rode
  `node tests/scripts/dnd-163-browser.cjs [chromium|firefox|webkit]`: ele clica por coordenadas, o que o happy-dom não
  verifica. Fica fora do CI.
- **Controles próprios no cabeçalho (`actions`, DND-165):** aparecem antes de minimizar. Marque cada botão com `data-window-action`, ou o
  clique arrasta a janela. Sem `actions`, o cabeçalho não muda. Exemplo: `SheetZoomControls`, na ficha da mesa.
- O container (`data-testid="glass-windows-layer"`) é `pointer-events-none` e não tem `overflow-hidden` (a sombra
  não é cortada nas bordas); a janela tem `pointer-events: auto`. A barra de minimizadas
  (`data-testid="glass-windows-taskbar"`) começa na borda esquerda também no desktop (o recuo da antiga sidebar
  saiu).
- **Barra única de minimizadas (DND-183):** uma janela que não é do `WindowProvider` entra na mesma barra com
  `useMinimizedWindow({ id, title, minimized, hidden, restore, close })`, de `src/core/context/minimized-windows.ts`. Ela
  continua montada, com `hidden`, e guarda conteúdo, rolagem e rascunho. Não crie outra barra nem botão "Restaurar"
  próprio. As entradas seguem a ordem em que foram minimizadas, e um título longo encurta para caber na barra. `close` consulta a guarda da janela: com algo por salvar,
  restaure antes, porque é nela que a confirmação aparece. A altura ocupada sai em `--minimized-windows-height`, no
  `<html>`, só enquanto há janelas na barra.
- **`onMinimize` é opcional:** sem ele não há botão. Use assim em confirmações e listas abertas por cima de outra janela.
- **Movimento livre (DND-150, DND-163):** a janela anda nos dois eixos e fica inteira dentro da área útil
  (`measureWindowArea`), que é a tela inteira, descontadas `--safe-top` e `--safe-bottom`. O header não reduz essa área:
  arrastada ou redimensionada até o topo, a janela o cobre e recebe os cliques na sobreposição; o resto dele segue
  funcionando.
- **Abertura:** a janela abre abaixo do header e só o cobre por ação da pessoa. `WINDOW_OPEN_TOP` (64 px) é só a posição
  inicial, para ela não abrir sobre o cabeçalho da mesa. Use a constante em `initialPosition`; se o header terminar mais
  abaixo (`getHeaderBottom`), vale o fim dele, que também limita a altura de abertura. A posição é comparada por valor: um
  novo render não tira a janela do lugar.
- **Gesto (`use-window-gesture.ts`):** mover e redimensionar usam o mesmo código de ponteiro, não o `drag` do Framer Motion.
  Os limites são medidos no início de cada gesto, a janela só se move após 3 px e o resultado é gravado uma vez, no fim.
  Botão no título precisa de `data-window-action`, senão o clique nele começa um arraste.
- **Redimensionar:** 8 alças (`data-window-resize`), quatro bordas e quatro cantos, irmãs do `GlassCard`, que recorta o
  conteúdo. A borda oposta nunca se move. O teto de 90vw vale só para o tamanho de abertura; depois, o limite é a área
  útil. No toque, as alças crescem para fora da janela (`globals.css`). Pego no meio de uma transição, o gesto parte do
  retângulo que está na tela. A alça do canto inferior direito não cobre a barra de rolagem: no Chromium e no Safari a
  trilha termina antes; no Firefox, que não aceita isso, a alça vira um L em volta da barra (`clip-path`) e as
  marcas dos cantos (`data-window-mark`) encostam na borda, dentro dela.
- **Maximizar:** o botão fica entre minimizar e fechar. É um estado à parte: a posição e o tamanho de antes, em px,
  ficam gravados, então restaurar não depende de a tela ter mudado, e o conteúdo não remonta. A rolagem volta depois que
  a largura e a altura chegam ao destino. Maximizada, a janela ocupa a tela inteira, inclusive sobre o header (DND-163),
  acompanha o tamanho dela e não tem alças nem arraste. A navegação volta ao restaurar, minimizar ou fechar.
- **O que fica guardado:** `layout` (`WindowLayout`: posição, tamanho e maximizado), no `WindowProvider`, porque a
  janela desmonta ao minimizar. As janelas da mesa ficam montadas e guardam o próprio estado.
- **Mudança de tela:** a posição é corrigida e gravada no `resize` e quando a janela muda de tamanho ou reaparece. O header
  entrar ou sair da página não a move. O teclado virtual sobe a janela só pelo CSS, com
  `--window-top` e `--window-y`, sem mudar a posição gravada. Movida ou redimensionada enquanto o teclado a cobre, ela usa
  topo e altura próprios (`data-window-lifted`, `--window-lift-*`) e volta aos gravados quando ele fecha, sem
  reaplicá-los na próxima abertura; X e largura ficam. Maximizar e restaurar com o teclado aberto preserva esse retângulo. Todo gesto tem o topo do teclado como limite de baixo.
- **Defeitos que o gesto próprio corrigiu:** o Framer reaplicava, num simples clique, os limites do arraste anterior (a
  janela voltava sozinha e não alcançava mais a borda); o fim do arraste somava o deslocamento à posição do React, e não
  à da tela; e o `max-width: 90vw` contradizia o limite do redimensionamento. Não volte a usar `drag` nas janelas.
- **Mobile** (< 768 px, ou `docked`) não mudou: a janela ocupa a largura abaixo do header, sem arraste, alças nem maximizar.
- Testes: `tests/frontend/components/glass-window-bounds.test.ts` e `glass-window.test.tsx`. O happy-dom não mede leiaute e
  ignora `min(...)`: bordas, alças, rolagem e toque precisam de conferência no navegador.

### Janelas e painéis da mesa VTT (DND-148)

As janelas da mesa de campanha seguem o padrão da janela de propriedades do token. Tela nova da mesa é montada com as
peças de `src/features/campaigns/components/window/`, sem moldura, rodapé ou campo próprio:

| Peça | Uso |
|---|---|
| `PreparationWindow` (`size`) | Janela que participa da pilha da Preparação, do som e do Escudo do Mestre (`table/window-layer.ts`) |
| `TableWindow` | Janela pequena fora dessa pilha: chamada, gravação e confirmação aberta de dentro de outra (`front`) |
| `ToolPanel` | Painel preso ao mapa, ao lado da barra de ferramentas. Em tela pequena, o de opções abre e fecha pelo dock com transição, sem desmontar |
| `WindowSection` | Grupo com ícone, título e, se for o caso, interruptor que mostra e esconde os detalhes |
| `SwitchRow`, `UnitField`, `TextField`, `SliderField`, `ExactSliderField`, `ColorField`, `IconOptions`, `PresetField`, `SearchField` | Campos com rótulo, unidade, ajuda e erro ligados ao controle |
| `WindowTabs` | Abas dentro da janela, na cor primária e com setas do teclado |
| `WindowTop`, `WindowFooter`, `DraftFooter` | Faixa do topo e rodapé sempre à vista; o `DraftFooter` é o de Aplicar e Descartar |
| `WindowState`, `WindowSkeleton`, `WindowError` | Carregando, erro e vazio; `WindowError` fica ao lado do que falhou |
| `AnimatedList` | Lista em que os itens entram, saem e trocam de lugar |
| `CommandButton` | Comando que espera o anterior sem perder o foco (`aria-disabled` em vez de `disabled`) |

- **Meça a janela, não a tela:** use `@container` (`@md:`, `@lg:`). `sm:` e `md:` valem para a tela e cortam texto numa
  janela estreita em monitor largo.
- **Ao vivo ou rascunho:** comando ao vivo é imediato. Rascunho com Aplicar e Descartar existe nas propriedades do
  token e na iluminação. O rascunho guarda só o que foi mexido, para não desfazer o que outra pessoa mudou.
- **Atualização em tempo real não apaga digitação:** não use a revisão como `key` do formulário. `UnitField` e
  `SliderField` têm `commit` para enviar só ao sair do campo ou soltar.
- **Valor exato:** `SliderField` arredonda ao passo. Onde o valor salvo aceita números entre os passos, use
  `ExactSliderField`, que junta o controle a um campo com unidade.
- **Movimento reduzido:** envolva a moldura com `WindowMotion` (`src/components/motion/window-motion.tsx`).
  `reducedMotion="user"` sozinho ainda anima a opacidade. Ele não alcança animação de CSS (`animate-spin`): essa para na
  regra de `prefers-reduced-motion` do `globals.css`, que lista os atributos das molduras.
- **Saída:** a janela ou o painel sai com transição dentro de `AnimatePresence`, já `inert` e fora da pilha. Quando o acesso cai, quem a
  contém some e ela sai na hora: conteúdo privado não pode esperar a animação.
- **Janela do token:** ela é a referência e não muda de aparência. `TokenFields` mantém nela a cor de erro e o rótulo sem
  clique originais de `UnitField` e `SwitchRow`.
- **Confirmação:** `ConfirmDialog`, nunca `window.confirm`. Ação destrutiva fica separada das demais.

## Abas e seletores (regra obrigatória)

- **Abas**: a aba ativa sempre usa a cor primária do tema. Use `IntegrationTabs`
  (`src/features/integrations/components/tabs/IntegrationTabs.tsx`, `aria-selected:bg-primary`, com
  ícone e troca animada) para seções de página, ou `GlassSelector`/`OptionTabs` para escolher entre
  poucas opções. **Não use `@/core/ui/tabs`**: a aba ativa dele é `bg-background`, preta no tema
  escuro.
- **Seletores**: nunca `<select>` nativo. Use o `Select` de `@/core/ui/select` (abre o
  `SearchPicker`, com busca) para listas dinâmicas ou longas, e `GlassSelector`/`StatusChips` para poucas
  opções fixas (ex.: Todos/Ativos/Inativos). Para "nenhum" ou "todos", use um
  sentinela (`"all"`, `"none"`) e converta na borda do componente.
- **Checkbox**: nunca `<input type="checkbox">` nativo; use `@/core/ui/checkbox`.
- As telas do Perfix e de usuários têm um teste de guarda
  (`tests/frontend/perfix/ui-components-guard.test.ts`) que falha com esses imports/elementos.

## Largura das páginas e telas de chat (regra obrigatória)

- **Páginas do dashboard usam a largura toda.** O layout do dashboard já aplica o padding (`p-4 lg:p-6`); o
  elemento raiz da página é só a pilha (`space-y-6`, ou `flex w-full min-w-0 flex-col gap-6`), **sem**
  `mx-auto` + `max-w-*` (padrão firmado na DND-6). Cards centrados de propósito, como o do convite das
  Campanhas Maddox, são exceção pontual dentro da página, não o invólucro dela.
- **Telas de chat seguem o chat do Agente Opex** (`src/features/opex-agent/components/chat/`):
  - painel com altura própria. Em tela inteira (Campanhas Maddox), a página é uma coluna com a altura da área útil
    (`flex flex-col lg:h-[calc(100dvh_-_7rem_-_var(--view-as-banner-height,0px))] lg:min-h-[640px]`: header do app 4rem +
    padding do `<main>` 1,5rem × 2 e a faixa "Visualizar como", que publica a própria altura nessa variável enquanto aparece),
    cabeçalho compacto `sticky top-16 shrink-0` (gruda porque o wrapper do layout do dashboard usa `overflow-clip`, não
    `overflow-hidden`: nenhum ancestral do conteúdo pode virar contêiner de rolagem, senão nenhum `sticky` das páginas gruda;
    a faixa "Visualizar como" fica no fluxo e sai de vista antes do cabeçalho grudar, então o `top` não a desconta) e o painel em `min-h-0 flex-1` → `h-full flex flex-col`, sem descontar
    a altura do cabeçalho com número fixo; conversa com
    rolagem interna (`role="log"`, `min-h-0 flex-1 overflow-y-auto`) que acompanha o fim enquanto a pessoa não
    sobe, e botão "Ir para o fim". Nunca deixe a caixa crescer com o texto nem role a janela;
  - campo de resposta no rodapé (`border-t`): caixa `flex items-end gap-2 rounded-xl border bg-card px-3 py-2`,
    `Textarea` de uma linha (`rows={1}`, `p-0`) que cresce até 180px e botão redondo `h-8 w-8 rounded-full`;
    dica "Enter envia · Shift+Enter quebra linha";
  - respostas do agente com o `Markdown` de `@/components/ui/opex/markdown` (títulos lilás, negrito âmbar,
    citação ciano, menções do catálogo como badge) sobre fundo neutro, e cursor/pontinhos durante o stream.
- **Ações ao lado de um campo longo** (ex.: link de convite) em colunas estreitas: o campo numa linha própria
  e os botões numa linha abaixo (`grid` com `w-full`), nunca tudo numa linha só.

## Página de Demonstração

Acesse `/ui-components` para ver todos os componentes em ação com exemplos interativos.

**Localização**: `src/app/(dashboard)/ui-components/page.tsx`

A página de demonstração inclui **8 abas organizadas**:
1. **Botões** - Button, Dropdown Menu
2. **Inputs** - Input, Textarea, Select, Combobox, Switch, Checkbox, Radio Group
3. **Feedback** - Toast, Alert, Progress, Skeleton
4. **Dados** - Badge, Avatar
5. **Layout** - Cards, Separator, Accordion
6. **Overlays** - Dialog, Popover, Tooltip
7. **Avançados** - Tabs aninhadas, combinações complexas
8. **Tabelas** - DataTable completa, tabelas simples

Todos com exemplos interativos funcionais!

## Utility: cn()

Todos os componentes usam a função `cn()` para merge de classes CSS:

```typescript
import { cn } from '@/core/utils';

<div className={cn(
  "base-classes",
  condition && "conditional-class",
  className // props
)} />
```

**Localização**: `src/core/utils/index.ts`

## Padrões de Uso

### Formulário Completo

```typescript
import { Input } from '@/core/ui/input';
import { Label } from '@/core/ui/label';
import { Button } from '@/core/ui/button';
import { Card } from '@/core/ui/card';

<Card className="p-6">
  <h3 className="text-lg font-semibold mb-4">Cadastro</h3>
  <div className="space-y-4">
    <div>
      <Label htmlFor="name">Nome</Label>
      <Input id="name" placeholder="Seu nome" />
    </div>
    <div>
      <Label htmlFor="email">Email</Label>
      <Input id="email" type="email" placeholder="seu@email.com" />
    </div>
    <Button className="w-full">Enviar</Button>
  </div>
</Card>
```

### Status com Badge

```typescript
import { Badge } from '@/core/ui/badge';

function StatusBadge({ status }: { status: string }) {
  const variants = {
    active: 'success',
    pending: 'warning',
    inactive: 'destructive',
  } as const;

  return <Badge variant={variants[status]}>{status}</Badge>;
}
```

### Confirmação com Alert

```typescript
import { Alert, AlertTitle, AlertDescription } from '@/core/ui/alert';
import { Button } from '@/core/ui/button';

<Alert variant="warning">
  <AlertTitle>Confirmar Exclusão</AlertTitle>
  <AlertDescription>
    Esta ação não pode ser desfeita.
  </AlertDescription>
  <div className="flex gap-2 mt-4">
    <Button variant="destructive" size="sm">Excluir</Button>
    <Button variant="outline" size="sm">Cancelar</Button>
  </div>
</Alert>
```

### Loading State

```typescript
import { Skeleton } from '@/core/ui/skeleton';

function UserCard({ loading, user }) {
  if (loading) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-12 w-12 rounded-full" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-3/4" />
      </div>
    );
  }

  return <div>{/* user data */}</div>;
}
```

## Acessibilidade

Todos os componentes seguem padrões WCAG 2.1:
- Navegação por teclado
- ARIA attributes apropriados
- Focus management
- Screen reader support

### Exemplo: Dialog Acessível

```typescript
<Sheet>
  <SheetTrigger asChild>
    <Button>
      <span className="sr-only">Abrir menu</span>
      <Menu className="h-4 w-4" />
    </Button>
  </SheetTrigger>
  <SheetContent>
    <VisuallyHidden>
      <SheetTitle>Menu de Navegação</SheetTitle>
    </VisuallyHidden>
    {/* content */}
  </SheetContent>
</Sheet>
```

## Adicionando Novos Componentes

Para adicionar um novo componente ao core:

1. Crie o arquivo em `src/core/ui/nome-componente.tsx`
2. Use TypeScript com tipos apropriados
3. Exporte o componente e suas variantes
4. Use `cn()` para merge de classes
5. Adicione exemplo na página de demonstração
6. Documente neste arquivo

### Template de Componente

```typescript
import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/core/utils"

const componentVariants = cva(
  "base-classes",
  {
    variants: {
      variant: {
        default: "default-classes",
        secondary: "secondary-classes",
      },
      size: {
        default: "h-10 px-4",
        sm: "h-8 px-3",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface ComponentProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof componentVariants> {}

const Component = React.forwardRef<HTMLDivElement, ComponentProps>(
  ({ className, variant, size, ...props }, ref) => {
    return (
      <div
        ref={ref}
        className={cn(componentVariants({ variant, size }), className)}
        {...props}
      />
    )
  }
)
Component.displayName = "Component"

export { Component, componentVariants }
```

## Temas e Customização

Os componentes usam variáveis CSS do Tailwind para temas:

```css
/* Em globals.css */
:root {
  --background: 0 0% 100%;
  --foreground: 222.2 84% 4.9%;
  --primary: 222.2 47.4% 11.2%;
  --primary-foreground: 210 40% 98%;
  /* ... */
}
```

Para customizar, edite:
- `src/app/globals.css` - Variáveis de tema
- `tailwind.config.ts` - Configuração do Tailwind

**Documentação**: Ver `use-para-atualizar-tema-e-componentes-ui.md`

## Lista Completa de Componentes (27)

### Botões e Ações (2)
1. **Button** - Botão com variantes e tamanhos
2. **Dropdown Menu** - Menu dropdown com itens

### Formulários e Inputs (8)
3. **Input** - Campo de texto
4. **Textarea** - Campo multilinha
5. **Select** - Seletor dropdown
6. **Combobox** - Select com busca
7. **Switch** - Toggle on/off
8. **Checkbox** - Caixa de seleção
9. **Radio Group** - Seleção única
10. **Label** - Rótulo de campo

### Feedback e Mensagens (5)
11. **Toast** - Notificações flutuantes (Sonner)
12. **Alert** - Mensagens de alerta (5 variantes)
13. **Progress** - Barra de progresso
14. **Skeleton** - Loading placeholder

### Dados e Display (3)
15. **Badge** - Indicadores (7 variantes)
16. **Avatar** - Imagens de perfil
17. **Card** - Container de conteúdo

### Layout e Organização (6)
18. **Tabs** - Navegação em abas
19. **Separator** - Divisores
20. **Sheet** - Side panel/drawer
21. **Accordion** - Conteúdo expansível
22. **VisuallyHidden** - Acessibilidade

### Overlays e Modais (3)
23. **Dialog** - Modal/dialog
24. **Popover** - Menu flutuante
25. **Tooltip** - Dica de contexto

### Tabelas (2)
26. **DataTable** - Tabela com filtro/sort/paginação
27. **Form** - Wrapper de formulário

## Componentes para Sistemas Administrativos

Componentes essenciais adicionados para desenvolvimento de sistemas empresariais:

### Notificações e Feedback
- **Toast** - Notificações não-invasivas para ações do usuário
- **Alert** - Mensagens importantes com variantes de contexto
- **Progress** - Indicadores visuais de progresso de operações
- **Skeleton** - Estados de carregamento profissionais

### Organização de Dados
- **Badge** - Status, prioridades, categorias, contadores
- **DataTable** - Tabelas interativas com filtros e ordenação
- **Accordion** - Organização de conteúdo expansível (FAQs, categorias)
- **Tabs** - Navegação em abas para conteúdo complexo

### Formulários Avançados
- **Combobox** - Select com busca para listas grandes
- **Radio Group** - Escolhas mutuamente exclusivas
- **Switch** - Ativação/desativação de recursos
- **Dialog** - Modais para formulários e confirmações

### Interação e UX
- **Tooltip** - Ajuda contextual
- **Popover** - Menus e controles adicionais
- **Separator** - Organização visual e hierarquia

## Referências

- [Radix UI Documentation](https://www.radix-ui.com/)
- [Tailwind CSS Documentation](https://tailwindcss.com/)
- [Lucide Icons](https://lucide.dev/)
- [Class Variance Authority](https://cva.style/)
- [Sonner Toast](https://sonner.emilkowal.ski/)
