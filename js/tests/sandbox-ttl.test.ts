import beamClient from "../lib";
import {
  Sandbox,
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

describe("sandbox updateTtl", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  // The gateway serves this route as POST only and answers any other method
  // with 501, so the method is part of the contract.
  test("posts the new keep-warm to the sandbox's ttl route", async () => {
    const requestMock = jest.spyOn(beamClient, "request").mockResolvedValue({
      data: { ok: true },
    });

    await expect(sandboxInstance().updateTtl(300)).resolves.toBeUndefined();

    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock).toHaveBeenCalledWith({
      method: "POST",
      url: "/api/v1/gateway/pods/sandbox-123/ttl",
      data: { ttl: 300 },
    });
  });

  test("reports why the keep-warm was not updated", async () => {
    jest.spyOn(beamClient, "request").mockResolvedValue({
      data: { ok: false, errorMsg: "Failed to connect to sandbox" },
    });

    const updated = sandboxInstance().updateTtl(300);
    await expect(updated).rejects.toBeInstanceOf(SandboxProcessError);
    await expect(updated).rejects.toThrow("Failed to connect to sandbox");
  });
});
