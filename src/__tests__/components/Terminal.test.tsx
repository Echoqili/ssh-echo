import { act, render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Terminal } from "@/components/Terminal/Terminal";

const mock = vi.hoisted(() => ({
  terms: [] as Array<{
    write: ReturnType<typeof vi.fn>;
    writeln: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
  }>,
  invoke: vi.fn(),
  listen: vi.fn(),
  dimensions: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mock.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: mock.listen }));
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    options = {};
    write = vi.fn();
    writeln = vi.fn();
    dispose = vi.fn();
    constructor() {
      mock.terms.push(this);
    }
    loadAddon() {}
    open() {}
    onData() {
      return { dispose: vi.fn() };
    }
  },
}));
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    fit() {}
    proposeDimensions() {
      return mock.dimensions();
    }
  },
}));
vi.mock("@xterm/addon-webgl", () => ({ WebglAddon: class {} }));
vi.mock("@xterm/addon-web-links", () => ({ WebLinksAddon: class {} }));
vi.mock("@xterm/addon-search", () => ({ SearchAddon: class {} }));
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}
beforeEach(() => {
  mock.terms.length = 0;
  mock.invoke.mockReset().mockResolvedValue(undefined);
  mock.listen.mockReset();
  mock.dimensions.mockReset().mockReturnValue({ cols: 80, rows: 24 });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  window.matchMedia = vi.fn().mockReturnValue({ matches: false });
});
describe("Terminal instance lifecycle", () => {
  it("starts hidden terminals with usable fallback dimensions", async () => {
    mock.dimensions.mockReturnValue(undefined);
    mock.listen.mockResolvedValue(vi.fn());
    render(<Terminal sessionId="hidden" />);
    await waitFor(() => expect(mock.invoke).toHaveBeenCalledWith("ssh_start_shell", {
      sessionId: "hidden", cols: 80, rows: 24,
    }));
  });
  it("registers output before starting PTY and captures synchronous startup output", async () => {
    const registration = deferred<() => void>();
    let output!: (event: {
      payload: { sessionId: string; data: string };
    }) => void;
    mock.listen.mockImplementation((_name, callback) => {
      output = callback;
      return registration.promise;
    });
    mock.invoke.mockImplementation(async () => {
      output({ payload: { sessionId: "a", data: "startup prompt" } });
    });
    render(<Terminal sessionId="a" />);
    await act(async () => {});
    expect(mock.listen).toHaveBeenCalledOnce();
    expect(mock.invoke).not.toHaveBeenCalled();
    await act(async () => registration.resolve(vi.fn()));
    expect(mock.invoke).toHaveBeenCalledWith("ssh_start_shell", {
      sessionId: "a",
      cols: 80,
      rows: 24,
    });
    expect(mock.terms[0].write).toHaveBeenCalledWith("startup prompt");
  });
  it("unregisters late listeners without starting a disposed terminal", async () => {
    const registration = deferred<() => void>();
    const unlisten = vi.fn();
    mock.listen.mockReturnValue(registration.promise);
    const view = render(<Terminal sessionId="a" />);
    view.unmount();
    await act(async () => registration.resolve(unlisten));
    expect(unlisten).toHaveBeenCalledOnce();
    expect(mock.invoke).not.toHaveBeenCalled();
  });
  it("ignores stale completion and output after switching sessions", async () => {
    const startup = deferred<void>();
    const callbacks: Array<(event: unknown) => void> = [];
    const cleanup = vi.fn();
    mock.listen.mockImplementation((_name, callback) => {
      callbacks.push(callback);
      return Promise.resolve(cleanup);
    });
    mock.invoke.mockImplementation((command, args) =>
      command === "ssh_start_shell" && args.sessionId === "a"
        ? startup.promise
        : Promise.resolve(),
    );
    const view = render(<Terminal sessionId="a" />);
    await waitFor(() => expect(mock.invoke).toHaveBeenCalled());
    view.rerender(<Terminal sessionId="b" />);
    await act(async () => startup.reject(new Error("late failure")));
    callbacks[0]({ payload: { sessionId: "a", data: "stale" } });
    expect(mock.terms[0].write).not.toHaveBeenCalled();
    expect(mock.terms[0].writeln.mock.calls.flat().join("")).not.toContain(
      "late failure",
    );
    expect(cleanup).toHaveBeenCalledOnce();
  });
  it("preserves its terminal when parent callback identities change", async () => {
    mock.listen.mockResolvedValue(vi.fn());
    const view = render(<Terminal sessionId="a" onCommand={() => {}} />);
    await act(async () => {});
    view.rerender(<Terminal sessionId="a" onCommand={() => {}} />);
    expect(mock.terms).toHaveLength(1);
  });
  it("moves the input subscription to a new parent callback without recreating the PTY", async () => {
    mock.listen.mockResolvedValue(vi.fn());
    const first = vi.fn();
    const second = vi.fn();
    const view = render(<Terminal sessionId="a" onInputWriterChange={first} />);
    await act(async () => {});
    const writer = first.mock.calls[0][1];
    view.rerender(<Terminal sessionId="a" onInputWriterChange={second} />);
    expect(first).toHaveBeenLastCalledWith("a", null);
    expect(second).toHaveBeenLastCalledWith("a", writer);
    expect(mock.terms).toHaveLength(1);
  });
});
