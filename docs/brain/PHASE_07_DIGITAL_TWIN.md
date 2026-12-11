# Phase 7 Digital Twin

Open **CORE → Digital Twin** as Reception. The eight presets cover normal operations, high occupancy, festival demand, stock shortage, reduced staff, simultaneous orders, checkout rush and delivery without robots. Each preset fills editable inputs. A run uses the canonical 24 rooms and three floor robot assignments. With fewer robots, capacity is enabled in canonical floor order. The zero-robot preset makes all food deliveries eligible for worker fallback.

The Python engine generates one immutable, seed-derived workload for each run, then processes it through both policies. Minute ticks apply checkout, arrivals, room repairs, request arrivals, restock delivery, task starts and completions. Service time is an assumption of 12 minutes for food, 9 for service and 25 for cleaning. Both policies have the same starting inventory, supplier, workers, floor capacity and 60-minute lead time for a 12-unit lot. The baseline reacts at zero stock. CORE-assisted uses an estimated next hour of food demand plus three units of reserve and gives cleaning priority when a guest is waiting for the room. The forecast is deterministic and based on scenario inputs. Additional inventory is counted separately. Supplier cost is unconfigured.

Average and p95 wait cover requests that started service. Unfulfilled requests include those rejected, still queued or unfinished at the horizon. Pending includes housekeeping, food and service work queued or in progress. Worker utilization is occupied worker-minutes divided by available worker-minutes. The inspector shows the workload hash and records the extra stock separately. The result table always shows both policies, including poorer outcomes.

Run details and synthetic evidence persist under the existing scope and forced RLS in `brain_simulation_runs`, `brain_events` and `brain_experiences`. Completion and evidence commit together. The bounded calculation runs inside one synchronous request. If the database transaction drops before commit, retry with the same run key. The UI supports reset and previous runs. There is no queued operation to cancel. Saved evidence carries simulation provenance and is excluded from model fitting.

The timeline slider applies the selected policy’s actual room transitions to the canonical hotel view. Floor and room selectors and a room status list remain usable without WebGL. The simulated statuses, live Reception operations and the recorded delivery replay have separate views.

MAYA can read completed, scoped results for the chosen preset. Ask “What if all rooms are occupied?”, “What if two workers are unavailable?” or “Compare normal operations with festival demand.” The reply reports the saved run’s actual starting occupancy, duration and seed. Create a new run in Digital Twin when the saved configuration differs from the question or no matching run exists. Scenario requests never change hotel inventory, reservations, staff assignments, payments or deliveries.

## Verified shortage run

The PostgreSQL fixture used seed 42, eight hours, 22 occupied rooms, three workers, three floor robots and three starting stock units. Both policies received the same 71 guest requests.

| Outcome | Baseline | CORE-assisted |
| --- | ---: | ---: |
| Completed requests | 47 | 64 |
| Unfulfilled requests | 24 | 7 |
| Stockout requests | 22 | 5 |
| Average / p95 wait in minutes | 0.27 / 1 | 0.30 / 1 |
| Pending or in progress | 2 | 2 |
| Housekeeping completed | 16/16 | 16/16 |
| Worker utilization | 44.72% | 49.72% |
| Inventory used | 33 | 50 |
| Inventory received | 36 | 60 |
| Ready rooms | 1 | 1 |

The assisted policy ordered two additional 12-unit lots and had a slightly higher mean wait among the larger set of started requests. These results represent this scenario configuration and seed. [Saved run](../../.mehmaan/phase3-evidence/mehmaan_core_test_101d81624fde4b66/final-scenario.json)

The same seed and existing preset defaults produced these request completion totals in a direct Python run. The results depend on each preset’s stock, demand and staff inputs.

| Preset | Guest requests | Baseline completed | CORE-assisted completed |
| --- | ---: | ---: | ---: |
| Normal operations | 47 | 46 | 46 |
| High occupancy | 72 | 63 | 69 |
| Festival demand | 175 | 107 | 143 |
| Inventory shortage | 71 | 47 | 64 |
| Reduced staff | 47 | 46 | 46 |
| Simultaneous orders | 159 | 108 | 140 |
| Checkout rush | 71 | 61 | 69 |
| Robots unavailable | 47 | 46 | 46 |
