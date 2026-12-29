# Campus Gate — System Audit & Improvement Plan

This document catalogs every flaw identified during the full repository audit across the vision/ANPR pipeline, streaming/ingestion layer, deployment/Docker setup, database/reconciliation/API logic, and frontend integration — paired with its most probable, concrete solution.

> **Legend**
> - **P0 Critical** — Breaks core scanning, deployment startup, or introduces severe security vulnerabilities.
> - **P1 High** — Causes wrong/dropped detections, duplicate scanning, memory leaks, or misleading live behavior.
> - **P2 Medium** — Degrades accuracy, observability, performance, or maintainability.
> - **P3 Low** — Hygiene, minor bugs, or developer-experience polish.

---

## Summary Table

| Category | Count | Key Focus |
| --- | :---: | --- |
| A. Vision & ANPR Pipeline | 14 | OCR engine routing, vote weighting, plate validation, GPU/resolution, model sharing |
| B. Deployment, Docker & Environment | 6 | Duplicate scanning containers, Nginx MJPEG buffering, EasyOCR cache, Render DB config |
| C. Ingestion & Streaming Pipeline | 7 | Video upload API, startup camera cleanup, cross-process WebSocket events, memory leak |
| D. Database, Reconciliation & API Logic | 14 | Auth bypasses, handoff ambiguity, fabricated analytics, async event-loop safety |
| E. Frontend & UI Integration | 8 | Laptop webcam upload, fake live preview, silent mock fallbacks, crop URL encoding |
| **Total** | **49** | |

---

## A. Vision & ANPR Pipeline (Core Scanning Flaws)

### 1. `[P0]` Unconditional `char_detector.pt` early-exit blocks EasyOCR
- **Location:** `backend/vision/tracker.py` (lines 221–243)
- **Flaw:** `yolo_succeeded = True` triggers whenever `char_detector.pt` returns **any 4+ characters**, with no confidence or format check. Low-confidence misreads like `'X92505'` (`0.30`) or `'KXXK'` (`0.38`) stop EasyOCR from ever running on that crop.
- **Most Probable Solution:** Keep `char_detector.pt` as the primary engine, but only short-circuit EasyOCR when the YOLO read satisfies `(is_valid and ocr_conf >= 0.65)` or `ocr_conf >= 0.80`. Otherwise run EasyOCR and select the better candidate by validity, length, and confidence.

### 2. `[P1]` Hardcoded 2:1 vote bias toward `char_detector.pt`
- **Location:** `backend/vision/ocr_reader.py` (lines 130–132)
- **Flaw:** `PlateReadingAggregator.add_reading()` applies `engine_bonus = 1.5` for `"YOLO"` vs `0.75` for `"EASYOCR"` regardless of actual OCR confidence or format validity. A weak YOLO misread can outvote a stronger EasyOCR read.
- **Most Probable Solution:** Replace the fixed 2× multiplier with a mild tie-breaker (e.g., `1.1` vs `1.0`) or zero bias, letting `confidence * quality_score * (2.0 if is_valid else 0.5)` drive consensus.

### 3. `[P0]` Invalid-format plates are silently discarded as `None`
- **Location:** `backend/ingestion/stream_worker.py` (lines 246–270)
- **Flaw:** Any plate where `IndianPlateNormalizer.validate_and_normalize()` returns `is_valid = False` (non-Indian plates, UK-style, partial, or AI-generated plates) is saved with `registration_number = None` and `identity_status = "HANDOFF_PENDING"`.
- **Most Probable Solution:** Add a configurable `ALLOW_UNVALIDATED_PLATES` env flag (or store raw OCR text in `registration_number` with `identity_status = "REVIEW_REQUIRED"` when `ocr_conf >= 0.60` and `len >= 5`) so non-standard or slightly misread plates remain visible for operator review instead of vanishing.

