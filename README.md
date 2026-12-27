# Beam Client

This repository contains Beam client SDKs.

## Layout

- `python/` contains the existing Python package and CLI release inputs.
- `go/` contains the Go SDK module at `github.com/beam-cloud/beam-client/go`.
- `js/` contains the TypeScript/JavaScript SDK package `@beamcloud/beam-js`.

## Development

Run Go tests:

```bash
make test-go
```

Run live Go sandbox integration tests against the local beta9 gateway:

```bash
make test-go-integration
```

The integration target reads `~/.beta9/config.ini` by default and requires a
local gateway (`localhost`, `127.0.0.1`, or `0.0.0.0`, which the harness maps
to loopback). It will fail before
creating any sandbox if the resolved gateway is `gateway.beam.cloud` or staging.
Use `BEAM_TOKEN`, `BEAM_GATEWAY_HOST`, and `BEAM_GATEWAY_PORT` or the matching
`BETA9_*` variables to point at a specific local setup. For a local token that
is not the default context, run:

```bash
BEAM_TOKEN=... make test-go-integration
```

Run runtime-specific integration targets:

```bash
make test-go-integration-runc
make test-go-integration-gvisor
```

The runc target uses the scheduler default pool. The gVisor target defaults
`BEAM_TEST_POOL` to `gvisor`; set `BEAM_TEST_POOL=...` to override the pool name
used by sandbox creation.

Run the optional Docker sandbox smoke on the gVisor pool:

```bash
make test-go-integration-docker
```

Run Python tests:

```bash
cd python && poetry run pytest
```

Run JS tests:

```bash
make test-js
```

Build the JS package:

```bash
make build-js
```

Build the Python CLI wheel:

```bash
cd python && poetry build -f wheel
```

