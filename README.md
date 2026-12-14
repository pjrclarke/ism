# Stationway

Stationway is a fullscreen Three.js marble exploration game with Rapier rigid-body physics. The home page is a playable preview traced from the supplied May 2025 London King’s Cross map. Riverside Central is a fictional test level with two floors, lifts, stairs, a ramp, an escalator and simulated departures. The route planner and station administration remain separate.

## Publish the GitHub Pages preview

The Pages build targets `https://pjrclarke.github.io/ism/`. In the repository, set **Settings → Pages → Source** to **GitHub Actions**, then run **Publish Stationway preview** from the **Actions** tab. The workflow runs `npm run build:pages` and publishes `dist-pages/`. It includes a direct page at `/ism/planner/`.

GitHub Pages serves the bundled King’s Cross and Riverside previews. Live Darwin data and administration require a separate Node deployment using `npm run build` and `npm start`. Keep Darwin credentials in the backend environment.

## Run locally

Requires Node.js 24 and npm. PostgreSQL is needed for station ingestion, review and publication. The fictional station works without a database.

```sh
npm install
npm run dev
```

Open the address printed by Vite. Roll using **WASD** or the arrow keys, drag to orbit, scroll to zoom, and press **E** to inspect a nearby landmark. **Escape** opens the pause menu, **R** returns to the last safe position, and **C** cycles camera modes. The pause menu holds accessibility, graphics, key bindings, optional world directions and a non-visual exploration mode. Touch supports a virtual joystick, a contextual interaction button and drag-to-look. A gamepad supports the left and right sticks and the south face button.

Use **Navigate** to pick a destination, the nearest toilets, or the nearest accessible toilet. Choose **Avoid stairs** or **Step-free exploration** and follow the neon blue line from your current position. For routes between floors, the line leads to the next connector and continues from the lift landing once the doors open. Reduced motion keeps the line steady. King’s Cross directions reflect the game model. Use the official station map and Passenger Assist for real travel.

Graphics default to **Automatic**, which caps rendering at roughly 30 frames per second and reduces resolution if frames consistently take longer. **Low** uses a smaller pixel budget. **High** adds static shadows and allows up to 45 frames per second. The game only draws when the view changes, and it suspends its loop in a background tab. An active route pulses at a reduced frame rate while the marble is idle. A Chromium regression test checks the pixel budget at 3× device pixel ratio and checks that idle, paused and hidden views stop drawing without an active route.

Choose **Riverside Central** in the pause menu to test physical connections. Roll onto a docked lift, press **E** and select the destination floor. A call button appears if the lift is at the other level. Escalators carry the marble in their authored direction. Use **Simulate west lift outage** in the pause menu to check the closure and the available alternative. Open `/planner` for the separate 3D, 2D and list-based route planner.

The King’s Cross draft includes physical gateways, retail premises, station facilities, the south barrier route and platform approaches. Select an exterior entrance at launch. In the pause menu, open **Change station** and select the mezzanine starting point to explore it. Two escalator structures follow the inset callouts. Their operating direction and current availability remain unconfirmed, so they stay closed in gameplay. Platform boarding information and live departures are unavailable in the draft. The original PDF is linked in the pause menu.

The [source review](docs/kings-cross-source-review.md) records mapped features and unresolved items. Run `npm run report:physical` to refresh the [collision report](data/physical-connectivity.json), or use **Check physical routes** in the admin editor. Approval and publication use the same physical validation.

The [architecture reconstruction review](docs/architecture-reconstruction.md) covers the registered PDF footprints, evidence manifest, zone model and screenshot workflow.

To run the Node app with PostgreSQL, copy `.env.example` to `.env`, set the database URL and independent editor and publisher tokens, then run:

```sh
psql "$DATABASE_URL" -f db/001_initial.sql
psql "$DATABASE_URL" -f db/002_station_media.sql
npm run build
npm start
```

The Node app serves the built site and API on port 3001 by default. Vite proxies API requests to that port during development. For local OCR, install Tesseract and set `OCR_COMMAND` to its executable path. For real document processing, run the extraction process inside an operating-system sandbox with no network access and restricted filesystem access. The application currently provides a separate process with an execution timeout, heap cap, output limit, and bounded concurrent jobs.

For the migration commands, set `DATABASE_URL` in the shell as well as in `.env`. In PowerShell, pass `$env:DATABASE_URL` to `psql`.

## Ingestion and publication

