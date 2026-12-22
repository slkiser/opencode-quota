/** Widths inside the window. The host gutters, window border, padding and scrollbar reserve ten cells. */
export function studioColumns(width: number, content: number) {
  const split = width >= 92 - 10;
  const gap = width < 96 ? 1 : 2;
  const desired = Math.max(46, content + 8);
  const left = Math.min(desired, split ? width - 36 - gap * 2 : width);
  return {
    split,
    gap,
    left,
    right: split ? width - left - 1 - gap * 2 : width,
    canvas: Math.max(1, Math.min(content, left - 6)),
  };
}

export const FIELD_NAMES: Record<string, string> = {
  theme: "OpenCode theme",
  "statusLine.detail": "Detail",
  "statusLine.withSidebar": "Next to sidebar",
  "statusLine.home": "On Home screen",
  "statusLine.autoScrollSeconds": "Auto-scroll",
  "statusLine.showPlan": "Show plan",
  "sidebar.showPlan": "Show plan",
  "toast.seconds": "Duration",
  "toast.sessionTokens": "Session tokens",
  "layout.providerGap": "Gap between providers",
  "layout.evenUse": "Even-use mark (┃)",
  "colors.statusName": "Status names",
  "colors.account": "Account badges",
  "colors.value": "Balances",
  "colors.percent": "Percent",
  "colors.good": "Healthy bar",
  "colors.warning": "Warning",
  "colors.low": "Low",
  "colors.empty": "Empty bar",
  "colors.arrows": "Scroll arrows",
  "words.percent": "Percent wording",
  "words.reset": "Reset format",
};

export const GUIDES = {
  sidebar: [
    "Click any bar, %, reset time, or label to style it",
    "Drag providers, rows, or + Divider to reorder",
  ],
  collapsed: [
    "Click a provider to pick its window and row order",
    "Drag providers to reorder or drop them in Hidden",
  ],
  statusLine: [
    "Select a provider to choose its window",
    "Drag left or right to reorder providers",
    "Click a separator or arrow to style it",
  ],
  toast: [
    "Click a label, bar, or reset time to style it",
    "Drag providers and rows to reorder",
    "Test the toast to see it in OpenCode",
  ],
};
