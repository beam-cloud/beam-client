import beamClient from "../lib";
import { Sandbox, SandboxInstance } from "../lib";

const MiB = 1024 * 1024;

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

function patterned(size: number): Buffer {
  const buf = Buffer.alloc(size);
  for (let i = 0; i < size; i += 4099) buf[i] = (i / 4099) % 251;
  buf[size - 1] = 0x7f;
  return buf;
}

type Request = {
  method: string;
  path?: string;
  offset: number;
  length: number;
  bytes: number;
  timeout?: number;
};

/**
 * The file API of one sandbox, as the gateway serves it: ranged uploads and
 * downloads, stat, delete and `mv` through exec. `ignoreRanges` makes it
 * behave like a gateway from before ranges existed.
 */
function fakeSandbox(opts: { ignoreRanges?: boolean } = {}) {
  const files = new Map<string, Buffer>();
  const requests: Request[] = [];
  let inFlight = 0;
  let peakInFlight = 0;
  let failUploadAt: number | undefined;
  let afterStat: (() => void) | undefined;

  const handle = async (config: any): Promise<any> => {
    const url: string = config.url;
    if (url.endsWith("/files/upload")) {
      const path: string = config.data.containerPath;
      const offset = opts.ignoreRanges ? 0 : Number(config.data.offset ?? 0);
      const data = Buffer.from(config.data.data, "base64");
      requests.push({ method: "upload", path, offset, length: 0, bytes: data.length, timeout: config.timeout });
      if (offset === failUploadAt) return { ok: false, errorMsg: "disk full" };
      const before = offset === 0 ? Buffer.alloc(0) : files.get(path)!;
      const after = Buffer.alloc(Math.max(before.length, offset + data.length));
      before.copy(after);
      data.copy(after, offset);
      files.set(path, after);
      return { ok: true };
    }
    if (url.includes("/files/download/")) {
      const path = decodeURIComponent(url.split("/files/download/")[1]);
      const file = files.get(path);
      if (!file) return { ok: false, errorMsg: "no such file" };
      const offset = opts.ignoreRanges ? 0 : Number(config.params.offset);
      const length = opts.ignoreRanges ? file.length : Number(config.params.length);
      const data = file.subarray(offset, offset + length);
      requests.push({ method: "download", path, offset, length, bytes: data.length, timeout: config.timeout });
      return { ok: true, data: data.toString("base64") };
    }
    if (url.endsWith("/files/stat")) {
      const file = files.get(config.params.containerPath);
      if (!file) return { ok: false, errorMsg: "no such file" };
      const reply = { ok: true, fileInfo: { name: "f", size: String(file.length) } };
      afterStat?.();
      return reply;
    }
    if (url.endsWith("/exec")) {
      const [, from, to] = /^'mv' '--' '(.*)' '(.*)'$/.exec(config.data.command)!;
      files.set(to, files.get(from)!);
      files.delete(from);
      return { ok: true, pid: 7, done: true, exitCode: 0 };
    }
    if (config.method === "DELETE") {
      const path = decodeURIComponent(url.split("/files/")[1]);
      return { ok: files.delete(path) };
    }
    throw new Error(`unexpected request: ${config.method} ${url}`);
  };

  jest.spyOn(beamClient, "request").mockImplementation(async (config: any) => {
    inFlight++;
    peakInFlight = Math.max(peakInFlight, inFlight);
    // Hold every request for a tick so concurrent ones overlap.
    await new Promise((resolve) => setTimeout(resolve, 1));
    try {
      return { data: await handle(config) } as any;
    } finally {
      inFlight--;
    }
  });

  return {
    files,
    requests,
    peakInFlight: () => peakInFlight,
    failUploadAt: (offset: number) => (failUploadAt = offset),
    afterStat: (fn: () => void) => (afterStat = fn),
  };
}

