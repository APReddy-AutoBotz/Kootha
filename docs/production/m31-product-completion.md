# M31: areas, customers and the customer proof report

M31 closes the Must Have gaps that were left in the product specification. It needs no new account, key or paid service.

## What was added

| Need in the specification | What an admin or driver does now |
| --- | --- |
| FR-006 enquiry from a phone call or WhatsApp | Enquiries, "Add enquiry". Before this, work could only start from a website enquiry. |
| FR-010 customer record and repeat work | Customers. Shows past work and money to collect, and starts new work with the details filled in. |
| FR-014 driver availability | Driver app, Help, "I am free" or "I am not free". Admin already showed this when assigning. |
| FR-016, FR-017 towns, areas and boundaries | Towns & Areas. A place has a name, a point copied from Google Maps, and a size. |
| FR-033, FR-034, FR-053 coverage, distance, route | Ad Works, Work section, "Areas and daily results". |
| FR-041 day summary | The same panel, "Day summary for the customer", in English or Telugu. |
| FR-039, FR-055 WhatsApp sharing and manual messages | "Open in WhatsApp" fills in the message. The admin still presses send. |
| FR-040, FR-042, FR-043 report link, print and privacy | Ad Works, Finish section, "Customer proof report". |
| FR-059 Telugu | Public page, customer report, day summary and driver app. Draft wording, see below. |

The public page also links to `/sample-report`, a made-up report marked as a sample.

## How coverage and distance are worked out

- They are worked out from saved locations each time they are read, so locations sent late by an offline phone count.
- Readings rougher than 100 metres and simulator readings are left out. A jump faster than 45 metres a second is treated as a bad reading.
- An area counts as covered when two usable readings fall inside it. An area without a map point must be marked by hand with a reason.
- Distance is rounded and called approximate. It is not counted across a gap of more than ten minutes, so it can be lower than the real distance.
- If a phone and a vehicle device both reported, only the one with more readings is used.
- The route drawing is made from the saved points. No map service is used. A link opens the last point in Google Maps when an admin presses it.

## Customer report

- Made only after the Ad Work is closed. It is a frozen copy.
- The secret part of the link comes after `#`, so it does not reach the website's logs. The database keeps only a digest of it, so a lost link cannot be shown again; making a new one turns off the old one.
- The link expires after 30 to 180 days and can be turned off at any time. It never stays open past 12 months after closure, when proof photos are due to be deleted.
- It has no phone number, driver detail, vehicle number, internal note or location reading.
- Photos are small new copies of approved photos. The database refuses a copy that still carries camera details. Copies are deleted when the link is turned off; for expired links they are deleted the next time reports are used or data retention runs.
- Areas visited and distance are off unless the admin ticks them, and need a reviewed Phone Location Proof.

## Other fixes in this milestone

- The website's security policy blocked proof photo previews and the print dialog on the hosted site. Both now work under the same policy that Netlify sends.
- A mobile number saved with `+91` or a leading `0` now matches the same number typed without it, for drivers opening work and for returning customers.
- Work created without a date starts on today's date in India instead of UTC.
- The admin tools are a separate download, so the public page and report load about 40% of the code they did before.

## Work Code guessing

There is no counter for wrong Work Codes. A code has about 49 bits and also needs the matching mobile number, so guessing it over the internet is not practical. A counter would let anyone who knows a driver's number lock that driver out during work.

## Decisions for AP

1. **Telugu wording.** All Telugu here is a draft. A fluent speaker must read it before launch, first the location consent text in the driver app.
2. **Location results in customer reports.** The privacy notice and driver consent say what customers do not receive. They do not yet say that a report can show areas visited and an approximate distance. Update that wording before ticking the option for a real customer.
3. **Prices and towns on the website.** The specification asks for packages and towns covered. They are not shown because the prices and launch towns are not decided.
4. **Customer live tracking (FR-046)** stays off. It is a paid extra that affects driver privacy.
5. **Audio and video proof (FR-036), low battery warning (FR-050)** and tracking with the screen off need a new Android build with more permissions, so they wait for the phone test results.

## Applying it

The two migrations are `20261222190000_m31_towns_areas_coverage_customers.sql` and `20261222200000_m31_customer_proof_report.sql`. Apply them before the new website and driver app are used.

## Phone run

The second phone run is recorded in [the 23 December results](../pilot/m31-real-device-results-2026-12-23.md). It found that a driver who reported a problem could not continue or end the work; migration `20261223123000_m31_continue_after_driver_issue.sql` fixes that.
