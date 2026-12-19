/** @jsxImportSource @opentui/solid */
/** Plain text navigation and aligned inspector fields share the same keyboard and mouse actions. */
import type { MouseEvent } from "@opentui/core";
import type { JSX } from "@opentui/solid";
import { For, Show } from "solid-js";
import { columnsOf } from "../../view/columns.js";
import { fit } from "../../view/format.js";
import type { OptionLine } from "./option-line.js";
import type { WindowTheme } from "./shell.js";
import type { Interaction } from "./studio-model.js";

export type Action = {
  id: string;
  label: string;
  active?: boolean;
  muted?: boolean;
  option?: OptionLine;
  value?: string;
  toggle?: boolean;
  choices?: Action[];
  run?: () => void;
  cycle?: (delta: number) => void;
};

export function studioButtons(props: {
  theme: () => WindowTheme;
  selected: () => string;
  select: (id: string) => void;
  mode: () => Interaction;
  ready: () => boolean;
  clickAllowed: () => boolean;
  action: (id: string, delta?: number) => void;
  type: (id: string) => void;
  double: (id: string) => boolean;
  input: (width: number, placeholder: string) => JSX.Element;
  width: () => number;
}) {
  const { theme, selected, select, mode } = props;
  const accent = () => theme().text.action.primary.selected;
  const background = (button: Action) =>
    selected() === button.id ? theme().background.action.primary.focused : undefined;
  const color = (button: Action) =>
    selected() === button.id
      ? theme().text.action.primary.focused
      : button.active
        ? accent()
        : button.muted
          ? theme().text.muted
          : theme().text.base;
  function press(button: Action, event: MouseEvent) {
    if (event.button !== 0 || !props.ready()) return;
    select(button.id);
    if (button.option?.typed && props.double(button.id)) props.type(button.id);
  }
  function release(button: Action, event: MouseEvent, delta?: number) {
    if (!props.clickAllowed() || (event && event.button !== 0)) return;
    select(button.id);
    props.action(button.id, delta);
  }

  function Links(input: { actions: Action[]; separator?: string }) {
    return (
      <For each={input.actions}>
        {(button: Action, index: () => number) => (
          <>
            <Show when={index() > 0 && input.separator}>
              <text fg={theme().text.muted} selectable={false}>
                {input.separator}
              </text>
            </Show>
            <text
              id={"quota-settings." + button.id}
              fg={color(button)}
              bg={background(button)}
              selectable={false}
              onMouseDown={(event: MouseEvent) => {
                press(button, event);
              }}
              onMouseUp={(event: MouseEvent) => {
                event?.stopPropagation?.();
                release(button, event);
              }}
            >
              {button.label}
            </text>
          </>
        )}
      </For>
    );
  }

  function Field(input: { button: Action }) {
    const button = input.button;
    const editing = () => {
      const state = mode();
      return state.state === "rename" && state.input.id === button.id;
    };
    const swatch = () => (button.option?.run ? undefined : button.option?.swatches?.()[0]);
    const arrows = !!button.cycle && button.toggle === undefined && !button.choices;
    const value = button.value ?? "";
    const room = () => Math.max(1, props.width() - (swatch() ? 2 : 0) - (arrows ? 5 : 1));
    const labelRoom = () =>
      Math.max(1, room() - Math.min(columnsOf(value), Math.floor(room() / 2)));
    const labelWidth = () => Math.min(columnsOf(button.label), labelRoom());
    const arrow = (delta: number) => (event: MouseEvent) => {
      event.stopPropagation();
      release(button, event, delta);
    };
    return (
      <box
        id={"quota-settings." + button.id}
        flexDirection="row"
        flexWrap="wrap"
        justifyContent="space-between"
        flexShrink={0}
        columnGap={1}
        backgroundColor={background(button)}
        onMouseDown={(event: MouseEvent) => press(button, event)}
        onMouseUp={(event: MouseEvent) => release(button, event)}
      >
        <text fg={color(button)} selectable={false} wrapMode="none">
          <Show when={swatch()}>
            <span style={{ fg: swatch() }}>{"■ "}</span>
          </Show>
          {fit(button.label, labelWidth())}
        </text>
        <Show
          when={editing()}
          fallback={
            <box flexDirection="row" flexShrink={0}>
              <Show
                when={button.choices}
                fallback={
                  <>
                    <Show when={arrows}>
                      <text fg={accent()} selectable={false} onMouseUp={arrow(-1)}>
                        ‹{" "}
                      </text>
                    </Show>
                    <text
                      fg={
                        button.toggle
                          ? accent()
                          : button.toggle === false
                            ? theme().text.muted
                            : color(button)
                      }
                      selectable={false}
                      wrapMode="none"
                    >
                      {fit(value, Math.max(0, Math.min(columnsOf(value), room() - labelWidth())))}
                    </text>
                    <Show when={arrows}>
                      <text fg={accent()} selectable={false} onMouseUp={arrow(1)}>
                        {" "}
                        ›
                      </text>
                    </Show>
                  </>
                }
              >
                {(choices: () => Action[]) => <Links actions={choices()} separator="  ·  " />}
              </Show>
            </box>
          }
        >
          {(_editing: () => boolean) => props.input(16, button.option?.typed?.placeholder ?? "")}
        </Show>
      </box>
    );
  }
  function Fields(input: { actions: Action[]; compact?: boolean }) {
    return (
      <box flexDirection="column" rowGap={input.compact ? 0 : 1} flexShrink={0}>
        <For each={input.actions}>{(button: Action) => <Field button={button} />}</For>
      </box>
    );
  }
  return { Links, Fields };
}
