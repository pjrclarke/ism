# King’s Cross architectural reconstruction

## Evidence

The May 2025 PDF remains the map baseline. The [research manifest](../data/kings-cross-research.json) records the official station guides, architect references, retrieval date, access outcomes and finding confidence. The guides identify public circulation and lift inventory. They leave individual shaft coordinates, door orientations and provider asset mappings open for review. The May 2025 directory identifies historical map occupants. Current tenancy is a separate check.

The [top-down PDF comparison](reconstruction/kgx-footprints.png) shows the reviewed page regions and all 26 selected retail footprints. [Machine-readable evidence](reconstruction/kgx-footprint-evidence.json) records the PDF digest, drawing operators, coordinate bounds, marker positions, fill colours and registered rings. The exterior units remain on the square. Duplicate retail IDs and platform numbers are resolved within map regions against the reviewed fill and marker location. Composite fills for 08 and 14 have the separately identified units subtracted before rendering.

The [registration configuration](../data/kings-cross-registration.json) identifies source regions, reviewed drawing operators and the two inset landmarks used to align the mezzanine. The alignment is schematic. The dotted references provide anchor evidence and do not create walkable edges.

## Architecture and gameplay

The station model separates architectural extents, retail footprints, floor plates and navigation edges. The published 150 m Western Range span provides a reference for expanding the plan horizontally by 3.75×, and the 20 m roof height informs the new lattice canopy. The game uses a glazed Pancras Road entrance and a masonry arch at Euston Road, with taller storefronts, a lifted mezzanine and clear sightlines across the concourse. The overhead camera hides the canopy so the floors remain visible. The distance display counts how far the marble has rolled at the approximate model scale. The PDF remains schematic, and its scale is unsuitable for journey planning.

The [GoodMaps viewer](https://studio.prod.goodmaps.io/web/UK/72eea9f0-c82b-4e03-83b3-45e2de9c2b2c?theme=light) identifies LG Underground, L0 Concourse and L1 Mezzanine. The game uses L0 and L1 in its floor display. The GoodMaps map canvas failed to load in the review browser, so the supplied Network Rail PDF remains the geometric reference. The Underground level is outside the playable footprint.

The King’s Cross preview has two operating escalators with opposite simulated directions, a playable stair and a kinematic lift between L0 and L1. These use indicative landings based on the floor plan and the station guide. Their interaction cards identify simulated operation. The footbridge remains a source trace until its platform landings can be confirmed. Live passenger routing and accessibility approval require independent verification.

The public concourse now extends to the station-side retail faces. Shop interaction sensors follow the walkable storefront, and the ticket office uses the building outline in PDF drawing operator 137. The office entrance and internal counter are modeled for the preview. Platform tracks carry a platform identifier so the game can place randomly selected, stationary trains without using departure data. The game labels them as simulated.

The entrance models include collidable brick wings and fixed glazing around the doorway openings. The three outdoor starts sit on expanded paved forecourts with benches and planted areas. The forecourt furniture and wing dimensions are illustrative. Signs use textures drawn at the aspect ratio of their physical panels, and uploaded retail marks keep their native proportions.

## Train animation with approved data

The preview uses one modelled rail lane wherever the schematic has a single gap between two platform edges. A lane may therefore have two platform labels. Both labels refer to one occupied space in the preview. Confirm the individual track alignments and stopping points before enabling live movement for those platforms.

1. Extend the server-side Darwin adapter to read arrivals and departures and reconcile them with stable service identities. Keep predicted times distinct from actual movement events and retain the provider timestamps. [National Rail Live Departure Boards documentation](https://realtime.nationalrail.co.uk/LDBWS/docs/documentation.html)
2. Resolve each confirmed platform to an approved lane, direction and stop point. Reserve each lane for at most one train at a time. Services with unconfirmed or conflicting assignments stay on the board until the platform can be resolved.
3. Drive the train model along the lane through approach, stopped and departing states. Mark prediction-based movement as estimated. Use actual events from a feed that exposes them for confirmed arrival and departure. Keep updates idempotent and let cancellations, revisions and stale data stop outdated animations. [National Rail Darwin feeds and Push Port](https://www.nationalrail.co.uk/developers/darwin-data-feeds/)

## Reproduce and review

```sh
npm run reconstruct:kgx
npm run schema
npm run report:physical
npm test
npm run test:e2e -- --workers=1
```

The reconstruction command applies reviewed configuration to source geometry. Generic upload ingestion records painted paths, text bounds, matrix metadata and exact station catalogue matches where supported. It does not assume that an arbitrary input PDF contains enough detail for automatic floor and connector registration.

The collision report distinguishes blocked game approaches and unresolved architecture findings from a tested graph route. Automated physics tests apply forces to marble bodies and drive them from mapped entrances to all 11 numbered platforms. The Chromium reconstruction test captures entrance, overhead and mezzanine views. Manual verification of current shops, doors, signed accessibility and surveyed landings remains necessary before Stationway is suitable for operational use.

For scale comparison, the tested routes from the Euston Road portal to the Platform 8 and Platform 0 markers measure approximately 58 m and 106 m in the model. They terminate at the modeled platform markers. Real journeys can differ with the route, crowding, gate access and the boarding position.

