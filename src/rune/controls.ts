import type { RuneContext, RuneEditor, RuneConnection } from "./host-types.js";
import { ui } from "./theme.js";

type Field = {
  editor: RuneEditor;
  change(text: string): void;
  submit?: () => void;
  connections: RuneConnection[];
};

// Desktop owns editors for the window lifetime. Reuse disconnected editors when
// rows change, leaving every field still on screen (and its focus) intact.
export function createEditors(ctx: RuneContext, refresh: () => void) {
  const fields = new Map<string, Field>();
  const spare: RuneEditor[] = [];
  const rendered = new Set<string>();
  function release(key: string, field: Field) {
    for (const connection of field.connections) connection.Disconnect();
    fields.delete(key);
    spare.push(field.editor);
  }
  function detach() {
    for (const [key, field] of fields) release(key, field);
    rendered.clear();
  }
  function bind(
    key: string,
    initial: string,
    change: (text: string) => void,
    submit?: () => void,
    controlled = false,
  ) {
    rendered.add(key);
    let field = fields.get(key);
    if (!field) {
      const reused = spare.pop();
      if (reused?.Focused()) reused.Blur();
      const editor = reused ?? ctx.CreateEditor(initial);
      const created: Field = { editor, change, connections: [] };
      created.connections.push(
        editor.Changed.Connect((text) => created.change(text)),
        editor.Submitted.Connect((text) => {
          created.change(text);
          created.submit?.();
        }),
        editor.FocusChanged.Connect(refresh),
      );
      fields.set(key, created);
      field = created;
      if (submit)
        void Promise.resolve().then(() => {
          if (fields.get(key) === created) editor.Focus();
        });
    }
    const { editor } = field;
    if ((controlled || !editor.Focused()) && editor.Text() !== initial) {
      field.change = () => {};
      editor.SetText(initial);
    }
    field.change = change;
    field.submit = submit;
    return editor;
  }
  return {
    field(
      key: string,
      label: string,
      text: string,
      change: (text: string) => void,
      invalid = false,
      placeholder?: string,
      options?: { width: number; submit?(): void; controlled?: boolean },
    ) {
      return ui.field({
        key,
        label,
        editor: bind(key, text, change, options?.submit, options?.controlled),
        invalid,
        placeholder,
        w: options?.width ?? 132,
        shrink: true,
        minW: 0,
      });
    },
    version: () => Array.from(fields.values(), (field) => field.editor.Version()).join(","),
    render<T>(build: () => T) {
      rendered.clear();
      const page = build();
      for (const [key, field] of fields) if (!rendered.has(key)) release(key, field);
      return page;
    },
    detach,
    dispose() {
      detach();
      spare.length = 0;
    },
  };
}
export type Editors = ReturnType<typeof createEditors>;
