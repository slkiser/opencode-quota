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
export type RuneLayout = {
  key?: string;
  label?: string;
  help?: string;
  pt?: number;
  pb?: number;
  pl?: number;
  pin?: { left: number; top: number };
  pad?: number;
  px?: number;
  py?: number;
  w?: number | "full";
  h?: number | "full";
  grow?: number;
  shrink?: boolean;
  minW?: number;
  minH?: number;
  maxW?: number;
};
export type RuneBox = RuneLayout & {
  role?: "button";
  focusable?: boolean;
  hover?: RuneColor;
  cursor?: "pointer";
  hoverGroup?: boolean;
  revealOnHover?: boolean;
  onHover?: (event: { entered?: boolean }) => void;
  opacity?: number;
  gap?: number;
  wrap?: boolean;
  justify?: "end" | "between";
  fill?: RuneColor;
  radius?: number;
  border?: RuneColor;
  borderWidth?: number;
  outline?: RuneColor;
  outlineWidth?: number;
  scrollY?: boolean;
  scrollX?: boolean;
  clip?: boolean;
  align?: "center" | "start";
  onPress?: () => void;
};
export type RuneEditor = {
  Text(): string;
  SetText(text: string): void;
  Focused(): boolean;
  Focus(): void;
  Blur(): void;
  Version(): number;
  Changed: RuneSignal<string>;
  Submitted: RuneSignal<string>;
  FocusChanged: RuneSignal<boolean>;
};
export type RuneEntry = { id: string; title: string; description?: string; keywords?: string };
export type RuneDrop = {
  group?: string;
  data?: string;
  placement?: "before" | "inside" | "after";
};
export type RuneUI = {
  dragItem?(
    props: RuneLayout & { group: string; data: string; disabled?: boolean },
    children: RuneNode[],
  ): RuneNode;
  dropZone?(
    props: RuneLayout & { group: string; onDrop(event: RuneDrop): void },
    children: RuneNode[],
  ): RuneNode;
  frame?(
    props: RuneBox & { keys: string[]; onKey(event: { keyName?: string }): void },
    children: RuneNode[],
  ): RuneNode;
  switch(
    props: RuneLayout & {
      checked: boolean;
      disabled?: boolean;
      onChange(event: { checked: boolean }): void;
    },
  ): RuneNode;
  select(
    props: RuneLayout & {
      value?: string;
      options: { value: string; label: string }[];
      placeholder?: string;
      onChange(event: { value: string }): void;
    },
  ): RuneNode;
  pill(
    props: RuneLayout & { key: string; text: string; pressed?: boolean; onPress(): void },
  ): RuneNode;
  field(
    props: RuneLayout & { editor: RuneEditor; invalid?: boolean; placeholder?: string },
  ): RuneNode;
  settingsRow(props: RuneLayout & RuneEntry, control?: RuneNode): RuneNode;
  settingsList(props: RuneLayout & { title?: string }, rows: RuneNode[]): RuneNode;
  hex(code: string): RuneColor;
  divider?(props?: RuneLayout & { color?: RuneColor; vertical?: boolean }): RuneNode;
  box(props: RuneBox, children?: RuneNode[]): RuneNode;
  row(props: RuneBox, children: RuneNode[]): RuneNode;
  col(props: RuneBox, children: RuneNode[]): RuneNode;
  text(
    text: string,
    props: RuneLayout & {
      color?: RuneColor;
      size?: number;
      weight?: "semibold" | "medium";
      lineHeight?: number;
      tabular?: boolean;
      textAlign?: "start" | "end" | "center";
      noWrap?: boolean;
      truncate?: boolean;
      mono?: boolean;
      wrap?: boolean;
    },
  ): RuneNode;
  button(
    props: RuneLayout & {
      text: string;
      size?: "small";
      variant?: "ghost" | "primary" | "neutral";
      loading?: boolean;
      disabled?: boolean;
      onPress: () => void;
    },
  ): RuneNode;
};
export type RuneProps = {
  active?: boolean;
  pane?: "side" | "split" | "bottom";
  placement?: "side" | "mobile";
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
  App: {
    // Available on hosts with contract 1.22; older hosts still load this plugin.
    Route?(): { kind: string };
    VisibilityChanged?: RuneSignal<boolean>;
  };
  Composer: { Directory(): string };
  Server: RuneServer;
  Servers: { Current(): string | null };
  Sessions: {
    Routed(): RuneSession | null;
    RoutedChanged: RuneSignal<RuneSession | undefined>;
    Changed: RuneSignal<RuneSession>;
  };
  System: { CopyText(text: string): void };
  Layout: {
    OpenSettings(pageId?: string): void;
    TogglePanel(id: string): void;
    Narrow(): boolean;
    SetPanelCompact(id: string, compact: boolean): void;
    RegionOpen?(sessionId?: string): boolean;
    SideWidth?(): number;
    ResizeSide?(width: number): void;
    StoredPanels?(sessionId?: string): string[];
    PanelState(id: string, sessionId?: string): "visible" | "closed" | "selected" | "listed";
  };
  Dialog: { Open(id: string): void; Close(): void; IsOpen(id: string): boolean };
  I18n: { Date(ms: number, style: "monthDayTime"): string };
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
  readonly id: string;
  GetService<K extends keyof RuneServices>(key: K): RuneServices[K];
  Disposing: RuneSignal;
  CreateEditor(initial?: string): RuneEditor;
  AddSettingsPage(spec: {
    id: string;
    title: string;
    description: string;
    icon: string;
    entries: RuneEntry[];
    render(view: RuneView, props: { target?: string }): RuneNode | null;
    renderActions?(view: RuneView): RuneNode | null;
  }): RuneContribution;
  AddPanel(spec: {
    id: string;
    title: string;
    icon: string;
    enabled(id: string): boolean;
    onFocus?(props: RuneProps): void;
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
    size?: "x-large";
    id: string;
    title: string;
    render(view: RuneView): RuneNode | null;
  }): RuneContribution;
};
