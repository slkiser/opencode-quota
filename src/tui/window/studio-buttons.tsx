/** @jsxImportSource @opentui/solid */
/** Compact controls wrap between actions. Each field keeps its name, arrows and value together. */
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
  function Button(input: { button: Action }) {
    const button = input.button;
    const lit = () => selected() === button.id;
    const fg = () =>
      lit()
        ? theme().text.action.primary.focused
        : button.muted
          ? theme().text.muted
          : button.active
            ? theme().text.action.primary.selected
            : theme().text.base;
    const swatch = () => {
      const colors = button.option?.swatches?.();
      return colors?.length === 1 ? colors[0] : undefined;
    };
    const editing = () => {
      const state = mode();
      return state.state === "rename" && state.input.id === button.id;
    };
    const value = button.value ?? "";
    const padding = button.value === undefined ? 2 : button.option?.run ? 5 : 7;
    const room = () => Math.max(1, props.width() - (swatch() ? 3 : 0) - padding);
    const labelWidth = () =>
      Math.min(
        columnsOf(button.label),
        Math.max(1, room() - Math.min(columnsOf(value), Math.floor(room() / 2))),
      );
    const arrow = (delta: number) => (event: MouseEvent) => {
      event?.stopPropagation();
      if (!props.clickAllowed()) return;
      select(button.id);
      props.action(button.id, delta);
    };
    return (
      <box
        id={"quota-settings." + button.id}
        flexDirection="row"
        flexShrink={0}
        backgroundColor={
          lit() ? theme().background.action.primary.focused : theme().background.raised.high
        }
        onMouseDown={(event: MouseEvent) => {
          if (event.button !== 0 || !props.ready()) return;
          select(button.id);
          if (button.option?.typed && props.double(button.id)) props.type(button.id);
        }}
        onMouseUp={(event: MouseEvent) => {
          if (!props.clickAllowed() || (event && event.button !== 0)) return;
          select(button.id);
          props.action(button.id);
        }}
      >
        <Show
          when={editing()}
          fallback={
            <>
              <text fg={fg()} selectable={false} wrapMode="none">
                {" "}
                <Show when={swatch()}>
                  <span style={{ fg: swatch() }}>{"██ "}</span>
                </Show>
                {fit(button.label, labelWidth()) + " "}
              </text>
              <Show when={button.value !== undefined}>
                <Show when={button.cycle}>
                  <text fg={fg()} selectable={false} onMouseUp={arrow(-1)}>
                    ‹{" "}
                  </text>
                </Show>
                <text fg={fg()} selectable={false} wrapMode="none">
                  {fit(value, Math.max(1, Math.min(columnsOf(value), room() - labelWidth())))}
                  {button.option?.run ? " ▸ " : ""}
                </text>
                <Show when={button.cycle}>
                  <text fg={fg()} selectable={false} onMouseUp={arrow(1)}>
                    {" "}
                    ›{" "}
                  </text>
                </Show>
              </Show>
            </>
          }
        >
          {(_editing: () => boolean) => props.input(16, button.option?.typed?.placeholder ?? "")}
        </Show>
      </box>
    );
  }
  return function Buttons(input: { actions: Action[]; label?: string }) {
    return (
      <box flexDirection="row" flexWrap="wrap" columnGap={1} flexShrink={1} maxWidth="100%">
        <Show when={input.label}>
          <text fg={theme().text.muted} selectable={false}>
            {input.label}
          </text>
        </Show>
        <For each={input.actions}>{(button: Action) => <Button button={button} />}</For>
      </box>
    );
  };
}