### 4. `[P1]` Inconsistent persistence rules between `stream_pool.py` and `stream_worker.py`
- **Location:** `backend/ingestion/stream_pool.py` (lines 557–563) vs `backend/ingestion/stream_worker.py` (lines 240–275)
- **Flaw:** `stream_pool.py` bypasses virtual entry-line crossing and saves *any* plate with `len >= 4` (even invalid format) using a hardcoded `72%` line and `30s` cooldown. `stream_worker.py` requires virtual entry-line crossing and `is_valid_format == True`.
- **Most Probable Solution:** Extract a single shared `persist_detection_result()` service used by both `stream_pool.py` and `stream_worker.py` with consistent deduplication, cooldown, and crossing/review rules.

### 5. `[P1]` Hardcoded fake metadata in live stream persistence
- **Location:** `backend/ingestion/stream_pool.py` (lines 610–618)
- **Flaw:** `_record_live_plate_detection()` always writes `local_track_id=1`, `direction="INBOUND"`, `crossing_status="CROSSED"`, and `crop_quality_score=0.80`, and never saves a plate crop image (`plate_crop_path` is unset).
- **Most Probable Solution:** Pass the real `track_id`, `direction`, `crossing_status`, `quality_score`, and best plate crop reference from `results["observations"]` into `_record_live_plate_detection()`, and persist crops through `crop_manager`.

### 6. `[P2]` Hardcoded `device="cpu"` in `stream_pool.py`
- **Location:** `backend/ingestion/stream_pool.py` (line 502)
- **Flaw:** Always runs YOLO inference on CPU even when a CUDA GPU is available (unlike `stream_worker.py`, which calls `_resolve_device()`).
- **Most Probable Solution:** Reuse `_resolve_device()` (checking `torch.cuda.is_available()` as well as OpenCV CUDA) in `stream_pool.py` and allow overriding via `VISION_DEVICE` env var (`cpu`, `cuda:0`, `mps`).

### 7. `[P1]` EasyOCR downloads models at runtime on first use
- **Location:** `backend/vision/ocr_reader.py` (lines 254–263)
- **Flaw:** On a fresh server/container without a cached `.easyocr/` directory, the first camera scan blocks while downloading CRAFT detection & recognition weights (~50s+ depending on network).
- **Most Probable Solution:** Pre-download EasyOCR weights during `docker build` in `backend/Dockerfile`, or mount a persistent Docker volume at `/app/.easyocr`.

### 8. `[P3]` `EasyOCRPlateEngine.preprocess_crop()` computes `thresh` and discards it
- **Location:** `backend/vision/ocr_reader.py` (lines 294–299)
- **Flaw:** Calls `cv2.adaptiveThreshold(...)` and assigns it to `thresh`, then returns `filtered` without using `thresh`.
- **Most Probable Solution:** Remove the unused `adaptiveThreshold` computation to save CPU, or use `thresh` as a secondary OCR retry representation when the grayscale read fails.

