# Clearway app walkthrough

This walks through one trip from start to finish: planning it, reading the recommendation, checking individual checkpoints, and scrubbing the forecast heatmap. Each screenshot has numbered callouts, and the list under it explains each number.

The trip is **Minneapolis, MN → Billings, MT**, leaving Sunday 20 December 2026 at 4:00 PM with a 42,000 lb load, checkpoints every 25 miles, and hours-of-service breaks turned on (they are off by default). That departure was picked because it had the most varied weather in the 10-day forecast window. The planner screenshots in sections 1–4 were taken on 12 December, so they show that day's default departure. The weather is live from Open-Meteo, so the same trip will show different numbers on another day.

The app shows times in the viewer's time zone; these screenshots were taken in GMT+5.

**Contents**

1. [The planner](#1-the-planner)
2. [Choosing places and a departure time](#2-choosing-places-and-a-departure-time)
3. [Load weight and the load rules](#3-load-weight-and-the-load-rules)
4. [Planning](#4-planning)
5. [The results](#5-the-results)
6. [Recommendation and route card](#6-recommendation-and-route-card)
7. [Checkpoints and hours-of-service stops](#7-checkpoints-and-hours-of-service-stops)
8. [Checkpoint detail](#8-checkpoint-detail)
9. [The forecast heatmap](#9-the-forecast-heatmap)
10. [Validation and errors](#10-validation-and-errors)
11. [Mobile and shareable links](#11-mobile-and-shareable-links)
12. [Keyboard and accessibility](#12-keyboard-and-accessibility)

---

## 1. The planner

On first load, the planner panel sits on the left and the map fills the rest of the screen. The form starts with a sample trip (Chicago → Denver, 42,000 lb), so **Plan safest route** works straight away.

![The planner on first load](walkthrough/01-planner.png)

1. **Origin and destination.** Type-ahead place search (see [section 2](#2-choosing-places)).
2. **Swap.** Exchanges origin and destination.
3. **Departure and load.** The departure opens a calendar and a list of times (see [section 2](#2-choosing-places-and-a-departure-time)). It uses the browser's time zone and is sent to the API in UTC. The load is in pounds, from 0 to 80,000.
4. **Load slider and load-rule chips.** The slider moves in 1,000 lb steps and stays in sync with the number field. The chips show which of the brief's load rules apply to this load (see [section 3](#3-load-weight-and-the-load-rules)).
5. **Checkpoint interval.** Sample the weather every 10, 25 or 50 miles.
6. **Hours-of-service breaks.** Off by default, so ETAs are driving time only, as the brief describes. When on, ETAs include a 30-minute break after 8 hours of driving and a 10-hour rest after each 11-hour shift.
7. **Plan safest route.** Submits the trip.
8. **How it works.** A three-line summary of the method, shown until a trip is planned.
9. **Route risk legend.** The five risk colours used on route lines, checkpoints and badges.
10. **Forecast timeline.** Controls the heatmap. It is idle until a trip is planned.

## 2. Choosing places and a departure time

![Place search suggestions](walkthrough/02-place-search.png)

1. **Suggestions.** Search starts after a short pause in typing and lists matching places from Photon (OpenStreetMap data). Up and Down move through the list, Enter picks a place, and Escape closes the list. The API caches results for 24 hours.

![Departure picker](walkthrough/02b-departure.png)

1. **Calendar.** Only today and the next 10 days can be picked, so the whole trip fits inside the forecast. Picking another day keeps the chosen time.
2. **Times.** 15-minute steps. Today's list starts at the next step from now, so a past time can't be chosen. Picking a time closes the picker.
3. **Time zone and shortcuts.** Times are in the browser's time zone. **Leave now** picks the next step; **Done** closes the picker.

## 3. Load weight and the load rules

The brief's load rules only change the risk level for wind. The chips show which ones apply before you plan.

![Load-rule chips at 35,000 lb](walkthrough/03-load-rules.png)

1. **Load weight.** Set to 35,000 lb here.
2. **Over 30,000 lb: lit.** Wind of 45–54 mph becomes **No Travel** instead of Severe.
3. **Over 40,000 lb: not lit.** At this load, 35–44 mph wind stays **High**. Above 40,000 lb it would be **Severe**.

"Over" is strict, so exactly 30,000 lb does not trigger the first rule. Wind of 55 mph or more is No Travel for any load.

## 4. Planning

![Loading state](walkthrough/04-loading.png)

1. **Busy button.** It is disabled while the request runs, so a second click can't start a duplicate trip. Planning again before the first request finishes cancels the first one.
2. **What the server is doing.** These four steps advance on a timer while the single `/api/plan` request runs. They describe the pipeline but are not live progress. How long it takes depends on the public routing and weather services. Forecasts are cached for 30 minutes, so planning the same corridor again is quicker.

## 5. The results

When the plan arrives, the map zooms to the routes and the recommended route is selected.

![Planned trip](walkthrough/05-results.png)

1. **Trip summary.** Origin → destination, departure, load, interval and HOS. **Edit** reopens the form with the same values.
2. **Recommendation.** The chosen route, its arrival time, and the reasons it was picked (see [section 6](#6-recommendation-and-route-card)).
3. **Route cards.** One card per route, in rank order. Clicking a card selects that route.
4. **Route badges.** A letter badge on each route line. Clicking it, or the line itself, selects that route. The recommended route has the highlighted badge.
5. **Origin and destination pins.** The truck marker starts at the origin.
6. **Forecast timeline.** The shaded band on the slider shows when the selected route is on the road.

The selected route is drawn bright and coloured by risk along its length. The other routes are drawn thinner and dimmer. Each dot is a checkpoint; hovering one shows a tooltip with its weather and ETA. A faint risk heatmap sits under the routes from the moment the weather grid loads.

## 6. Recommendation and route card

![Recommendation and route card](walkthrough/06-route-card.png)

1. **Recommended route and arrival time.**
2. **Reasons.** One reason per losing route, naming the criterion that separated them. Routes are compared in this order:
   1. fewest No-Travel miles
   2. fewest Severe miles
   3. fewest High miles
   4. lowest average risk
   5. shortest travel time

   Here all three routes have no High or Severe miles, so the decision came down to average risk and time:
   - Route B beat Route C on time: "Comparable weather risk to Route C and 48 min faster."
   - Route B beat Route A on average risk: "lower average risk (0.00 vs 0.06)", even though A is 55 minutes faster.

   Routes count as equally safe when their average risk is within 0.05 of the safest route's, and then the faster one wins. That is why C (0.03) loses to B on time, while A (0.06) is outside the band and loses on risk.
3. **Route header.** Letter, name, the main roads it uses (for example "via US 12 · I 94 West") and the Recommended tag. The other cards show their rank (#2, #3) instead.
4. **Risk strip.** The route from mile 0 to the destination, coloured by the risk level that covers each stretch.
5. **Key figures.**
   - **Arrive:** the arrival time.
   - **Trip time:** total time including HOS stops, with the driving time and number of stops below it.
   - **Distance:** route length, with the average risk below it. Average risk is the distance-weighted mean of the level scores, from 0 (Low) to 4 (No Travel).
6. **Miles per level.** The number of miles at each level above Low. These are the figures the ranking compares.

## 7. Checkpoints and hours-of-service stops

The selected route's card lists every checkpoint.

![Checkpoint list with an HOS break](walkthrough/07-checkpoints.png)

1. **Mile marker.** Checkpoints sit at mile 0, then every 25 miles, then at the destination.
2. **ETA and weather at that ETA.** The clock time the truck reaches this point (including any HOS stops before it), then wind (mph), rain (in/h) and snow (in/h) forecast **for that hour at that place**.
3. **Risk badge.** The checkpoint's level: the worst of its wind, rain and snow levels, after the load rules.
4. **HOS stop.** A 30-minute break after 8 hours of driving. Here it delays the next checkpoint's ETA from about 12:07 AM to 12:37 AM, so that checkpoint uses a later hour of forecast.

## 8. Checkpoint detail

Clicking a checkpoint in the list, or its dot on the map, opens its detail card. The map pans to the checkpoint and enlarges its dot. Route B is Low the whole way on this trip, so this shot selects Route C (ranked #2) and opens its one Moderate checkpoint.

![Checkpoint detail card](walkthrough/08-checkpoint-detail.png)

1. **Where and when.** Checkpoint 24 of 35 on Route C, mile 575, ETA Monday 2:42 AM, 10 h 43 m after departure (including the 30-minute break).
2. **Overall level and what caused it.** Moderate risk, driven by 25 mph wind. When a load rule raises the level, the card says so.
3. **Each factor separately.**
   - Wind 25 mph is Moderate (25–34 mph). The gust of 36 mph is shown for context but not classified.
   - Rain and snow are 0.00 in/h, so both are Low.
   - Temperature and conditions are shown for context.
4. **Previous / Next.** Steps along the route. The map follows.
5. **Selected row.** The matching checkpoint is highlighted in the list.

Escape or the × button closes the card.

## 9. The forecast heatmap

The heatmap covers everything within about 50 km of any of the three routes. It has 49 hourly frames, from departure to +48 hours.

![Wind heatmap at +9 hours](walkthrough/09-heatmap.png)

1. **Play / pause.** Plays through the 48 hours at 3 forecast hours per second.
2. **Forecast time.** The clock time being shown and its offset from departure ("+9h forecast").
3. **Layer.**
   - **Risk** shows the combined level, with the load rules applied.
   - **Wind**, **Rain** and **Snow** show each factor on its own.
4. **Show / hide heatmap.** The routes stay visible either way.
5. **Hour slider.** Drag, click, or use the keyboard. The heatmap changes smoothly between hours, including while dragging and during playback.
6. **Trip window.** The shaded part of the track is when the selected route is on the road, from departure to arrival.
7. **Truck status.** Where the truck is at this hour: "Driving · past mile 475", "HOS stop" or "Arrived".
8. **Legend.** The scale for the current layer. Wind is in mph, with the brief's band edges at <25, 35 and 55+. Rain and snow are in in/h.
9. **Truck marker.** The truck's position on the selected route at the slider's hour. It stays still during HOS stops.

The colours mean the same on every layer. Each layer is scaled so the brief's band edges line up with the colour ramp: yellow is always the Moderate band, orange High, red Severe, and magenta No Travel. At +9 hours a band of strong wind (yellow, with a stronger centre) lies over eastern Montana, west of the truck. Route C's Moderate checkpoint from section 8 sits on its eastern edge.

![Risk heatmap at +18 hours](walkthrough/10-heatmap-risk.png)

The **Risk** layer at +18 hours. The truck is now on a 10-hour rest past mile 625 ("HOS stop" in the status line), and the Moderate band has mostly cleared. Comparing these two hours shows why the ETA matters: the same place has different risk at different times.

## 10. Validation and errors

The browser checks the form before sending it, and the API checks it again. Any error the API returns for a field is shown next to that field.

![A departure in the past](walkthrough/11-validation.png)

1. **Field error.** The picker never offers a past time, but the API checks again. Here the computer's clock was set to 5 January 2026, so the picker offered 8:00 AM that day; the API, using the real date, rejected it ("Departure is in the past.") and the message appears under the departure field. The same happens if the page is left open past the chosen time. (An old shared link with a past departure is instead moved to the next hour.)
2. **Error panel.** The same problem with a **Try again** button. When a provider is down, the panel explains which one:
   - a routing or weather provider failure returns HTTP 502;
   - a provider's rate limit returns HTTP 503;
   - a trip no router can drive returns HTTP 422.

Other checks: origin and destination must differ, the load must be 0–80,000 lb, and the interval must be 10, 25 or 50.

## 11. Mobile and shareable links

Every planned trip updates the address bar. That URL is a shareable link that opens the same trip and plans it automatically. This screenshot opened the Minneapolis → Billings link on a 390 px wide phone screen.

![Mobile layout](walkthrough/12-mobile.png)

1. **Compact timeline.** The layer switch moves onto its own row, and the legends and truck status are hidden to save space.
2. **Bottom sheet.** The planner panel becomes a scrollable sheet that takes the lower half of the screen. The map stays visible above it.

## 12. Keyboard and accessibility

- **Keyboard support.** Every control works from the keyboard.
- **Place search.** It is an ARIA combobox: Up and Down move through suggestions, Enter picks one, Escape closes the list.
- **Departure picker.** A dialog. Arrow keys move through the calendar's days; in the time list, Up and Down move between times and Home and End jump to the first and last. Escape closes it and returns focus to the field.
- **Hour slider.**

  | Keys | Effect |
  |---|---|
  | Left / Right | 1 hour |
  | Page Up / Page Down | 6 hours |
  | Home / End | 0 / 48 hours |

- **Checkpoint card.** Escape closes it.
- **Colour plus text.** Risk is never shown by colour alone. Badges carry a label (LOW, MOD, HIGH, SEV, STOP) and the detail card names the level.
- **Reduced motion.** The app respects the operating system's reduce-motion setting.
