# Open-Scope Waveform Format (`.oswf`) Specification — Version 1.2

**Status:** Published (`schemaVersion: "1.0.0"` base / `"1.1.0"` with `annotations` / `"1.2.0"` with `workspace` or `reference`)  
**Format Identifier:** `oswf`  
**Recommended Extension:** `.oswf` (signature-detected as ZIP; extension is advisory only)  
**Processing Model:** 100% client-side / local (never requires server upload)

---

## 1. Purpose and Design Goals

The **Open-Scope Waveform Format (`.oswf`)** is an open, vendor-neutral interchange container for digitized oscilloscope and test-instrument waveforms. It is designed to:

1. **Decouple tools from proprietary scope formats** while preserving raw instrument fidelity without rounding, baking display gains, or losing provenance.
2. **Stay trivial to inspect and generate** in any language with standard libraries (`zipfile` + `json` + `struct`/`numpy` in Python, `zip`/`unzip` in shell, Web APIs in browsers, MATLAB).
3. **Separate raw physical measurements from reversible user edits** (custom channel names, polarity `Invert ±`) so downstream analysis always accesses unmodified physical quantities.
4. **Extend forward-compatibly within `1.x.y`** via optional manifest sections (`workspace`, `reference`, `annotations`, `math`) without breaking existing v1 readers.

---

## 2. Container Layout

An `.oswf` file is a **standard PKZIP (ZIP32) archive** using compression method `0` (`STORE`) or `8` (`DEFLATE`, RFC 1951 raw deflate stream).

### 2.1 Container Constraints