### 9. `[P1]` `char_detector.pt` struggles on unfamiliar / distorted / non-Indian fonts
- **Location:** `backend/vision/weights/char_detector.pt` (verified on `campusgate stream.mp4`)
- **Flaw:** `best.pt` detected 39 plates at `0.67–0.92` confidence, while `char_detector.pt` produced garbled reads (`'A885'`, `'X92505'`, `'X4MXXM'`, `'KXXK'`, `'L143X9R'`).
- **Most Probable Solution:** Fix the OCR fallback logic first (#1 & #2) so EasyOCR rescues unfamiliar fonts immediately. If accuracy on real **Indian** plates is still below target, fine-tune `char_detector.pt` specifically on real CCTV Indian plate crops (not `best.pt`, which already achieves ~85% mAP50).

### 10. `[P2]` `PlateReadingAggregator` never latches non-Indian plates
- **Location:** `backend/vision/ocr_reader.py` (lines 149–176)
- **Flaw:** `_check_latch_condition()` returns early if `not is_valid`. Valid non-Indian plates (e.g., `AB12CDE` in test videos) never latch as `[LOCKED]`, so OCR keeps re-running on every frame.
- **Most Probable Solution:** Add a secondary high-confidence quorum latch (e.g., 3 identical reads with average confidence `>= 0.75` and `len >= 6`) marked `is_valid=False, is_latched=True` for review without claiming Indian RTO validity.

### 11. `[P2]` Fixed `imgsz=640` heavily downscales 1080p/4K feeds
- **Location:** `backend/vision/tracker.py` (line 118), `backend/ingestion/stream_pool.py` (line 504)
- **Flaw:** Wide-angle 1920×1080 or 4K camera frames shrink distant plates to only a few pixels wide at `imgsz=640`.
- **Most Probable Solution:** Make `imgsz` configurable via `DETECTION_IMGSZ` env var (default `640` on CPU, `960` or `1280` on GPU/high-res gate cameras).

### 12. `[P1]` NumPy array-to-tuple equality bug on `tracker.entry_line.p2`
- **Location:** `backend/ingestion/stream_pool.py` (lines 533–535)
- **Flaw:** `tracker.entry_line.p2 == (640, 360)` compares a `numpy.ndarray` to a Python tuple, which returns an array of booleans and can raise `ValueError: The truth value of an array with more than one element is ambiguous`.
- **Most Probable Solution:** Replace with `tuple(tracker.entry_line.p2) == (640, 360)` or track a simple boolean flag `tracker_line_calibrated`.

### 13. `[P2]` `MotionPreFilter` misses `plate_tracks` and has unused variables
- **Location:** `backend/ingestion/motion_filter.py` (line 46), `backend/ingestion/stream_worker.py` (line 122)
- **Flaw:** `has_active_tracks` only checks `bool(self.tracker.tracks)` and ignores `self.tracker.plate_tracks`, so stationary standalone plates can be skipped. `h, w = frame.shape[:2]` is unused.
- **Most Probable Solution:** Change `has_active_tracks` to `bool(self.tracker.tracks or self.tracker.plate_tracks)` and remove the unused `h, w` unpack.

### 14. `[P1]` Duplicated YOLO model weights loaded per camera
- **Location:** `backend/vision/tracker.py` (line 130)
- **Flaw:** Every camera creates its own `YOLO(best.pt)` instance in RAM/CPU (and `char_detector.pt` is ~207.6 MB), scaling memory linearly with camera count.
- **Most Probable Solution:** Share a singleton thread-safe detector (`best.pt`) and character recognizer (`char_detector.pt`) across cameras (guarding `.predict()` calls with a lock or using a batched inference worker queue), keeping only per-camera tracking state separate.

---

## B. Deployment, Docker & Environment

### 15. `[P0]` Duplicate RTSP scanning in `docker-compose.prod.yml`
- **Location:** `docker-compose.prod.yml` (lines 50–115)
- **Flaw:** Runs both `campusgate-backend` (`main.py`) and `campusgate-vision-worker` (`multi_runner.py`). Both open the same RTSP cameras and run YOLO + OCR concurrently, doubling CPU/RAM load and risking duplicate DB writes.
- **Most Probable Solution:** Add an env flag `ENABLE_IN_PROCESS_ANPR` (default `true` for single-service deploys, set to `false` on `backend` in `docker-compose.prod.yml`) so only `vision-worker` runs ANPR when deployed with Compose.

### 16. `[P1]` Nginx missing `proxy_buffering off;` for MJPEG streams
- **Location:** `frontend/nginx.conf` (lines 25–31)
- **Flaw:** Default Nginx buffering stalls or severely lags `multipart/x-mixed-replace` MJPEG video responses on `/api/cameras/{id}/stream`.
- **Most Probable Solution:** Add a dedicated Nginx location block for `~ ^/api/cameras/.+/stream$` with `proxy_buffering off;`, `proxy_cache off;`, and `proxy_read_timeout 3600s;`.

### 17. `[P2]` EasyOCR model cache is not persisted in a Docker volume
- **Location:** `docker-compose.prod.yml` (lines 76–77)
- **Flaw:** Container rebuilds/recreates lose downloaded EasyOCR weights, forcing repeated runtime downloads.
- **Most Probable Solution:** Mount a named volume (e.g., `campusgate_easyocr_cache:/app/.easyocr`) on both `backend` and `vision-worker`, and/or bake weights into the image (#7).

### 18. `[P2]` `backend/Dockerfile` copies `ml_training/` into runtime image
- **Location:** `backend/Dockerfile` (line 36)
- **Flaw:** Copies the entire `ml_training/` directory (training runs, images, backup weights) into production containers even though only `backend/vision/weights/` is needed at runtime.
- **Most Probable Solution:** Remove `COPY ml_training/ /app/ml_training/` from `backend/Dockerfile` (and add `ml_training/runs/` and `test_videos/` to `.dockerignore`).

### 19. `[P0]` `render.yaml` conflicts with production SQLite guard & requirements drift
- **Location:** `render.yaml`, `requirements.txt`, `requirements.prod.txt`, `backend/core/database.py` (lines 36–41)
- **Flaw:** `render.yaml` sets `ENVIRONMENT=production` and `FALLBACK_SQLITE_URL` without a PostgreSQL `DATABASE_URL`, yet `database.py` refuses SQLite fallback in production and raises on startup. `requirements.txt` and `requirements.prod.txt` also drift (missing `pytest` for CI; `scipy` was previously missing from `requirements.txt` — already fixed).
- **Most Probable Solution:** Provision a PostgreSQL database and wire `DATABASE_URL` in `render.yaml` (or explicitly allow SQLite via an opt-in flag for single-node demos). Consolidate dependencies into a single `requirements.txt` referenced by both `Dockerfile` and `render.yaml`, plus a `requirements-dev.txt` for `pytest`.

### 20. `[P3]` Machine-specific absolute path in `pyrefly.toml`
- **Location:** `pyrefly.toml`
- **Flaw:** Hardcodes `D:/Project Work/Conda/envs/venv/...`, which will fail for other developers if committed.
- **Most Probable Solution:** Add `pyrefly.toml` to `.gitignore` or commit a relative `.venv` template (`pyrefly.toml.example`).

---

## C. Ingestion & Streaming Pipeline

### 21. `[P1]` No video file upload endpoint in the backend
- **Location:** `backend/api/cameras.py`
- **Flaw:** Users cannot upload a recorded `.mp4`/`.avi` file to the server for scanning; `file://` URLs are rejected by `validate_stream_source_security()`.
- **Most Probable Solution:** Add `POST /api/vision/scan-video` (authenticated operator endpoint) that validates extension/size, saves to a temp file, runs `CameraVisionTracker` frame-by-frame (never racing with MJPEG), returns detected plates + annotated preview URL, and deletes the temp file afterward.

### 22. `[P2]` Local SQLite DB ambiguity & unconfigured stream URLs
- **Location:** `campusgate.db` and `backend/campusgate.db`
- **Flaw:** Depending on working directory (`sqlite:///./campusgate.db`), the app opens two different SQLite files; all 4 cameras in `campusgate.db` have `stream_url = None`, and `backend/campusgate.db` is empty.
- **Most Probable Solution:** Resolve the fallback SQLite path relative to `settings.BASE_DIR` (`sqlite:///{settings.BASE_DIR / 'campusgate.db'}`), remove the stale `backend/campusgate.db`, and seed realistic placeholder instructions when `stream_url` is empty.

### 23. `[P1]` `cleanup_preexisting_test_cameras()` wipes user cameras on restart
- **Location:** `backend/api/cameras.py` (lines 455–465), `backend/main.py` (line 101)
- **Flaw:** Deletes any camera whose ID matches `PREEXISTING_TEST_CAMERA_IDS` (`gate-cam-1`, `gate-cam-2`, `corridor-cam-1`, `parking-cam-1`, `CAM-GATE-01`, etc.) **and all its entries/observations** on every server startup.
- **Most Probable Solution:** Run cleanup only once (or only when `stream_url IS NULL` and `CLEANUP_DEMO_CAMERAS=true`), never unconditionally deleting active cameras that have a configured `stream_url`.

### 24. `[P2]` MJPEG stream loop has no disconnect/shutdown check & re-encodes per client
- **Location:** `backend/api/cameras.py` (lines 263–273)
- **Flaw:** Runs an unbounded `while True:` loop sleeping `50ms`, re-encoding JPEG independently for every connected browser tab.
- **Most Probable Solution:** Convert to an async generator checking `await request.is_disconnected()`, and cache the most recently encoded JPEG bytes once per frame inside `CameraStreamPool` so all viewers share the encoded buffer.

### 25. `[P1]` `vision-worker` does not push real-time WebSocket events
- **Location:** `backend/ingestion/multi_runner.py` (lines 27–31)
- **Flaw:** `StreamIngestionWorker` is instantiated with `event_callback=None` in a separate OS process, so detections logged by `vision-worker` never reach `ws_manager` in the FastAPI process.
- **Most Probable Solution:** Publish `ENTRY_EVENT` JSON payloads from `vision-worker` to a Redis Pub/Sub channel (e.g., `campusgate:events`), and subscribe to that channel inside `backend/main.py` lifespan to broadcast via `ws_manager`.

### 26. `[P1]` Unbounded memory leak in `crop_manager._best_scores` & isolated fallback cache
- **Location:** `backend/ingestion/crop_manager.py` (lines 104–118)
- **Flaw:** Evicting old keys from `_in_memory_cache` never removes them from `_best_scores`, so `_best_scores` grows forever. Also, when Redis is unavailable, in-memory crops stored by `vision-worker` cannot be served by `backend`.
- **Most Probable Solution:** Pop evicted keys from both `_in_memory_cache` and `_best_scores` (use `OrderedDict` / LRU). In production multi-container mode, require Redis for shared ephemeral crop storage.

### 27. `[P2]` SSRF validation does not check resolved DNS IP addresses
- **Location:** `backend/ingestion/stream_pool.py` (lines 75–85)
- **Flaw:** Only blocks literal `169.254.*` and known metadata hostnames; a hostname that resolves to a metadata/internal IP bypasses the string check.
- **Most Probable Solution:** Resolve the hostname with `socket.getaddrinfo()` before connecting and reject results in `169.254.0.0/16` (and optionally private ranges unless allowlisted via env var for Tailscale/LAN).

---

## D. Database, Reconciliation & API Logic

### 28. `[P1]` Cross-camera handoff picks `candidates[0]` arbitrarily when multiple pending handoffs exist
- **Location:** `backend/reconciliation/engine.py` (lines 90–100)
- **Flaw:** Only flags `AMBIGUOUS` when `not plate_reading`. If two pending handoffs overlap in time and a downstream plate is read, it blindly attaches the plate to the first row (`candidates[0]`).
- **Most Probable Solution:** When `len(candidates) > 1`, score candidates by time delta / plate similarity / vehicle metadata; if more than one remains plausible, mark them `AMBIGUOUS` / `REVIEW_REQUIRED` instead of guessing.

### 29. `[P2]` Analytics `egress` count is fabricated from entry confirmation time
- **Location:** `backend/api/entries.py` (lines 194–216)
- **Flaw:** For `LAST 7 DAYS` and `MONTHLY`, any entry with `entry_confirmed_at` is counted as an `egress` (exit), even though `entry_confirmed_at` is the entry confirmation timestamp.
- **Most Probable Solution:** Count actual `direction == "OUTBOUND"` / `EXIT` camera observations as `egress` (or add an `exited_at` column on `VehicleEntryEvent`) and display `0` until real exit events exist.

### 30. `[P2]` Analytics `avg_transit_sec` uses half the travel window instead of actual transit time
- **Location:** `backend/api/entries.py` (lines 254–265)
- **Flaw:** Computes `(h.window_end - h.window_start) * 0.5` instead of the real time difference between the source and downstream observations.
- **Most Probable Solution:** Join `source_observation_id` and `matched_observation_id` on `VehicleObservation` and average `(matched.captured_at - source.captured_at).total_seconds()`.

### 31. `[P1]` Ownership filtering matches on `owner_name` string instead of user ID/email
- **Location:** `backend/api/entries.py` (lines 46–52), `backend/api/authorized.py` (lines 39–43)
- **Flaw:** Two users with the same display name can see each other's vehicles and entry logs.
- **Most Probable Solution:** Add an `owner_email` (or `owner_user_id` FK to `users.id`) column on `AuthorizedVehicle` and filter by authenticated `email` / `user_id`.

### 32. `[P2]` User IDs generated using salted Python `hash()`
- **Location:** `backend/core/auth.py` (lines 148, 183)
- **Flaw:** `hash(clean_email)` is randomized on every process restart, producing non-deterministic fallback user IDs and collision risk mod `1000000`.
- **Most Probable Solution:** Use deterministic `hashlib.sha256(clean_email.encode()).hexdigest()[:12]` (or `uuid.uuid4()` for new DB rows).

### 33. `[P0]` `POST /api/auth/login` issues admin/guard JWTs without password verification
- **Location:** `backend/api/auth.py` (lines 334–357)
- **Flaw:** Anyone can call `/api/auth/login` with `{"email": "any@user.com", "role": "admin"}` or a contributor email and obtain a valid signed JWT even in production.
- **Most Probable Solution:** Restrict `/api/auth/login` strictly to `ENVIRONMENT == "development"` (return `404`/`403` in production), or implement proper bcrypt/argon2 password hashing with DB-stored credentials.

### 34. `[P0]` `POST /api/auth/oauth/google` allows mock login in production
- **Location:** `backend/api/auth.py` (lines 288–303)
- **Flaw:** Omitting `credential` or passing any string starting with `"mock-"` skips Google token verification and issues a superadmin/user JWT even when `ENVIRONMENT=production`.
- **Most Probable Solution:** In production, reject missing or `"mock-"` credentials with HTTP `401` and require a verified Google ID token.

### 35. `[P0]` Hardcoded fallback `JWT_SECRET_KEY`
- **Location:** `backend/core/config.py` (line 51), `docker-compose.prod.yml` (line 70)
- **Flaw:** Defaults to `"campusgate_super_secret_jwt_key_2026_ai"` if unset, and also accepts it as `x_vision_secret`.
- **Most Probable Solution:** Fail fast at startup if `ENVIRONMENT == "production"` and `JWT_SECRET_KEY` is missing or matches the default. Use a separate `VISION_INGEST_SECRET` env var for edge workers.

### 36. `[P0]` `POST /api/authorized` permits unauthenticated whitelist writes in production
- **Location:** `backend/api/authorized.py` (lines 48–80)
- **Flaw:** Uses `get_optional_current_user` and never checks for `None`, allowing unauthenticated callers to add authorized vehicles.
- **Most Probable Solution:** Switch the dependency to `get_current_user` (and require operator role if registering vehicles for someone else).

### 37. `[P1]` Camera frame, MJPEG stream, and detections endpoints have no auth
- **Location:** `backend/api/cameras.py` (lines 220–273)
- **Flaw:** Any unauthenticated user can access live surveillance video (`/frame`, `/stream`) and plate detections (`/detections`).
- **Most Probable Solution:** Require authentication (or short-lived signed stream token query param for `<img>` tags, since browsers cannot attach `Authorization` headers to `<img src="...">` directly).

### 38. `[P0]` `verify_google_id_token()` does not verify token audience (`aud`)
- **Location:** `backend/core/auth.py` (lines 48–71)
- **Flaw:** Accepts any valid Google ID token regardless of which OAuth client ID it was issued for.
- **Most Probable Solution:** Check `payload.get("aud") == settings.GOOGLE_CLIENT_ID` (and `payload.get("email_verified")`) whenever `GOOGLE_CLIENT_ID` is configured, rejecting mismatches with `401`.

### 39. `[P2]` `POST /api/vision/simulate` fakes `AUTHORIZED` for unregistered plates
- **Location:** `backend/api/vision.py` (lines 224–250)
- **Flaw:** Auto-provisions `gate-cam-1` (which gets deleted on restart per #23) and evaluates `"AUTHORIZED" if auth else ("NOT_MATCHED" if clean_plate.endswith("9999") else "AUTHORIZED")`.
- **Most Probable Solution:** Set `authorization_state = "AUTHORIZED" if auth else "NOT_MATCHED"` consistently, and avoid auto-creating cameras with IDs in `PREEXISTING_TEST_CAMERA_IDS`.

### 40. `[P3]` Deprecated FastAPI `on_event("startup"/"shutdown")` hooks
- **Location:** `backend/main.py` (lines 91–115)
- **Flaw:** Uses legacy `@app.on_event(...)` decorators instead of the modern `lifespan` async context manager.
- **Most Probable Solution:** Migrate startup and shutdown logic to an `@asynccontextmanager async def lifespan(app: FastAPI):` handler passed to `FastAPI(lifespan=lifespan)`.

### 41. `[P2]` `HandoffSweeper.sweep_once()` executes sync DB I/O on the asyncio loop
- **Location:** `backend/reconciliation/sweeper.py` (lines 25–31)
- **Flaw:** Blocking SQLAlchemy queries run directly on the FastAPI event loop every 60s.
- **Most Probable Solution:** Execute `await asyncio.to_thread(self.sweep_once)` inside `_sweep_loop()`.

---

## E. Frontend & UI Integration

### 42. `[P1]` "Test Laptop Cam" never sends frames to the backend
- **Location:** `frontend/src/components/LiveMonitoringView.jsx` (lines 66–78)
- **Flaw:** Only renders `getUserMedia()` locally in a `<video>` element; no frames are sent to the backend for YOLO/OCR scanning.
- **Most Probable Solution:** Capture periodic snapshots via an offscreen `<canvas>` (`toBlob('image/jpeg')`) and POST them to a backend frame-scan endpoint (e.g., `POST /api/vision/scan-frame`), then render returned bounding boxes & plate text as an overlay.

### 43. `[P2]` `AddCameraModal` displays a fake `"REC ● LIVE"` animated preview before verifying the stream
- **Location:** `frontend/src/components/AddCameraModal.jsx` (lines 69–176)
- **Flaw:** Renders a synthetic moving-box canvas labeled `"REC ● LIVE"` and `"SYNC OK (1.4ms)"` once form fields are non-empty, even if the RTSP URL is invalid or unreachable.
- **Most Probable Solution:** Replace the fake canvas with an explicit `"Click Test Feed to verify stream"` placeholder and only show live preview / `"FEED VERIFIED"` once `testCameraConnection()` returns `success: true`.

### 44. `[P2]` `LiveMonitoringView` polls `/detections` every 1.5s for every camera (even offline ones)
- **Location:** `frontend/src/components/LiveMonitoringView.jsx` (lines 34–60)
- **Flaw:** Fires continuous polling requests for all cameras regardless of online state or tab visibility.
- **Most Probable Solution:** Pause polling when `document.hidden` is true, skip inactive cameras, and/or switch live detections to WebSocket push events (`DETECTION_UPDATE`).

### 45. `[P1]` Hardcoded mock fallback data in `api.js` masks real backend outages
- **Location:** `frontend/src/services/api.js` (lines 502–517, 851–862)
- **Flaw:** Returns fake `total_entries: 142` summary counts and a fake `mock-jwt-token-campusgate` login when the backend fails or is unreachable, hiding real errors.
- **Most Probable Solution:** Return explicit error states (e.g., `{ error, offline: true }`) and show an offline/error banner in the UI instead of fake numbers or fake auth tokens.

### 46. `[P2]` `getEntries()` / `getAuthorizedVehicles()` swallow errors and inject placeholder vehicle metadata
- **Location:** `frontend/src/services/api.js` (lines 574–607)
- **Flaw:** Silently returns `[]` on failure and hardcodes `make_model: 'Campus Vehicle'`, `color: 'White'`, and `owner_name: 'Registered Member'`.
- **Most Probable Solution:** Join/return real `owner_name`, `vehicle_type`, and `plate_crop_path` from the backend API response and surface empty/unknown values honestly (`'Unregistered'`, `null`).

### 47. `[P2]` Hardcoded `simulatedHandoff` array in `LiveMonitoringView.jsx`
- **Location:** `frontend/src/components/LiveMonitoringView.jsx` (lines 118–138)
- **Flaw:** Topology & tracking section displays static mock handoffs (`ho-881`, `ho-882`) instead of real DB handoff records.
- **Most Probable Solution:** Add `GET /api/entries/handoffs` on the backend and fetch live `HandoffEvent` records in `LiveMonitoringView.jsx`.

### 48. `[P3]` Hardcoded metrics in `/api/auth/me/stats`
- **Location:** `backend/api/auth.py` (lines 540–570)
- **Flaw:** Hardcodes `clearance_ms: 180`, `on_time_ingress_rate: "100%"`, and `peak_travel_window: "08:30 AM - 09:15 AM"`.
- **Most Probable Solution:** Compute `peak_travel_window` from `hourly_distribution` and return `null` / `"N/A"` for latency and SLA metrics until real timestamps are recorded.

### 49. `[P1]` `plate_crop_path` URL encoding mismatch in `api.js`
- **Location:** `frontend/src/services/api.js` (line 604)
- **Flaw:** Uses `encodeURIComponent(e.plate_crop_path)` which turns `static/crops/foo.jpg` into `static%2Fcrops%2Ffoo.jpg`, breaking path resolution on some proxies/servers, and live-scanned entries don't populate `plate_crop_path` anyway (#5).
- **Most Probable Solution:** Encode only each path segment (`e.plate_crop_path.split('/').map(encodeURIComponent).join('/')`) and ensure the backend includes `plate_crop_path` on `EntryEventResponse`.

---

## Already Fixed in Current Working Tree
- Added `scipy>=1.10.0` to `requirements.txt` (was missing for `spatio_temporal_matcher.py`).
- Added explicit FFmpeg timeouts, TCP transport, and auto-reconnect to `ThreadedRTSPGrabber` in `backend/ingestion/grabber.py`.
- Added FPS-paced looping and thread-safe `read_latest()` caching to `DirectFrameGrabber` so video files/HTTP `.mp4` URLs don't race or blast to EOF.
- Removed the 25s idle auto-stop and enabled `WARNING`/`ERROR` logging + `/detections` error reporting in `backend/ingestion/stream_pool.py` and `backend/vision/tracker.py`.
- Guarded `None` comparison in `backend/api/cameras.py` (`update_topology`) and configured `pyrefly.toml`.

## Recommended Fix Order (Highest Impact First)
1. **Immediate scanning accuracy:** Fix #1 (`char_detector.pt` early-exit), #2 (2:1 vote bias), #3 (unvalidated plate handling), and #12 (`entry_line.p2` NumPy comparison).
2. **Production stability:** Fix #15 (duplicate Docker scanning flag), #16 (Nginx MJPEG buffering), #19 (Render DB/requirements alignment), #23 (startup demo-camera wipe), and #25 (Redis Pub/Sub WebSocket bridge).
3. **Security blockers before public launch:** Fix #33, #34, #35, #36, #37, and #38.
4. **Performance & polish:** Fix #14 (shared model instances), #21 (video upload endpoint), #26 (`_best_scores` memory leak), and #42–#49 (frontend real data & crop URLs).

