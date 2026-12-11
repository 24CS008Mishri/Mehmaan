# MEHMAAN CORE Phase 0.5

CORE is disabled. The changes and evidence below are for the Neon development branch and the Windows checkout.

## Neon after the transfer

Both configured connections still resolve to the independently confirmed development endpoint pair and database `neondb`. The direct and pooled checks observed PostgreSQL 18.7 and verified client TLS 1.3. Both endpoints matched the Phase 0 table and column inventory across all 16 tables. Version `0001_core_foundation.sql` has the expected SHA-256 `4a2ec97025e40b2d2c2e551a751edd3b24af7a16c20c6e27398d450062c008ca`. No migration was pending. Endpoint identity is based on the previous dashboard confirmation and matching configured endpoints. If that identity changes, confirm the new direct development hostname in Neon before running a write command.

## SQLite data disposition

The source and Phase 0 backup both passed `PRAGMA integrity_check`. The fresh consistent backup at `.mehmaan/backups/phase05-3tjrhmx1/pal.sqlite` also passed. Inspection used the read-only SQLite connection. The expected key types and JSON envelopes matched the PAL persistence format.

| Table scope | SQLite | Neon before and after |
| --- | ---: | ---: |
| `pal_state` mapped to `public.mehmaan_pal_state` | 1 | 2 |
| `mehmaan_demo` mapped to `public.mehmaan_demo` | 28 | 0 |

- The sole SQLite PAL state row is ID 1, a legacy demo document. Its payload differs from Neon ID 1 and contains historical demo orders, billing attempts, and old sessions. It was excluded. SQLite has no ID 2 authenticated hotel row.
- The 28 browser-scoped demo rows were excluded. Their keys are derived from old browser cookies, and their authentication state cannot be safely ported. The audit counted 33 expired sessions across the source. No source data was categorized as real hotel activity or written to the CORE tables.
- The dry run found zero eligible rows, one ID conflict, and no exact payload matches. Neon PAL rows were preserved. A redacted operational export of the legacy demo is a separate decision and does not require replacing the existing Neon demo.

```powershell
npm.cmd run db:migrate-sqlite -- --dry-run --source .mehmaan/pal.sqlite --development-host <verified-direct-host>
```

Dry run is the default. The tool compares SHA-256 checksums, verifies schemas and validates payload envelopes. It blocks browser scopes, the legacy demo slot, existing conflicting hotel state and hotel snapshots containing private or unsupported operational fields. An explicitly approved apply creates and checks a consistent source backup, inserts only an absent eligible hotel row inside a transaction, and verifies the new row and all prior destination hashes before commit. A failure automatically rolls back. For a post-commit reversal, use the insert receipt to identify rows absent before import, verify their hashes and subsequent use, and obtain approval before deleting those specific rows. Existing Neon rows are never overwritten by this utility.

## Runtime security

`mehmaan_core_runtime` is a development login without superuser, role creation, database creation, RLS bypass, or privileged membership. It owns no CORE tables or schemas and cannot create persistent database objects. Its CORE grants allow event and outbox reads/inserts, updates only to outbox processing fields, and governance audit inserts. The other CORE tables remain inaccessible to this role. PAL tables and migration history have no runtime grants. The verified login uses the pooled TLS endpoint. The direct owner connection remains reserved for provisioning and migrations. [Neon database roles](https://neon.com/docs/manage/roles)

Provisioning verified same-scope access, denied cross-scope reads and writes, denied writes with missing scope, and checked that transaction-local scope settings were gone after pooled reuse. All probes used temporary test data within rolled-back transactions.

The generated runtime credential is stored under `.mehmaan/core-development/runtime.env` with a restricted Windows ACL. Load it into the server-only `MEHMAAN_CORE_DATABASE_URL` when integrating a future service. No credential was added to `.env.local`. The application wrapper derives scope after validating the PAL session, restricts access to staff, and keeps both scope settings transaction-local. Guest requests require separate stay-level authorization and an explicit guest data policy before access can be delegated.

## Artifact storage

The configured root is `brain/artifacts`. The Windows root ACL was restricted to the current account, with its entries inherited by the task directories. The standard directories and Git/Docker exclusions are in place.

The key contract is `<task>/<model-uuid>/v<positive-integer>/artifact.bin`. Bytes are published atomically with an exclusive hard link from a temporary file on the same filesystem. Identical retries are accepted. Different bytes under the same key are rejected. Reads compare the stored registry checksum with lowercase SHA-256 of the raw bytes. A disposable fixture was verified by a fresh Node process and by Python using `hashlib.sha256`. Python can publish through `os.link`. For hosted training, a future object adapter can use conditional creation, immutable versioned keys, and checksum verification. No cloud service or trained model was created.

## Robot replay investigation

The public replay reads recorded Gazebo samples from `delivery-replay.json` using the Three.js viewer. This path does not initialize MuJoCo or a simulation worker. The previous Windows probe showed a WebGL2 context and a mounted canvas with an empty pose.

When entering replay from the exterior, the child effect could submit the first sample before the parent’s passive view selection. `showSample` returns while the exterior has no active floor. The viewer now selects the floor in a layout effect before publishing replay samples, while preserving the camera when toggling replay on the same floor. The recorded poses, playback timing and renderer checks remain in place. The ROS packages and launcher were outside the change.

## Verification evidence

- All 148 existing PAL tests and nine CORE tests passed. The CORE integration suite used disposable loopback PostgreSQL and verified an eligible import, idempotent rerun, conflicting row preservation, and scope cleanup on both successful and failed pooled transactions.
- Type checking and the production build passed. ESLint passed with the Git-ignored local `.github/modernize/.runtime` tooling directory excluded.
- `verify:core` passed against the built app on Neon development with SQLite unavailable. Against a disposable database, it also confirmed session persistence across two Next.js processes and isolation of a fresh demo session.
- The main PAL browser verifier passed guest ordering, billing, role isolation, and recorded Fleet playback. The authenticated Worker verification passed invitations, mocked email, checkout, preview access and request claims.
- The dedicated Windows preview verifier passed exterior-to-replay transition into the first recorded pose, desktop and mobile floor labels, replay on the same rotated canvas, pause, collection pose, follow camera, seek to the dock, and return to the cutaway. It observed zero PAL requests and zero page errors. The recorded replay required no Linux or live ROS verification.

The 29 SQLite demo documents are preserved locally. A redacted legacy demo export still requires a separate decision. The development role credentials and local artifact storage are ready for an authorized future CORE integration, with the feature flag still disabled.
