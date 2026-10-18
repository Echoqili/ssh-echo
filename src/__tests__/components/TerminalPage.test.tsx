import { useEffect } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { TerminalPage } from "@/pages/TerminalPage";
import { useSessionStore, type Session } from "@/stores/sessionStore";

const mock = vi.hoisted(() => ({
  mounts: new Map<string, number>(), disposals: new Map<string, number>(),
  t: (key: string) => key,
}));
vi.mock("@/components/Terminal/Terminal", () => ({
  Terminal: ({ sessionId }: { sessionId: string }) => {
    useEffect(() => {
      mock.mounts.set(sessionId, (mock.mounts.get(sessionId) ?? 0) + 1);
      return () => { mock.disposals.set(sessionId, (mock.disposals.get(sessionId) ?? 0) + 1); };
    }, [sessionId]);
    return <textarea data-testid={`terminal-${sessionId}`} defaultValue={`initial-${sessionId}`} />;
  },
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: mock.t }) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
vi.mock("@/lib/tauri", () => ({ sshApi: {
  recordingIsActive: vi.fn().mockResolvedValue(false),
  disconnect: vi.fn().mockResolvedValue(undefined),
} }));
const session = (id: string): Session => ({
  id, name: id === "a" ? "Alice" : "Bob", host: "test-host", port: 22,
  username: "test", authMethod: "password", status: "connected", createdAt: 1,
});
beforeEach(() => {
  mock.mounts.clear(); mock.disposals.clear();
  useSessionStore.setState({ sessions: [session("a"), session("b")], activeSessionId: "a" });
});
async function mountBoth() {
  const router = createMemoryRouter([{ path: "/terminal/:sessionId", element: <TerminalPage /> }], { initialEntries: ["/terminal/a"] });
  const view = render(<RouterProvider router={router} />);
  await screen.findByTestId("terminal-a");
  await act(() => router.navigate("/terminal/b"));
  await act(() => router.navigate("/terminal/a"));
  return { router, ...view };
}
it("keeps terminal DOM and scrollback through horizontal, vertical and single layouts", async () => {
  await mountBoth();
  const originalA = screen.getByTestId("terminal-a");
  const originalB = screen.getByTestId("terminal-b");
  fireEvent.change(originalA, { target: { value: "retained scrollback" } });
  fireEvent.click(screen.getByTitle("terminal.splitHorizontal"));
  fireEvent.click(screen.getByRole("button", { name: /Bob test-host:22/ }));
  fireEvent.click(screen.getByTitle("terminal.splitVertical"));
  fireEvent.click(screen.getByTitle("terminal.splitVertical"));
  expect(screen.getByTestId("terminal-a")).toBe(originalA);
  expect(screen.getByTestId("terminal-b")).toBe(originalB);
  expect(originalA).toHaveValue("retained scrollback");
  expect([...mock.mounts.values()]).toEqual([1, 1]);
  expect(mock.disposals.size).toBe(0);
});
it("moves a secondary session into the primary pane without duplicating or restarting it", async () => {
  const { router } = await mountBoth();
  const originalB = screen.getByTestId("terminal-b");
  fireEvent.click(screen.getByTitle("terminal.splitHorizontal"));
  fireEvent.click(screen.getByRole("button", { name: /Bob test-host:22/ }));
  await act(() => router.navigate("/terminal/b"));
  fireEvent.click(screen.getByRole("button", { name: /Alice test-host:22/ }));
  expect(screen.getAllByTestId("terminal-b")).toEqual([originalB]);
  expect(screen.getByTestId("terminal-a")).toBeVisible();
  expect([...mock.mounts.values()]).toEqual([1, 1]);
  expect(mock.disposals.size).toBe(0);
});
it("resizes both panes without replacing terminal instances", async () => {
  const { container } = await mountBoth();
  const originalA = screen.getByTestId("terminal-a");
  fireEvent.click(screen.getByTitle("terminal.splitHorizontal"));
  fireEvent.click(screen.getByRole("button", { name: /Bob test-host:22/ }));
  const divider = container.querySelector('[class*="cursor-col-resize"]')!;
  vi.spyOn(divider.parentElement!, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 1000, height: 1000 } as DOMRect);
  fireEvent.mouseDown(divider);
  fireEvent.mouseMove(window, { clientX: 750 });
  fireEvent.mouseUp(window);
  await waitFor(() => expect(container.querySelector('[data-terminal-pane="a"]')).toHaveStyle({ width: "calc(75% - 2px)" }));
  expect(screen.getByTestId("terminal-a")).toBe(originalA);
  expect(mock.disposals.size).toBe(0);
});
it("disposes only the closed secondary session", async () => {
  await mountBoth();
  const originalA = screen.getByTestId("terminal-a");
  fireEvent.click(screen.getByTitle("terminal.splitHorizontal"));
  fireEvent.click(screen.getByRole("button", { name: /Bob test-host:22/ }));
  fireEvent.contextMenu(screen.getAllByText("Bob")[0]);
  fireEvent.click(screen.getByRole("button", { name: "terminal.tabMenuClose" }));
  fireEvent.click(screen.getByRole("button", { name: "terminal.confirm" }));
  await waitFor(() => expect(screen.queryByTestId("terminal-b")).toBeNull());
  expect(screen.getByTestId("terminal-a")).toBe(originalA);
  expect(mock.disposals.get("b")).toBe(1);
  expect(mock.disposals.has("a")).toBe(false);
});
it("restores document interaction when unmounted during a divider drag", async () => {
  const { container, unmount } = await mountBoth();
  document.body.style.cursor = "crosshair";
  document.body.style.userSelect = "text";
  try {
    fireEvent.click(screen.getByTitle("terminal.splitHorizontal"));
    fireEvent.mouseDown(container.querySelector('[class*="cursor-col-resize"]')!);
    expect(document.body.style.userSelect).toBe("none");
    unmount();
    expect(document.body.style.cursor).toBe("crosshair");
    expect(document.body.style.userSelect).toBe("text");
  } finally {
    fireEvent.mouseUp(window);
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
  }
});
