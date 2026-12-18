// The subset of Desktop's plugin contract 1.21 used by this window.
export type RuneConnection = { Disconnect(): void };
export type RuneSignal<T = void> = { Connect(callback: (value: T) => void): RuneConnection };
export type RuneSession = { id: string; directory: string; serverId: string; parentId?: string };
export type RuneEvent = { type: string; serverId: string; directory?: string; data: unknown };
export type RuneServer = {
  RpcAsync(
    id: string,
    method: string,
    input: unknown,
    options: {
      server: "local";
      directory?: string;
      timeout: number;
    },
  ): Promise<{ ok: boolean; status: number; json?: unknown; error?: string }>;
  OnEvent(prefix: string, options: { server: "local" }): RuneSignal<RuneEvent>;
  Connected: RuneSignal<boolean>;
};
export type RuneContribution = { Refresh(): void; Withdraw(): void };
export type RuneNode = object;
export type RuneView = {
  Memo(key: string, version: string, build: () => RuneNode | null): RuneNode | null;
  Handler(fn: () => void): () => void;
};
export type RuneColor = string | object;
export type RuneBox = {
  key?: string;
  gap?: number;
  pad?: number;
  px?: number;
  py?: number;
  w?: number | "full";
  h?: number | "full";
  grow?: number;
  shrink?: boolean;
  minW?: number;
  scrollY?: boolean;
  clip?: boolean;
  align?: "center";
  onPress?: () => void;
};
export type RuneUI = {
  hex(code: string): RuneColor;
  row(props: RuneBox, children: RuneNode[]): RuneNode;
  col(props: RuneBox, children: RuneNode[]): RuneNode;
  text(
    text: string,
    props: {
      color?: RuneColor;
      size?: number;
      weight?: "semibold" | "medium";
      grow?: number;
      shrink?: boolean;
      truncate?: boolean;
      mono?: boolean;
      wrap?: boolean;
    },
  ): RuneNode;
  button(props: {
    text: string;
    size?: "small";
    variant?: "ghost" | "primary";
    loading?: boolean;
    onPress: () => void;
  }): RuneNode;
};
export type RuneProps = {
  sessionId?: string;
  directory?: string;
  server?: string;
  width?: number;
  compact?: boolean;
};
export type RunePill = {
  label: string;
  icon: string;
  title?: string;
  tone?: "success" | "warning" | "danger";
};
export type RuneRender = (view: RuneView, props: RuneProps) => RuneNode | null;
export type RuneServices = {
  Server: RuneServer;
  Servers: { Current(): string | null };
  Sessions: {
    Routed(): RuneSession | null;
    RoutedChanged: RuneSignal<RuneSession | undefined>;
    Changed: RuneSignal<RuneSession>;
  };
  Layout: {
    SetPanelCompact(id: string, compact: boolean): void;
    PanelState(id: string, sessionId?: string): "visible" | "closed" | "selected" | "listed";
  };
  Dialog: { Open(id: string): void; Close(): void; IsOpen(id: string): boolean };
  Theme: { Current(): { id: string } };
  Toast: {
    Show(spec: {
      title: string;
      description: string;
      variant: "default" | "success" | "error";
      duration: number;
      actions?: { label: string; run(): void }[];
    }): { Dismiss(): void };
  };
};
export type RuneContext = {
  GetService<K extends keyof RuneServices>(key: K): RuneServices[K];
  Disposing: RuneSignal;
  AddPanel(spec: {
    id: string;
    title: string;
    icon: string;
    enabled(id: string): boolean;
    render: RuneRender;
  }): RuneContribution;
  AddCommand(spec: { id: string; title: string; run(): void }): RuneContribution;
  AddTitlebarItem(spec: { id: string; show(): RunePill | null; run(): void }): RuneContribution;
  AddComposerPill(spec: {
    id: string;
    show(props: RuneProps): RunePill | null;
    run(props: RuneProps): void;
  }): RuneContribution;
  AddSlot(spec: { id: string; at: "window.bottom"; render: RuneRender }): RuneContribution;
  AddDialog(spec: {
    id: string;
    title: string;
    render(view: RuneView): RuneNode | null;
  }): RuneContribution;
};
