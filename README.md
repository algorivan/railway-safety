# RAILSAFE-EH — DAOP 2 Bandung Slope Telemetry Console

Single-page industrial microcontroller dashboard for monitoring railway slope inclination along **PT KAI Operational Region 2 (DAOP 2 Bandung)**.

## 1. Interface Architecture

- **Primary Monitoring Screen (`index.html`)**: Displays an interactive HTML5 canvas map of the DAOP 2 Bandung railway network alongside live telemetry readouts and the active sensor module register.
- **Expand/Collapse Navbar Drawers**: Secondary tools open inside a collapsible workspace drawer directly above the status bar without leaving the monitoring screen (`01 Channel Inspector`, `02 MCU Pipeline`, `03 Sensor Simulator`, `04 Event Log`, `05 Thresholds & Standards`). Press `Esc` or click the active navbar item again to collapse.
- **Persistent Safety Status Strip**: Shows corridor-level status (`NORMAL`, `CAUTION`, `ALARM`) using redundant text, shape, and color encoding (IEC 60073 / ISA-101 principles). Acknowledged alarms remain visibly active until readings fall below the prototype alarm limit (`5.00°`).

## 2. DAOP 2 Bandung Geospatial Data

- **Map Projection & Corridor Geometry**: Adapted from the [Railway Manager](https://github.com/algorivan/railway-manager) isometric canvas map (`src/sim/javaData.ts`, `src/game/isoProjection.ts`, `src/game/trackSpline.ts`, `src/game/worldTextures.ts`).
- **Network Coverage**: 38 stations and 37 route blocks (`petak rute`) spanning Cibungur (`KM 91+643`) – Purwakarta – Padalarang – Bandung – Cicalengka – Nagreg – Lebakjero – Leles – Cibatu – Cipeundeuy – Cirahayu – Tasikmalaya – Ciamis – Banjar – Langen (`KM 321+726`), plus the Cibatu – Garut branch.
- **Sensor Module Placements**: Eight prototype slope monitoring nodes (`SN-01` to `SN-03` on the northern Purwakarta – Padalarang mountain corridor; `CH-01` to `CH-05` on the eastern Cicalengka – Cirahayu mountain corridor). Placements and thresholds (`2.00°` caution, `5.00°` alarm) are for prototype evaluation and do not certify field installation.

## 3. Language & Formatting Standards

- **ISO/IEC Directives, Part 2**: Consistent English technical terminology, SI units (`V`, `mW`, `mA`, `km/h`, `m`), ISO 8601 timestamps (`YYYY-MM-DD HH:MM:SS UTC+07:00`), and unambiguous normative phrasing (`shall`, `should`, `may`).
- **ISO 24495 (Plain Language)**: Short, direct active-voice copy structured for rapid operator comprehension.

## 4. Running & Live Telemetry

Open `index.html` directly in any modern browser to run the built-in local ESP32 deadband simulation (zero build steps or external runtime dependencies).

When served from the same origin as the RAILSAFE backend, the dashboard automatically connects to:
- `GET /api/state` — Initial sensor states and event history
- `GET /api/stream` — Server-Sent Events (SSE) live telemetry stream
- `POST /api/telemetry` — Simulator packet injection
- `POST /api/logs/clear` — Event log reset
