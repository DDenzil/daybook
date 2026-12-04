# Sound files

Put each file in this folder named `<ID>.mp3`, then add its ID to the `available` list in `manifest.json` (only listed files are requested, so the browser console stays clean). Files can be added one at a time. "Mono" sounds are placed at a point in the scene; "stereo" sounds surround the listener. The app handles the muffling at the waterline and the fade with distance.

| ID | Sound | Type | Length | Channels | Notes |
| --- | --- | --- | --- | --- | --- |
| amb_sea_calm | Open sea, gentle waves, light wind | Loop | 60–120 s | Stereo | Base bed above water |
| amb_sea_rough | Choppier sea, stronger wind gusts | Loop | 60–120 s | Stereo | Rough sea state |
| amb_waves_steel | Waves slapping and sloshing against steel legs | Loop | 20–40 s | Mono | Placed at the jacket legs |
| amb_machinery | Process plant hum, compressors, distant pumps | Loop | 30–60 s | Mono | Placed at the central platform |
| amb_flare | Steady flare roar | Loop | 20–40 s | Mono | Placed at the flare tip |
| amb_hvac | Roof fans and air-conditioning units | Loop | 20–30 s | Mono | Placed on the living quarters |
| amb_gulls | Gulls calling, sparse | One-shot | 1–4 s | Mono | Played at random (daytime only) |
| gull_perched | Gulls squabbling and calling close by | Loop | 20–40 s | Mono | Placed on the bridge, daytime only |
| amb_metal_creak | Steel creaks and clanks | One-shot | 1–3 s | Mono | Played at random |
| heli_distant | Distant helicopter drone | Loop | 15–30 s | Mono | Approach and departure |
| heli_close | Close rotor beat and turbine whine | Loop | 15–30 s | Mono | Hover, landing, on deck |
| heli_spool_down | Engines and rotors winding down | One-shot | 30–60 s | Mono | |
| heli_spool_up | Engine start and rotor spool-up | One-shot | 30–60 s | Mono | |
| heli_touchdown | Landing gear contact on deck | One-shot | under 2 s | Mono | |
| heli_door_open | Cabin door latch and slide open | One-shot | under 2 s | Mono | Crew change |
| heli_door_close | Cabin door slide shut and latch | One-shot | under 2 s | Mono | Crew change |
| banksman_whistle | Two short signal-whistle blasts | One-shot | about 1 s | Mono | Banksman on the supply vessel |
| footsteps_grating | Work boots walking on steel grating, seamless loop | Loop | about 5.6 s | Mono | Walking platform / vessel crew within 15 m of the camera |
| amb_night_sea | Calm open sea at night | Loop | 30–60 s | Mono | Fades in at dusk / night |
| osv_engine | Ship diesel engines at cruising speed | Loop | 20–40 s | Mono | |
| osv_thrusters | Thruster whine and water churn while holding position | Loop | 20–40 s | Mono | Alongside the platform |
| osv_hull_water | Water rushing along a moving hull | Loop | 20–40 s | Mono | |
| osv_horn | Ship horn, one long blast | One-shot | 2–5 s | Mono | Arrival and departure |
| osv_bow_slam | Bow slamming into a wave, heavy spray | One-shot | 1–3 s | Mono | Rough seas |
| crane_winch | Hydraulic crane motor and winch | Loop | 10–20 s | Mono | During lifts |
| crane_alarm | Lifting warning beeper | Loop | 2–5 s | Mono | During lifts |
| cargo_set_down | Container landing on a steel deck | One-shot | 1–3 s | Mono | |
| uw_ambience | Underwater ambience, low and muffled | Loop | 60–120 s | Stereo | Base bed below water |
| uw_machinery | Distant low machinery hum heard underwater | Loop | 30–60 s | Mono | Placed at the central platform |
| uw_bubbles | Bubble stream | Loop | 10–20 s | Mono | Placed at bubble sources |
| reef_ambience | Reef bed: snapping shrimp crackle, fish grunts | Loop (seamless) | 34 s | Stereo | Underwater only; fades in within ~150 m of a jacket reef |
| crab_scuttle | Crab leg clicks on rock/sand | One-shot | 2.5 s | Mono | Played quietly from a walking crab near the camera (underwater) |
| fish_school_scatter | Underwater whoosh of a school darting away | One-shot | 1.5 s | Mono | When the camera approaches a reef fish school |
| uw_whale_call | Low baleen whale calls | One-shot | 3–10 s | Mono | During whale sightings |
| whale_blow | Whale exhaling at the surface (deep, breathy whoosh) | One-shot | 1–3 s | Mono | Whale surfacing |
| dolphin_whistle | Dolphin whistles and clicks, heard underwater | One-shot | 1–4 s | Mono | Camera underwater near the pod |
| dolphin_blow | Dolphin breath at the surface (short sharp "chuff") | One-shot | under 1 s | Mono | Each surfacing |
| dolphin_splash | Dolphin leaping out and re-entering the water | One-shot | 1–2 s | Mono | Leaps |
| bluewhale_breach_impact | Blue whale breach re-entry crash | One-shot | 5 s | Mono | Breach |
| bluewhale_breach_exit | Blue whale body rising out of the water | One-shot | 2.7 s | Mono | Breach |
| bluewhale_surface_wash | Blue whale back breaking the surface | One-shot | 3.5 s | Mono | Surfacing |
| bluewhale_fluke_drip | Water streaming off the lifted flukes, slip under | One-shot | 3.6 s | Mono | Fluke-up dive |
| manta_bellyflop | Manta ray belly-flop re-entry after a leap | One-shot | 2 s | Mono | Manta leap |
| flyingfish_splash | Patter of small splashes, many fish taking off | One-shot | 1–3 s | Mono | Flying fish shoal |
| cam_splash_in | Camera plunging below the surface | One-shot | 1–2 s | Stereo | |
| cam_splash_out | Camera breaking the surface | One-shot | 1–2 s | Stereo | |
| ui_click | Soft button click | One-shot | under 0.3 s | Stereo | |
| ui_alert | Gentle chime for sightings and events | One-shot | under 1.5 s | Stereo | |
| ui_deploy | Confirmation tone for a new wellhead | One-shot | under 1.5 s | Stereo | |

## Delivery specification

- MP3 at 192 kbps or higher, 48 kHz. Keep uncompressed WAV originals elsewhere.
- Loops must join seamlessly: no gap or click at the join, no fade in or out.
- One-shots start immediately, with no silence before the sound.
- No speech, music or recognisable brand sounds.
- Every file must be cleared for use on a public website. Record its source and licence in `CREDITS.md`.
