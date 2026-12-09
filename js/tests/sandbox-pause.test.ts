import beamClient from "../lib";
import {
  Sandbox,
  SandboxConnectionError,
  SandboxInstance,
  SandboxProcessError,
} from "../lib/resources/abstraction/sandbox";

function sandboxInstance(): SandboxInstance {
  return new SandboxInstance(
    {
      containerId: "sandbox-123",
      stubId: "stub-123",
      url: "",
      ok: true,
      errorMsg: "",
    },
    new Sandbox({ name: "test" }),
  );
}

describe("sandbox pause and resume", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test("pause saves the sandbox and returns its memory snapshot", async () => {
    const requestMock = jest.spyOn(beamClient, "request").mockResolvedValue({
      data: { ok: true, checkpointId: "checkpoint-1" },
    });

    await expect(sandboxInstance().pause()).resolves.toBe("checkpoint-1");

    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/api/v1/gateway/pods/sandbox-123/pause",
      data: {},
      timeout: 120000,
    });
  });

  test("pause reports why a sandbox was not paused", async () => {
    jest.spyOn(beamClient, "request").mockResolvedValue({
      data: { ok: false, errorMsg: "Sandbox is not running" },
    });

    const paused = sandboxInstance().pause();
    await expect(paused).rejects.toBeInstanceOf(SandboxProcessError);
    await expect(paused).rejects.toThrow("Sandbox is not running");
  });

  test("resume starts the sandbox under the ID it was paused with", async () => {
    const requestMock = jest.spyOn(beamClient, "request").mockResolvedValue({
      data: { ok: true },
    });
    const instance = sandboxInstance();

    await expect(instance.resume()).resolves.toBeUndefined();

    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/api/v1/gateway/pods/sandbox-123/resume",
      data: {},
      timeout: 120000,
    });
    expect(instance.sandboxId).toBe("sandbox-123");
  });

  test("resume reports why a sandbox was not resumed", async () => {
    jest.spyOn(beamClient, "request").mockResolvedValue({
      data: { ok: false, errorMsg: "sandbox is not paused" },
    });

    const resumed = sandboxInstance().resume();
    await expect(resumed).rejects.toBeInstanceOf(SandboxConnectionError);
    await expect(resumed).rejects.toThrow("sandbox is not paused");
  });

  test("status is the sandbox's own, not a process's", async () => {
    const requestMock = jest.spyOn(beamClient, "request").mockResolvedValue({
      data: { ok: true, status: "paused", exitCode: -1 },
    });

    await expect(sandboxInstance().status()).resolves.toBe("paused");

    expect(requestMock).toHaveBeenCalledWith({
      method: "GET",
      url: "/api/v1/gateway/pods/sandbox-123/status",
    });
  });

  test("status reports a sandbox the gateway cannot answer for", async () => {
    jest.spyOn(beamClient, "request").mockResolvedValue({
      data: { ok: false, errorMsg: "Failed to get sandbox status" },
    });

    await expect(sandboxInstance().status()).rejects.toBeInstanceOf(SandboxProcessError);
  });
});
