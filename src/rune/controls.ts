import type { RuneContext, RuneEditor, RuneConnection } from "./host-types.js";
import { ui } from "./theme.js";

type Field = { editor: RuneEditor; change(text: string): void; connections: RuneConnection[] };

// Desktop owns the editors for the window lifetime. Keep one per control, including
// across navigation. SetText can fire Changed, so disconnect the edit during sync.
export function createEditors(ctx: RuneContext, refresh: () => void) {
  const fields = new Map<string, Field>();
  function bind(key: string, initial: string, change: (text: string) => void) {
    let field = fields.get(key);
    if (!field) {
      const editor = ctx.CreateEditor(initial);
      const created: Field = { editor, change, connections: [] };
      created.connections.push(
        editor.Changed.Connect((text) => created.change(text)),
        editor.Submitted.Connect((text) => created.change(text)),
        editor.FocusChanged.Connect(refresh),
      );
      fields.set(key, created);
      field = created;
    }
    const { editor } = field;
    if (!editor.Focused() && editor.Text() !== initial) {
      field.change = () => {};
      editor.SetText(initial);
    }
    field.change = change;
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
    ) {
      return ui.field({
        key,
        label,
        editor: bind(key, text, change),
        invalid,
        placeholder,
        w: 132,
        shrink: true,
        minW: 0,
      });
    },
    version: () => Array.from(fields.values(), (field) => field.editor.Version()).join(","),
    // A provider may disappear on navigation. Release the previous route and its snapshot
    // even if the host never asks for that editor again.
    detach() {
      for (const field of fields.values()) field.change = () => {};
    },
    dispose() {
      for (const field of fields.values())
        for (const connection of field.connections) connection.Disconnect();
      fields.clear();
    },
  };
}
export type Editors = ReturnType<typeof createEditors>;
