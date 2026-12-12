# RAILSAFE-EH — DAOP 2 Bandung Slope & GAPEKA Monitoring Console

Single-page monitoring console for railway slope inclination and live train movements across **PT KAI Operational Region 2 (DAOP 2 Bandung)**.

## 1. UI/UX & Visual System

- **Railway Manager (`design.md`) Visual Language**: KAI Ocean Blue (`#005A9C`), Boarding-Pass Orange (`#EC7D00`), Warm Sand (`#F7F4EE`), crisp elevated white cards, `Plus Jakarta Sans` + `JetBrains Mono`, rounded-square position badges (without slash `/` separators), strict non-wordy default cards, and on-demand `Info` guide access.
- **Single-Page Monitoring + Expand/Collapse Navbar Drawers (`index.html`)**: Secondary tools expand and collapse in-place without leaving the map (`01 Channel Inspector`, `02 MCU Pipeline`, `03 Sensor Simulator`, `04 GAPEKA Traffic`, `05 Event Log`, plus `Info` for `06 Thresholds & Standards`). Press `Esc` or click the active pill to collapse.
- **Persistent Corridor Status Strip**: Redundant shape, label, and semantic color encoding (`NORMAL`, `CAUTION`, `ALARM`) with persistent alarm acknowledgement until readings drop below `5.00°`.

## 2. DAOP 2 Bandung Map & Live GAPEKA 2025 Trains

- **Cartographic Canvas Map (`daop2-data.js`, `app.js`)**: Adapted from the [Railway Manager](https://github.com/algorivan/railway-manager) isometric canvas map (`src/sim/javaData.ts`, `src/game/isoProjection.ts`, `src/game/trackSpline.ts`, `src/game/worldTextures.ts`). Covers 38 stations, 37 route blocks (`petak rute`), official `KM+` chainage markers (`KM 91+643` to `KM 321+726`), and 8 mountain slope sensor modules (`SN-01`–`SN-03`, `CH-01`–`CH-05`).
- **Live GAPEKA 2025 Train Visualization**: Renders real GAPEKA 2025 services (Argo Wilis, Turangga, Lodaya, Malabar, Pangandaran, Papandayan, Parahyangan, Cikuray, Pasundan, Kahuripan, Harina, Commuter Line Bandung Raya, Commuter Line Garut) moving along the exact route splines in real time (`UTC+07:00 WIB`) or `15×` demo tempo, with right-hand running on double-track lines and automatic `HOLD · ALARM` / `CAUTION` slope clearance flags.

## 3. Energy Demand & Rail Vibration Harvesting Engine (`energy-engine.js`)

Grounded in *"Design of a Railway Slope Movement Monitoring System Powered by a Rail Vibration Energy Harvester for Supporting Railway Safety"* (2026):
- **Stage Energy Model (`E = V × I × t` at `3.3 V`)**: Sensor read (`44 mA × 50 ms = 7.26 mJ`), Wi-Fi TX (`150 mA × 1 s = 495 mJ`, `68×` read) vs LoRa 920–923 MHz (`45 mA × 0.25 s = 37.1 mJ`) vs NB-IoT (`180 mA × 1.8 s`), and deep sleep (`15 µA = 49.5 µW`).
- **Four Operating Scenarios (Table 4.4)**: Scenario A (`4,343 J/day`), Scenario B (`210 J/day`), Scenario C (`78.9 J/day`), and Scenario D (`26.6 J/day` — 60 s read, 1 h periodic TX or immediate alert TX).
- **Three Literature Piezoelectric Harvester Tiers (Table 4.5)**: Low (`16 µW`, Shan et al. 2022), Medium (`1.05 mW`, Min et al. 2024), and High (`193 mW`, Min et al. 2023 — `1.35 J/train` at `10 s` effective vibration and `70%` conversion efficiency).
- **Local DAOP 2 Corridor Profiles & Supercapacitor Conservation**: Models Nagreg (`40 KA/day`, `203%` coverage), Cipeundeuy (`30 KA/day`, `152%` coverage), Sasaksaat (`28 KA/day`), Bandung Metro (`62 KA/day`), and landslide track closure (`0 KA/day`, `~8.1 h` reserve on a `1 F` `5.5 V–3.5 V` supercapacitor = `9.00 J`).
- **Gravity-Vector & Vibration Filter**: Computes `Δ = arccos((a · a₀) / (‖a‖ ‖a₀‖))` with rail-shock rejection (`|‖a‖ − 1 g| > 0.05 g`) and `3×` consecutive confirmation.

## 4. Language & Telemetry Standards

- **ISO/IEC Directives, Part 2** & **ISO 24495 (Plain Language)**: English technical terminology, SI units (`V`, `mW`, `mA`, `km/h`, `m`), ISO 8601 timestamps (`YYYY-MM-DD HH:MM:SS UTC+07:00`), and concise active-voice alerts.
- **Zero-Build Frontend**: Open `index.html` directly for local simulation, or serve from the RAILSAFE backend origin for live `GET /api/state`, `GET /api/stream`, `POST /api/telemetry`, and `POST /api/logs/clear`.
