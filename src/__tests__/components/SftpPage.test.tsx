import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { SftpPage } from "@/pages/SftpPage";

const mock = vi.hoisted(() => ({ stat: vi.fn(), writeRange: vi.fn(), save: vi.fn(), exists: vi.fn(), t: (key: string) => key }));
vi.mock("@/lib/tauri", () => ({ sftpApi: {
  listDir: vi.fn().mockResolvedValue([{ name: "file.bin", path: "/file.bin", size: 3, isDir: false, modified: 1, permissions: "600" }]),
  stat: mock.stat, writeRange: mock.writeRange,
} }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: mock.save }));
vi.mock("@tauri-apps/plugin-fs", () => ({ exists: mock.exists, open: vi.fn(), writeFile: vi.fn(), stat: vi.fn(), SeekMode: { Start: 0 } }));
vi.mock("@monaco-editor/react", () => ({ default: () => null }));
vi.mock("@/components/Sftp/DirTree", () => ({ DirTree: () => null }));
vi.mock("@/stores/sessionStore", () => ({ useSessionStore: () => ({ sessions: [] }) }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: mock.t }) }));
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
function mount() {
  const router = createMemoryRouter([{ path: "/sftp/:sessionId", element: <SftpPage /> }], { initialEntries: ["/sftp/first"] });
  return { router, ...render(<RouterProvider router={router} />) };
}
beforeEach(() => {
  mock.stat.mockReset();
  mock.writeRange.mockReset();
  mock.save.mockReset();
  mock.exists.mockReset();
});
it("does not start an old upload after switching sessions during destination preflight", async () => {
  const pending = deferred<null>();
  mock.stat.mockReturnValue(pending.promise);
  const { router, container } = mount();
  fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [new File(["abc"], "file.bin")] } });
  await waitFor(() => expect(mock.stat).toHaveBeenCalledWith("first", "/file.bin"));
  await act(() => router.navigate("/sftp/second"));
  await act(async () => pending.resolve(null));
  expect(mock.writeRange).not.toHaveBeenCalled();
  expect(container.querySelector("ul.divide-y")).toBeNull();
});
it("does not inspect or download an old source after a late Save dialog result", async () => {
  const pending = deferred<string>();
  mock.save.mockReturnValue(pending.promise);
  const { router, container } = mount();
  await waitFor(() => expect(container.querySelector("tbody tr")).not.toBeNull());
  fireEvent.click(container.querySelector("tbody tr")!);
  fireEvent.click(container.querySelector('button[title="sftp.downloadSelected"]')!);
  expect(mock.save).toHaveBeenCalledOnce();
  await act(() => router.navigate("/sftp/second"));
  await act(async () => pending.resolve("C:/test/download.bin"));
  expect(mock.stat).not.toHaveBeenCalled();
  expect(mock.exists).not.toHaveBeenCalled();
});