describe("sandbox file transfers", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test("a file of up to 8 MiB is written with one request", async () => {
    const sandbox = fakeSandbox();
    const content = patterned(8 * MiB);

    await sandboxInstance().fs.writeBytes("/data/model.bin", content);

    expect(sandbox.requests).toEqual([
      { method: "upload", path: "/data/model.bin", offset: 0, length: 0, bytes: 8 * MiB, timeout: undefined },
    ]);
    expect(sandbox.files.get("/data/model.bin")!.equals(content)).toBe(true);
  });

  test("a large file is uploaded in ranges and moved into place when complete", async () => {
    const sandbox = fakeSandbox();
    const content = patterned(81 * MiB + 123);

    await sandboxInstance().fs.writeBytes("/data/model.bin", content);

    expect([...sandbox.files.keys()]).toEqual(["/data/model.bin"]);
    expect(sandbox.files.get("/data/model.bin")!.equals(content)).toBe(true);

    const uploads = sandbox.requests.filter((r) => r.method === "upload");
    expect(uploads).toHaveLength(11);
    expect(uploads.every((r) => r.bytes <= 8 * MiB)).toBe(true);
    // The range that creates the file goes first, alone.
    expect(uploads[0].offset).toBe(0);
    expect(uploads[0].path).toMatch(/^\/data\/model\.bin\.beam-upload-/);
    expect(sandbox.peakInFlight()).toBe(8);
  });

  test("ranges sent together are given longer than a single request", async () => {
    const sandbox = fakeSandbox();
    const content = patterned(20 * MiB);

    await sandboxInstance().fs.writeBytes("/data/model.bin", content);
    await sandboxInstance().fs.readBytes("/data/model.bin");

    const ranges = sandbox.requests.filter((r) => r.method === "upload" || r.offset > 0);
    expect(ranges).toHaveLength(3 + 6);
    expect(ranges.every((r) => r.timeout === 5 * 60 * 1000)).toBe(true);
  });

  test("a failed upload leaves the destination as it was", async () => {
    const sandbox = fakeSandbox();
    const previous = Buffer.from("previous contents");
    sandbox.files.set("/data/model.bin", previous);
    sandbox.failUploadAt(16 * MiB);

    await expect(
      sandboxInstance().fs.writeBytes("/data/model.bin", patterned(30 * MiB)),
    ).rejects.toThrow("disk full");

    expect([...sandbox.files.keys()]).toEqual(["/data/model.bin"]);
    expect(sandbox.files.get("/data/model.bin")).toBe(previous);
  });

  test("an upload is refused when the gateway does not write ranges", async () => {
    const sandbox = fakeSandbox({ ignoreRanges: true });
    const previous = Buffer.from("previous contents");
    sandbox.files.set("/data/model.bin", previous);

    await expect(
      sandboxInstance().fs.writeBytes("/data/model.bin", patterned(17 * MiB)),
    ).rejects.toThrow(`incomplete: ${MiB} of ${17 * MiB} bytes arrived`);

    expect([...sandbox.files.keys()]).toEqual(["/data/model.bin"]);
    expect(sandbox.files.get("/data/model.bin")).toBe(previous);
  });

  test("a small file is read with one request", async () => {
    const sandbox = fakeSandbox();
    sandbox.files.set("/data/notes.txt", Buffer.from("hello"));

    await expect(sandboxInstance().fs.readText("/data/notes.txt")).resolves.toBe("hello");

    expect(sandbox.requests).toHaveLength(1);
  });

  test("a large file is read in ranges the gateway can answer", async () => {
    const sandbox = fakeSandbox();
    const content = patterned(41 * MiB + 123);
    sandbox.files.set("/data/model.bin", content);

    const read = await sandboxInstance().fs.readBytes("/data/model.bin");

    expect(read.equals(content)).toBe(true);
    const downloads = sandbox.requests.filter((r) => r.method === "download");
    expect(downloads).toHaveLength(14);
    // The gateway's HTTP API cannot return a response that reaches 4 MiB.
    expect(downloads.every((r) => r.length < 4 * MiB)).toBe(true);
    expect(downloads[0].offset).toBe(0);
    expect(sandbox.peakInFlight()).toBe(8);
  });

  test("a file whose size is a whole number of ranges is read completely", async () => {
    const sandbox = fakeSandbox();
    const content = patterned(6 * MiB);
    sandbox.files.set("/data/model.bin", content);

    const read = await sandboxInstance().fs.readBytes("/data/model.bin");

    expect(read.equals(content)).toBe(true);
    expect(sandbox.requests.filter((r) => r.method === "download")).toHaveLength(2);
  });

  test("a file being appended to is read as it was when the download started", async () => {
    const sandbox = fakeSandbox();
    const content = patterned(5 * MiB);
    sandbox.files.set("/var/log/app.log", content);
    sandbox.afterStat(() =>
      sandbox.files.set("/var/log/app.log", Buffer.concat([content, Buffer.from("more")])),
    );

    const read = await sandboxInstance().fs.readBytes("/var/log/app.log");

    expect(read.equals(content)).toBe(true);
  });

  test("a file that shrinks during the download is reported, not returned short", async () => {
    const sandbox = fakeSandbox();
    sandbox.files.set("/data/model.bin", patterned(9 * MiB));
    sandbox.afterStat(() => sandbox.files.set("/data/model.bin", patterned(3 * MiB)));

    await expect(sandboxInstance().fs.readBytes("/data/model.bin")).rejects.toThrow(
      "/data/model.bin changed while it was being downloaded",
    );
  });

  test("a gateway that ignores the range still returns the whole file", async () => {
    const sandbox = fakeSandbox({ ignoreRanges: true });
    const content = patterned(3 * MiB + 17);
    sandbox.files.set("/data/model.bin", content);

    const read = await sandboxInstance().fs.readBytes("/data/model.bin");

    expect(read.equals(content)).toBe(true);
    expect(sandbox.requests).toHaveLength(1);
  });
});
