# King’s Cross source and game review

## Source reviewed

The supplied Network Rail May 2025 map was rendered at page scale, then rendered again at higher resolution around the south platform heads, western concourse and mezzanine inset. The source is a single-page schematic. Its ground drawing and separate mezzanine inset use different positions on the page. The game trace aligns inset references by the two dotted escalator callouts and uses a schematic elevation.

The automatic extractor recovers closed paths and text. It did not establish a complete walkable level from this symbol-led PDF. King’s Cross uses a human-authored trace. Other supported floor plans still use the same station schema, object factory and physical validator.

| Drawing evidence | Converted | Review needed |
| --- | --- | --- |
| Entrance/exit names on Euston Road, Pancras Road and King’s Boulevard, and two separate openings toward King’s Cross Square | Physical signed gateways and exterior spawn choices for the three named entrances | Survey thresholds, actual door dimensions, and exit-only arrangements |
| Concourse outline, ticket office, platforms 0–8 arrow and patterned barrier line | Continuous ground concourse, south gate lanes, platform access fingers and tactile edge details | Check complete platform extents, exact edge setbacks and boarding arrangements |
| Platform numbers 9 and 10 and diagonal northern barrier graphic | Platform landmarks, access geometry and station boards | Check the exact northwest approach and any entries still flagged in the collision report |
| Track channels and terminal cutoffs | Recessed track beds with rails and sleepers separated from the playable floor | Survey geometry and confirm track-to-platform offsets |
| Retail codes 01–22 and M1–M6, excluding gaps in the numbering | Referenced premises get category-specific exterior models and readable names | Confirm current tenants, approved graphics, opening hours, internal layouts, precise door locations and access information |
| Dotted escalator references linking ground and mezzanine inset | Two visible formed escalator approaches, including rails and individual steps | Verify operating direction, accessible alternatives and current operation before enabling travel |
| Stairs and lift symbols at concourse, mezzanine and Underground approaches | Closed landing representations with stair treads or lift entrance doors and contextual information | Individual served floors and exact shaft positions are not resolved. No operational King’s Cross lift is implied. |
| Toilet, accessible toilet, customer assistance, taxi, bus, seating and ticket machine symbols | Selected facilities are modelled from visible map positions | Confirm facility names, intended approaches and accessibility. The source does not establish an indoor route to every transport symbol. |
| Unresolved implied transitions | Kept outside the published routing catalogue | Connector pairing, surveyed geometry, platform boarding, accurate gradients, public access permissions and authorised live asset states |

## Verification and publication

Run `npm run report:physical` or use **Check physical routes** in the admin editor. The report in `data/physical-connectivity.json` lists unsupported nodes, blocked clearance probes, absent floor support and unconfirmed connectors. The publication workflow rejects a level with outstanding physical connectivity findings. Probe results are conservative and apply to the sampled graph segments.

The automated physics test drives a Rapier marble from the Euston Road entrance, through the mapped south gates, to Platform 8. Riverside is the separate fictional fixture for moving lift calls, closing and opening doors, conveyor motion, two-way stairs, ramp use and outage testing. No simulated railway data is presented as live in the King’s Cross draft.