To publish either package, see [Releases](#releases).

### Environments

`beam` talks to production. The CLI also knows `staging` and `local` by name;
sign in to one and every command takes `--context <name>` from then on:

```bash
beam login                                  # production, saved as [default]
beam login --environment staging            # saved as [staging]
beam login --environment staging --name qa  # a second staging workspace
beam --context staging deploy app.py
beam mcp install --context staging          # agents talk to staging too
```

Credentials live in `~/.beam/config.ini`, one section per context with its
gateway, API, and sign-in URLs, so `beam login --name <existing>` renews a
context where it already points. `local` expects a gateway on `127.0.0.1:1993`
and the account API on `127.0.0.1:8008`; edit the `[local]` section for other
ports. `BEAM_TOKEN` (with `GATEWAY_HOST`, `API_HOST`, and `BEAM_AUTH_URL` for
another cluster) still overrides the default context in CI and containers.

## Go SDK

The Go module is `github.com/beam-cloud/beam-client/go`.

Install:

```bash
go get github.com/beam-cloud/beam-client/go@latest
```

Pin a release:

```bash
go get github.com/beam-cloud/beam-client/go@v0.1.0
```

Import:

```go
import beam "github.com/beam-cloud/beam-client/go"
```

### Configuration

For production, set `BEAM_TOKEN` and call `beam.NewClient(ctx)`. The SDK
defaults to Beam's production gateway at `gateway.beam.cloud:443`.

```bash
export BEAM_TOKEN=...
```

`beam.NewClient(ctx)` resolves configuration in this order:

1. Explicit options such as `beam.WithToken` and `beam.WithGateway`.
2. `BEAM_TOKEN`, `BEAM_GATEWAY_HOST`, `BEAM_GATEWAY_PORT`.
3. `BETA9_TOKEN`, `BETA9_GATEWAY_HOST`, `BETA9_GATEWAY_PORT`.
4. `~/.beam/config.ini` or `~/.beta9/config.ini`.
5. `gateway.beam.cloud:443`.

For development against a local beta9 gateway, override the gateway:

```bash
export BEAM_TOKEN=...
export BEAM_GATEWAY_HOST=127.0.0.1
export BEAM_GATEWAY_PORT=1993
```

### Sandboxes

Set `SandboxConfig.Name` to the app name that groups related sandboxes. Each
created sandbox still has a generated container ID, available from
`sandbox.SandboxID()`.

```go
ctx := context.Background()
client, err := beam.NewClient(ctx)
if err != nil {
    return err
}
defer client.Close()

sandbox, err := client.CreateSandbox(ctx, beam.SandboxConfig{
    Name:  "example",
    Image: beam.NewImage(beam.WithPythonVersion("python3.11")),
})
if err != nil {
    return err
}
defer sandbox.Terminate(context.Background())

result, err := sandbox.RunCode(ctx, "print('hello from Beam')", beam.ExecOptions{})
if err != nil {
    return err
}
fmt.Print(result.Stdout)
```

Use `sandbox.Status`, `sandbox.Poll`, and `sandbox.Wait` when you need to
observe sandbox lifecycle state. `CreateSandbox` waits for the sandbox to be
ready before returning.

### Processes And Logs

Use `Exec` for argv-safe command execution and `ExecShell` when you intentionally
want shell text sent as-is. Process stdout and stderr reads are consumptive
server deltas, so use `Process.Output` for a completed result or `Process.Stream`
for live logs.

```go
proc, err := sandbox.Exec(ctx, []string{"sh", "-lc", "echo out; echo err >&2"}, beam.ExecOptions{})
if err != nil {
    return err
}
exitCode, err := proc.Stream(ctx, func(entry beam.LogEntry) {
    fmt.Print(entry.Data)
})
```

### Files, Volumes, Docker, And Snapshots

Sandbox filesystem APIs are available through `sandbox.FS`. Beam volumes and
cloud buckets are configured with `beam.NewVolume` and `beam.NewCloudBucket`.
Secrets and GPUs are configured directly on `SandboxConfig`.

```go
sandbox, err := client.CreateSandbox(ctx, beam.SandboxConfig{
    Name:     "resources-example",
    Image:    beam.NewImage(beam.WithPythonVersion("python3.11")),
    GPU:      "T4",
    GPUCount: 1,
    Secrets:  []string{"MY_SECRET"},
    Volumes: []beam.VolumeMount{
        beam.NewVolume("cache", "/mnt/cache"),
        beam.NewCloudBucket("/mnt/bucket", beam.CloudBucketConfig{
            BucketName: "my-bucket",
            Region:     "us-east-1",
            ReadOnly:   true,
        }),
    },
})
```

Docker-in-Docker requires both `Image.WithDocker()` and
`SandboxConfig.DockerEnabled`. Docker helpers default inner containers and
Compose services to host networking/PID mode so they work under both runc and
gVisor sandbox runtimes.

```go
sandbox, err := client.CreateSandbox(ctx, beam.SandboxConfig{
    Name:          "docker-example",
    Image:         beam.NewImage(beam.WithPythonVersion("python3.11")).WithDocker(),
    DockerEnabled: true,
})
if err != nil {
    return err
}
proc, err := sandbox.Docker.Run(ctx, "busybox:1.36", beam.DockerRunOptions{
    Remove:  true,
    Command: []string{"sh", "-c", "echo hello"},
})
```

Use `SnapshotMemory` to checkpoint a sandbox and
`CreateSandboxFromMemorySnapshot` to restore it:

```go
checkpointID, err := sandbox.SnapshotMemory(ctx)
restored, err := client.CreateSandboxFromMemorySnapshot(ctx, checkpointID)
```

Runnable sandbox examples live in `go/examples`:

```bash
cd go
export BEAM_TOKEN=...
go run ./examples/basic
go run ./examples/filesystem
go run ./examples/http
go run ./examples/snapshot
go run ./examples/docker
go run ./examples/resources
```

## Releases

Python package and JavaScript SDK: run the **Release** workflow from `master`,
and pick the package and **pre-release** or **release**. It picks the next
version, tests it and builds it, then waits for a Beam maintainer to approve it
on their own machine, inside our network. That machine rebuilds the same commit,
checks that it matches, and publishes it. GitHub has no credentials for PyPI or
npm. Don't bump the versions in `pyproject.toml` or `package.json`.

`beam-client` requires the newest `beta9` on PyPI, or newer. So to move it to a
new `beta9`, release `beta9` first. To accept an older one, set
**beta9_version**.

Install a pre-release with `pip install --pre beam-client` or
`npm install @beamcloud/beam-js@rc`.

Python CLI: create a GitHub release named `cli-X.Y.Z`. `release-cli.yml` builds
the wheel from `python/` and embeds it in the platform CLI binaries with PyApp.

Go SDK: tag the `go/` submodule as `go/vX.Y.Z`:

```bash
git tag go/v0.1.0
git push origin go/v0.1.0
```

Go users request the module version without the subdirectory prefix:

```bash
go get github.com/beam-cloud/beam-client/go@v0.1.0
```

`release-go.yml` checks the tag shape, runs Go tests, and verifies that a fresh
module can fetch and import `github.com/beam-cloud/beam-client/go` from GitHub.
The Go SDK publishes through the Git tag; it has no binary artifact.