- **ZIP32 only:** ZIP64 extensions, ZIP encryption, spanning/multi-disk archives, and POSIX symlinks (`S_IFLNK`) MUST be rejected.
- **Entry paths:** Relative POSIX UTF-8 paths (`/` separator, no leading `/`, no `\`, no empty segments, no `.` or `..` segments, no duplicate normalized names, no NUL/control bytes).
- **CRC-32 verification:** Writers MUST compute standard IEEE CRC-32; readers MUST verify CRC-32 and exact uncompressed byte lengths.
- **Format detection:** Readers detect `.oswf` by ZIP local-file or empty-archive magic signature (`PK\x03\x04` = `0x50 0x4B 0x03 0x04` or `PK\x05\x06` = `0x50 0x4B 0x05 0x06`), regardless of filename extension.

### 2.2 Canonical Directory Structure

```text
capture.oswf (ZIP32)
├── manifest.json                 # Required UTF-8 JSON metadata & stream index
└── data/
    ├── ch-0.f32                  # IEEE-754 binary32 LE physical sample stream
    ├── ch-0.overload.u8          # Optional uint8 overload polarity stream
    ├── ch-1.f32
    ├── time.f64                  # Optional IEEE-754 binary64 LE explicit time axis
    ├── derived-0.f32             # Optional embedded derived-channel stream
    └── ref/                      # Optional bundled File 2 Reference Capture streams (1.2.0)
        ├── ch-0.f32
        ├── ch-0.overload.u8
        └── time.f64
```

Stream filenames referenced from `manifest.json` MUST live inside the archive under valid relative paths (conventionally `data/...`). Empty directories are optional and ignored by readers unless colliding with file paths.

---

## 3. Binary Stream Encodings

All multi-byte numeric binary streams use **little-endian byte order**.

| Stream Kind                | Manifest `encoding` | Element Size                 | Layout & Semantics                                                                                                                                                                                                                                                                       |
| -------------------------- | ------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Physical / Derived samples | `"f32le"`           | 4 bytes (`IEEE-754 float32`) | Canonical base-SI Physical Values (`V`, `A`, `Hz`, `s`, `°`, `%`, `W`, etc.). Length MUST equal `sampleCount * 4` bytes. Overloaded/missing samples carry IEEE-754 `NaN`.                                                                                                                |
| Explicit time axis         | `"f64le"`           | 8 bytes (`IEEE-754 float64`) | Monotonically non-decreasing trigger-relative seconds (`0.0` at trigger). Length MUST equal `sampleCount * 8` bytes. All values MUST be finite.                                                                                                                                          |
| Overload polarity flags    | `"u8"`              | 1 byte (`uint8`)             | Index-aligned with sample stream; length MUST equal `sampleCount` bytes. Values: `0` = normal finite sample, `1` = positive overload rail (`+full scale`), `2` = negative overload rail (`-full scale`). Values `> 2` are invalid. Omit stream when a channel has zero overload samples. |

### 3.1 Overload Sample Preservation Rule

- Physical values at overloaded sample indices remain IEEE-754 `NaN` in `*.f32` so CSV exports omit numeric samples and cursor/summary readouts render `—` rather than fabricated voltages or currents.
- When `*.overload.u8` marks index `i` as `1` (`high`) or `2` (`low`) **and** `verticalWindow` (`windowMax` / `windowMin`) is present, renderers clip display samples at `windowMax` (`high`) or `windowMin` (`low`) before applying display scaling/offset/inversion, faithfully reproducing oscilloscope edge rail-clipping without corrupting physical values.

---

## 4. `manifest.json` v1 Schema

`manifest.json` MUST be valid UTF-8 JSON whose root value is a JSON object.

```json
{
  "format": "oswf",
  "schemaVersion": "1.0.0",
  "createdAt": "2026-12-04T09:00:00.000Z",
  "generator": {
    "name": "fvf-viewer",
    "version": "0.15.0"
  },
  "capture": {
    "capturedAt": "2026-09-12T12:30:00",
    "title": "4ch Bench Capture",
    "timeAxis": {
      "kind": "uniform",
      "t0": -0.05,
      "dt": 0.00001,
      "sampleCount": 10000,
      "unit": "s"
    },
    "scope": {
      "timebaseRaw": "10 ms/Div",
      "secondsPerDiv": 0.01
    }
  },
  "channels": [
    {
      "id": "A",
      "name": "A",
      "label": "Input A",
      "kind": "analog",
      "unit": "V",
      "sampleCount": 10000,
      "deltaT": 0.00001,
      "perDivisionValue": 1000,
      "verticalWindow": {
        "min": -2150.4,
        "max": 2150.4
      },
      "dataStream": "data/ch-0.f32",
      "encoding": "f32le",
      "overloadStream": "data/ch-0.overload.u8",
      "overloadCount": 12
    }
  ],
  "derivedChannels": [
    {
      "id": "derived-0",
      "label": "Mathematik A",
      "recordLabel": "Mathematik A-B",
      "sourceChannels": ["A", "B"],
      "sampleCount": 10000,
      "deltaT": 0.00001,
      "dataStream": "data/derived-0.f32",
      "encoding": "f32le"
    }
  ],
  "provenance": {
    "sourceFormat": "fluke-fvf",
    "vendor": "Fluke",
    "instrument": "ScopeMeter",
    "flavor": "empirical",
    "version": 1,
    "originalFileName": "capture.fvf",
    "warnings": []
  },
  "userEdits": {
    "channelNames": {
      "A": "Mains L1"
    },
    "channelInvert": {
      "B": true
    }
  }
}
```

### 4.1 Top-Level Fields

| Field             | Required            | Type                                 | Description                                                                                                 |
| ----------------- | ------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `format`          | Yes                 | `"oswf"`                             | Constant magic identifier.                                                                                  |
| `schemaVersion`   | Yes                 | SemVer `MAJOR.MINOR.PATCH`           | `"1.0.0"` core, `"1.1.0"` with `annotations`, `"1.2.0"` with `workspace` or `reference`. See Section 5.     |
| `createdAt`       | No                  | ISO-8601 string                      | Archive creation timestamp.                                                                                 |
| `generator`       | No                  | `{ name: string, version?: string }` | Tool that wrote the archive.                                                                                |
| `capture`         | Yes                 | Object                               | Capture-wide timing and optional oscilloscope hints.                                                        |
| `channels`        | Yes                 | Array (1..64)                        | Ordered list of waveform channels.                                                                          |
| `derivedChannels` | No                  | Array                                | Embedded math/derived channels carried from source formats (e.g., `.fvf`).                                  |
| `provenance`      | No                  | Object                               | Source format, vendor/instrument identity, flavor, original filename, and import warnings.                  |
| `userEdits`       | No                  | Object                               | Reversible display annotations/corrections (`channelNames`, `channelInvert`) that MUST NOT mutate `*.f32`.  |
| `annotations`     | No                  | Array (0..100)                       | Sample-pinned user bookmarks and free-text annotations (#289, added in `1.1.0`).                            |
| `workspace`       | No                  | Object                               | Portable per-capture viewport, Stack/Overlay, cursor, and display-transform state (#290, added in `1.2.0`). |
| `reference`       | No                  | Object                               | Bundled File 2 comparison capture and aligned Time Slip `Δt` (#290, added in `1.2.0`).                      |
| `math`            | Reserved (optional) | Array/Object                         | Reserved in v1 for non-destructive math channel expressions (#284, #285).                                   |

### 4.2 `capture.timeAxis` Variants

1. **Uniform time axis (`kind: "uniform"`)**:
   - `t0`: finite `number` (trigger-relative start time in seconds of sample `0`).
   - `dt`: finite `number > 0` (sampling interval in seconds).
   - `sampleCount`: non-negative integer `<= 10_000_000`.
   - `unit`: `"s"` (optional if omitted, defaults to `"s"`).
   - Sample `i` timestamp is `t0 + i * dt`. Readers use `Float32Array` when both `|t0|` and `sampleCount * dt` represent sample steps without `f32` precision loss, or `Float64Array` otherwise.
2. **Explicit time axis (`kind: "explicit"`)**:
   - `sampleCount`: non-negative integer `<= 10_000_000`.
   - `stream`: relative path to `f64le` binary stream (e.g. `"data/time.f64"`).
   - `encoding`: `"f64le"`.
   - `unit`: `"s"`.
   - Decoded directly into `Float64Array` with monotonicity and finiteness validation.

### 4.3 `channels[]` Descriptor Fields

- `id` _(required, non-empty string, unique within `channels`)_: Channel identifier (e.g. `"A"`, `"CH1"`, `"V_BUS"`).
- `name` _(optional string, defaults to `id`)_: Short display token.
- `label` _(optional string, defaults to `name`)_: Human-readable descriptor label.
- `kind` _(required)_: `"analog" | "digital" | "derived"`.
- `unit` _(optional string)_: Base-SI physical unit (`"V"`, `"A"`, `"Hz"`, `"s"`, `"°"`, `"%"`, `"W"`, or custom).
- `sampleCount` _(required non-negative integer)_: Sample count of this channel. When using a shared explicit/uniform time axis, MUST match `capture.timeAxis.sampleCount` or `<=` bounds if zero-length; in v1 viewer playback, all primary channels share `capture.timeAxis.sampleCount`.
- `deltaT` _(optional positive finite number)_: Per-channel sampling interval override in seconds.
- `perDivisionValue` _(optional finite `> 0` number)_: Vertical division scale hint in base-SI `unit`.
- `verticalWindow` _(optional `{ min: number, max: number }` with `min < max`)_: Stored vertical full-scale rail limits for overload clipping and initial fit. If omitted, readers compute bounds automatically from finite sample extrema with 5% padding.
- `dataStream` _(required string)_: Relative archive path to sample stream.
- `encoding` _(required)_: `"f32le"`.
- `overloadStream` _(optional string)_: Relative path to `u8` overload polarity stream.
- `overloadCount` _(optional non-negative integer)_: Count of non-zero overload entries.

### 4.4 `userEdits` Reversible Metadata

- `channelNames`: `Record<string, string>` keyed by channel ID (`"A"`, `"CH1"`, ...). Trimmed display overrides stored non-destructively outside sample bytes.
- `channelInvert`: `Record<string, boolean>` keyed by channel ID (`true` enables reversible `Invert ±` polarity correction on reload without altering `*.f32`).

### 4.5 `annotations[]` Sample-Pinned Bookmarks (`schemaVersion: "1.1.0"`)

Optional array of at most **100** sample-pinned bookmarks attached to the Primary Capture time axis. Writers emit `schemaVersion: "1.1.0"` when `annotations` is written, and `"1.0.0"` when omitted.

Each entry in `annotations[]` is a JSON object with:

- `id` _(required, non-empty string, unique within `annotations`)_: Stable bookmark identifier.
- `sampleIndex` _(required integer in `[0, capture.timeAxis.sampleCount - 1]`)_: Primary Capture sample index anchor.
- `time` _(optional finite number on third-party input; always emitted by writers)_: Derived trigger-relative timestamp in seconds for third-party tool readability. When omitted, decoders derive it from `sampleIndex`.
- `label` _(optional string, max 64 chars)_: Short canvas-flag title (blank/omitted renders as `#1`, `#2`, ...).
- `note` _(optional string, max 2,000 chars)_: Free-text multi-line annotation.
- `channelId` _(optional string)_: Primary channel ID (`"A"`, `"CH1"`, ...). Omitted means `All` (whole-capture event). If an imported `channelId` does not match any channel in `manifest.channels`, readers MUST fall back gracefully to `All` (omitted `channelId`) instead of rejecting the archive.
- `createdAt` / `updatedAt` _(optional ISO-8601 strings)_: Creation and modification timestamps.

### 4.6 `workspace` Portable View & Cursor State (`schemaVersion: "1.2.0"`)

Optional per-capture view and analysis configuration restored atomically on reopen (#290). Readers MUST NEVER overwrite device-local user preferences (viewport theme, global channel/cursor palette, floating readout card position/collapsed state, zoom history stack, or CSV/PNG export options) from `workspace`. Unknown properties inside `workspace` MUST be ignored for `1.x` forward compatibility.

- `viewport` _(optional object)_: `{ x?: { min, max }, y?: Record<string, { min, max }> }` with finite bounds `min < max`; `y` holds unstacked display bounds keyed by channel ID (`"A"`, `"Ref-A"`, ...).
- `activeChannels` _(optional string array)_: Visible primary channel IDs.
- `refActiveChannels` _(optional string array)_: Visible reference channel IDs (`"Ref-A"`, ...).
- `selectedChannel` _(optional `string | null`)_: Selected primary channel ID.
- `solo` _(optional `{ key: string; savedActive: string[] } | null`)_: Active Solo isolation state.
- `stackMode` _(optional boolean)_: `true` for Stack mode, `false` for Overlay mode.
- `laneWeights` _(optional `Record<string, number>`)_: Positive finite relative Stack lane weights keyed by channel ID.
- `channelTransforms` _(optional `Record<string, { yScalePercent?: number; offset?: number }>`)_: Reversible display-only gain (`10..500`) and vertical offset (`channelInvert` remains in `userEdits`).
- `cursors` _(optional object)_: `C1`/`C2` sample indices and active/selected flags, `Y1`/`Y2` horizontal values, bound channel, `deltaLocked`, per-cursor channel `bindings`, display units (`timeUnit`, `frequencyUnit`, `voltageUnit`), `lineStyles`, and `findFeatures`.
- `measurements` _(optional object)_: `{ open: boolean, gatingMode: "visible" | "full", showStats: boolean }` (statistics recompute deterministically from raw physical samples on load).

### 4.7 `reference` Bundled Comparison Capture (`schemaVersion: "1.2.0"`)

Optional self-contained File 2 Reference Capture bundled alongside the Primary Capture (#290):

- `fileName` _(optional string)_: Reference capture filename.
- `timeSlipSamples` _(finite number, defaults to `0`)_: Aligned Time Slip offset (`Δt`) in Primary Capture grid samples.
- `capture`, `channels[]`, `derivedChannels[]`, `provenance`, `userEdits`: Validated identically to the Primary Capture, conventionally storing binary streams under `data/ref/...`.
- **Stream isolation & combined channel cap**: Reference stream paths MUST NOT collide with Primary Capture stream paths, and `primaryChannels + primaryDerived + refChannels + refDerived <= 64` (`oswf_security_violation` on overflow).
- **No nesting**: `manifest.reference` MUST NOT contain nested `workspace` or `reference` sections. When a comparison-bundled `.oswf` is dropped into the Reference Capture slot directly, viewers ingest only its Primary Capture without applying nested `workspace` or `reference`.

---

## 5. Versioning and Compatibility Rules

`schemaVersion` MUST match strict `MAJOR.MINOR.PATCH` SemVer syntax (`^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$`).

- **Unsupported major versions (`MAJOR !== 1`)**: Readers MUST fail cleanly with a typed `oswf_unsupported_version` error.
- **Minor & patch bumps within v1 (`1.x.y`)**:
  - Writers emit `"1.0.0"` for core Data-only captures without annotations, `"1.1.0"` when `annotations` is written without `workspace`/`reference`, and `"1.2.0"` when `workspace` or `reference` is written (100% forward-compatible with `1.0.0`/`1.1.0` readers).
  - Readers supporting `1.x` MUST accept any `1.x.y` archive and **ignore unknown optional object properties** on `manifest`, `capture`, `channels[]`, `provenance`, `userEdits`, `annotations[]`, `workspace`, `reference`, and reserved section (`math`).
  - Required v1 fields (`format`, `schemaVersion`, `capture.timeAxis`, `channels[]` with valid streams) MUST still be present and valid.

---

## 6. Security & Resource Caps (Untrusted Archives)

Readers MUST treat all input `.oswf` bytes as untrusted:

| Limit                                                                                                   | Default Cap                                                                                                                                                                                 | Error Code on Violation   |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| Max input `.oswf` archive size                                                                          | `128 MiB` (`134,217,728` B)                                                                                                                                                                 | `oswf_security_violation` |
| Max entry count in ZIP central directory                                                                | `256` entries                                                                                                                                                                               | `oswf_security_violation` |
| Max single decompressed entry size                                                                      | `128 MiB` (`134,217,728` B)                                                                                                                                                                 | `oswf_security_violation` |
| Max total decompressed payload size across all entries                                                  | `256 MiB` (`268,435,456` B)                                                                                                                                                                 | `oswf_security_violation` |
| Max `manifest.json` uncompressed size                                                                   | `2 MiB` (`2,097,152` B)                                                                                                                                                                     | `oswf_security_violation` |
| Max channels (`primary + reference channels + derivedChannels`)                                         | `64`                                                                                                                                                                                        | `oswf_security_violation` |
| Max samples per channel / time axis                                                                     | `10,000,000`                                                                                                                                                                                | `oswf_security_violation` |
| Max annotations per capture (`annotations.length`)                                                      | `100` (`label <= 64` chars, `note <= 2,000` chars, integer `sampleIndex` in `[0, sampleCount - 1]`, unique `id`)                                                                            | `oswf_invalid_manifest`   |
| Path traversal / absolute path / backslash / duplicate / symlink / ZIP64 / encrypted entry              | Forbidden                                                                                                                                                                                   | `oswf_security_violation` |
| Streaming inflate overrun                                                                               | Abort immediately when uncompressed output exceeds declared/capped size (without using a naive compression-ratio threshold, since valid flatline/DC signals legitimately compress > 1000:1) | `oswf_security_violation` |
| Truncated / corrupt ZIP / CRC-32 mismatch / bad central directory                                       | Rejected                                                                                                                                                                                    | `oswf_invalid_archive`    |
| Malformed JSON / wrong stream byte length / non-monotonic explicit time / invalid overload code (`> 2`) | Rejected                                                                                                                                                                                    | `oswf_invalid_manifest`   |

---

## 7. Example Third-Party Writer (Python)

```python
import json, struct, zipfile

samples = [0.0, 1.5, 3.0, 1.5, 0.0, -1.5]
manifest = {
    "format": "oswf",
    "schemaVersion": "1.0.0",
    "capture": {
        "capturedAt": "2026-12-04T12:00:00Z",
        "timeAxis": {
            "kind": "uniform",
            "t0": 0.0,
            "dt": 1e-4,
            "sampleCount": len(samples),
            "unit": "s",
        },
    },
    "channels": [
        {
            "id": "CH1",
            "name": "CH1",
            "label": "Drain Voltage",
            "kind": "analog",
            "unit": "V",
            "sampleCount": len(samples),
            "dataStream": "data/ch-0.f32",
            "encoding": "f32le",
        }
    ],
    "provenance": {"sourceFormat": "python-script"},
}

with zipfile.ZipFile("example.oswf", "w", compression=zipfile.ZIP_DEFLATED) as zf:
    zf.writestr("manifest.json", json.dumps(manifest, indent=2).encode("utf-8"))
    zf.writestr("data/ch-0.f32", struct.pack(f"<{len(samples)}f", *samples))
```