1. Visit `/admin` and sign in with an editor or publisher token. Upload a PDF with a maximum of 10 MB and 24 pages.
2. Inspect page dimensions, rotation, format, extracted geometry and label candidates. Open the original document from the review interface. Trace walkable and restricted areas, add nodes and connections, and use **Play draft level** to check collision and physics. The model editor supports review of individual fields, track decoration, start positions and asset mappings.
3. Verify CRS, locations, geometry, connections and access information against the original and authoritative station records. Remove temporary page-reference nodes if they do not represent verified walkable points. Leave unavailable measurements and unknown accessibility attributes as null. Draft pages are provisionally mapped to separate levels with schematic elevation, and require alignment by a reviewer.
4. Submit for review. A publisher approves the reviewed version, then publishes the approved version. The public station catalogue includes published versions only. Restoring creates a new draft from the selected historical version. PostgreSQL records each transition and rejects stale edits.

The station model lives in `src/model.ts`. Generate the version on disk as JSON Schema with `npm run schema` after model changes. Runtime validation also checks cross-references, which JSON Schema alone cannot express. `data/riverside-game.json` shows how to author physical fixture connections and `data/riverside.json` is the planner fixture. `src/game/level.ts` constructs meshes, boundary colliders and sensor zones; `src/game/engine.ts` runs fixed-timestep physics and the camera. `src/routing.ts` handles mandatory filtering and weighted shortest paths independently of rendering and live providers. PostgreSQL stores source PDFs, extraction reports, model versions and audit events.

## Railway data

King’s Cross can show live platform assignments, delays and cancellations in the game and planner through National Rail Darwin. Subscribe to **LDB Webservice (Public JSON)** on the [Rail Data Marketplace](https://raildata.org.uk/), then set `DARWIN_USERNAME` and `DARWIN_PASSWORD` in the server’s private `.env` and restart the API with `npm start`. This also works without PostgreSQL for the bundled King’s Cross preview. Credentials stay on the server. The 3D trains remain simulated and the preview’s geometry is unverified.

An optional HTTPS normalization gateway is configurable via `RAIL_ADAPTER_URL`, `RAIL_ADAPTER_TOKEN` and `RAIL_ADAPTER_ID`. It accepts a `station` query parameter with a CRS or internal station ID and returns the contract in `src/live.ts`. Asset status records use gateway external IDs and are matched only to verified station asset mappings. Responses are validated, cached briefly, retried once and expired. Departures without a confirmed platform cannot start a train route. Authentication and upstream credentials belong on the server.

The gateway is an application-owned contract. Darwin supplies train information. Detailed accessibility data and operational lift status require their own sources and verified asset mappings. Network Rail has specific conditions for public lift symbols, wording and notices, and advises excluding public escalator status. Live lift display is disabled for real gateway feeds by default pending approval and installation of provider-specific presentation. Escalator statuses are excluded from gateway output.

- [Darwin data feeds](https://www.nationalrail.co.uk/developers/darwin-data-feeds/)
- [Knowledgebase feeds and access](https://www.nationalrail.co.uk/developers/knowledgebase-data-feeds/)
- [Stations Experience API and access](https://anypoint.mulesoft.com/exchange/portals/network-rail-0/4ab2552f-66c9-424e-bd5b-43e12c248732/e-nr-stations/)
- [Network Rail data publishing guidelines](https://anypoint.mulesoft.com/exchange/portals/network-rail-0/4ab2552f-66c9-424e-bd5b-43e12c248732/e-nr-stations/minor/1.0/pages/4qa-c6x%2FData%20Publishing%20Guidelines/)
- [National Rail Accessibility Map](https://accessmap.nationalrail.co.uk/)
- [TfL Step Free Data Specification](https://content.tfl.gov.uk/step-free-data-specification-for-lrad-v2.pdf)

## Verification and remaining work

```sh
npm test
npx playwright install chromium
npm run test:e2e
npm run build
```

The project targets [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/). Use Playwright and axe for regression checks and test keyboard route planning, live announcements, zoom and reflow with NVDA on Windows and VoiceOver on Apple devices before passenger publication.

The King’s Cross preview uses a manual trace from the supplied PDF and stays outside the published routing catalogue. That PDF has an inset and symbol-led circulation areas for which the automatic pass found no supported walkable outlines. Approved feeds were unavailable. Extraction captures closed vector outlines and positioned text and can trace enclosed, high-contrast regions in simple scans when OCR supplies circulation labels. Draft geometry stays unverified. Automatic icon recognition, floor alignment, connector pairing, complex scan interpretation and authority-side metadata enrichment remain open. Full surveyed station coverage, live provider validation, device performance and manual assistive-technology testing remain deployment work.
