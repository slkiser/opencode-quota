import { createRoot } from "solid-js";
import { expect, it, vi } from "vite-plus/test";
import { PageHeader } from "../src/gui/settings-page.js";
import { STYLE } from "../src/gui/style.js";
import { stubJsx } from "./helpers/fake-tui-host.js";

it("keeps the intro outside the non-wrapping title and save status row", () => {
  stubJsx();
  try {
    createRoot((dispose) => {
      const header = PageHeader({
        ctx: { t: (key: string) => key } as never,
        actions: "actions",
      });
      expect(header).toMatchObject({
        props: {
          children: [
            { props: { class: "settings-tab-header-row", children: [{ type: "h2" }, "actions"] } },
            { props: { children: "settings.intro" } },
            undefined,
          ],
        },
      });
      dispose();
    });
    expect(STYLE).toMatch(/\.oq-shead-actions \{[^}]*flex-wrap: nowrap/u);
    expect(STYLE).toMatch(/\.oq-shead-actions > span \{[^}]*white-space: nowrap/u);
  } finally {
    vi.unstubAllGlobals();
  }
});
