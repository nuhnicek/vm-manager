# Lab411 roadmap

**Goal:** a school platform for networking and cybersecurity classes, in the spirit of
[CYLAB](https://cylab.edubox.cz/): students open their lab VMs in a browser with no local
client, teachers monitor and manage the class, and every action is logged.

Lab411 already covers the hard infrastructure parts CYLAB advertises (Proxmox VMs, browser
consoles, teacher panel). What it adds on top is the **networking and security** angle:
VLAN topologies wired per student, attacker/target CVE labs, and isolated lab networks.

The CYLAB public page lists three pillars; each maps to a phase below:

| CYLAB pillar | Lab411 phase |
|---|---|
| Web access, no local client | Phase 2 |
| Teacher panel: monitoring student activity | Phase 3 |
| Security: WAF + comprehensive activity logging | Phases 1 and 2 |

Phases 4 and 5 are where Lab411 goes beyond it: guided networking/security exercises with
automatic checking, and school integration.

Status legend: ✅ done · 🚧 in progress · ⬜ not started

---

## Phase 0: Hygiene (must happen first)

Both repositories are **public on GitHub**.

- ⬜ **Rotate the MongoDB admin password.** `internal/core/auth/login_test.go` in the backend
  repo contained the Mongo admin credentials for `10.0.10.51`. Removing them from the code does not
  remove them from git history; the password must be changed on the server. (Owner action.)
- ✅ Credentials and lab IPs removed from the backend test code.
- ✅ Backend tests run offline: tests that need Mongo/Redis/Proxmox read their connection from
  the environment and run only with `LAB411_INTEGRATION=1`, so `go test ./...` passes anywhere.
- ✅ CI on every pull request for both repos (vet, tests, typecheck, frontend build).
- ⬜ Merge the `fix/ui-usability-and-slim-frontend` branch of the client (UI fixes, slimmer bundle,
  redesign) and release it.

## Phase 1: Security baseline

Required before a school will put student accounts on it.

- ✅ Passwords hashed with bcrypt instead of unsalted SHA-256. Existing accounts upgrade
  transparently on their next login; no reset needed.
- ✅ Session tokens from a cryptographic random source (was `math/rand` + SHA-256).
- ✅ CORS restricted to an allowlist (`ALLOWED_ORIGINS`; the desktop app is always allowed) and the
  console WebSocket checks its origin.
- ✅ No hardcoded infrastructure: node SSH hosts come from `NODE_SSH_HOSTS` or the node pool, the
  advertised VNC host from `BACKEND_IP` or auto-detection.
- ✅ Login rate limiting: 5 failures lock an account for 15 min, 30 failures block an IP.
  `X-Forwarded-For` is only trusted from `TRUSTED_PROXIES`.
- ✅ Sessions: 1 h sliding idle timeout, 12 h maximum, server-side logout (`POST /auth/logout`).
- ⬜ "Log out all sessions" for a user, and automatically on password reset / account deletion
  (needs a per-user session index in Redis).
- ✅ **Audit log**: every login, VM action, network change, console session (with duration) and
  teacher action written to a Mongo `audit` collection with user, time, IP, target and result;
  secrets are never stored; kept `AUDIT_RETENTION_DAYS` (default 365). Viewer in the teacher
  panel ("Záznam aktivit") with user/category/failure filters.

## Phase 2: Web access (no client install)

Students open a URL; nothing to install. The React frontend already has HTTP code paths for
everything, so this is mostly packaging.

- ✅ Backend serves the built frontend (`FRONTEND_DIR`) on the same origin as the API; consoles
  work same-origin; the frontend runs in a plain browser (pop-out consoles open a browser window,
  desktop-only controls are hidden).
- ✅ Production deployment (`vm-manager-backend/deploy/`): Docker Compose with the server image,
  MongoDB, Redis and Caddy (automatic HTTPS, security headers incl. CSP, Coraza WAF with the
  OWASP CRS, DetectionOnly by default). Verified end to end; session tokens redacted from logs.
- ⬜ One frontend platform adapter: move the remaining `window.go` checks in `App.tsx` and the
  components behind `src/platform.ts` (started).
- ⬜ Decide the desktop app's future: keep as a thin wrapper around the web URL, or retire it.

## UI simplification (done)

The client was cut down to what students and teachers use daily: one machine table with a
⋯ menu, a 6-entry teacher sidebar (Stroje, Síťová mapa, Laboratoře, Třídy a studenti,
Šablony, Záznam aktivit), no stat tiles, UUIDs or duplicate headers. Projects were removed
from the UI (the API still has them).

## Phase 3: Classroom management

- ✅ Classes: teachers create classes, add or remove students, and deploy a lab to a whole class
  from the deploy dialog or the class page.
- ✅ Roster import: paste or upload a list or CSV (`email` or `email;password`, Excel/Bakaláři
  export with header). Missing accounts are created with generated passwords, shown once and
  downloadable as CSV; bad lines are reported. The roster is never written to the audit log.
- ✅ Scheduled labs: the deploy dialog takes the end of the lesson and when to delete the
  machines (day/week/month after). A server job stops labs at the end time and deletes them
  later; running labs show the end time and can be extended by 15 minutes. Recorded in the
  activity log as automatic actions.
- ⬜ Scheduled start (labs that start themselves before the lesson).
- ⬜ Live class dashboard: who is online, which VMs run, last console activity, per student.
- ⬜ Teacher can open (or watch read-only) any student's console to help.
- ⬜ Quotas per student/class: max VMs, RAM, running time.

## Phase 4: Networking and security exercises

The differentiator for networking and cybersecurity classes.

- ⬜ Lab assignments with instructions: markdown task panel shown beside the console,
  step by step, with hints.
- ⬜ Automatic checking: flag submission for CTF-style labs; live checks for networking labs
  (e.g. "PC1 can ping PC2", "VLAN 20 is isolated") run through the QEMU guest agent.
- ⬜ Scores and progress per student and class; export for grading.
- ⬜ Ready-made lab library: VLANs and trunking, routing, NAT/firewall, DHCP/DNS, Wi-Fi security,
  web exploitation (existing CVE catalog), forensics, red vs. blue team.
- ⬜ CTF / competition mode with a scoreboard and time limit.

## Phase 5: School integration

- ⬜ Sign in with Microsoft 365 / Google Workspace (most Czech schools use one of them).
- ⬜ Grade export (CSV, later an LMS such as Moodle).
- ⬜ Czech/English UI switch.

---

## Engineering debt to pay down along the way

- `App.tsx` (~1000 lines) and the large modals hold most state and inline styles; split into hooks
  and move styles into the stylesheet as screens are touched.
- Replace `as any` casts with types generated from the backend's OpenAPI spec.
- Frontend unit tests (vitest) for pure logic: filters, topology layout, IP parsing.
