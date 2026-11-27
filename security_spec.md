# Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default Deny**: Any unmatched path in Firestore is strictly denied (`allow read, write: if false`).
2. **Verified Identity**: All reads and writes require `request.auth != null` and `request.auth.token.email_verified == true`.
3. **Master Gate Relational Integrity**:
   - Legacy per-user history in `/users/{userId}/history_30s/{recordId}` or `/users/{userId}/history_1m/{recordId}` requires `/users/{userId}` to exist with `ownerId == request.auth.uid`.
   - Shared global history in `/shared_workspaces/{workspaceId}/history_30s/{recordId}` or `/shared_workspaces/{workspaceId}/history_1m/{recordId}` requires `workspaceId == 'global'` AND the parent `/shared_workspaces/global` document to exist with `visibility == 'shared'`.
4. **Strict Immutability (Permanent History)**: Completed history documents in all `history_30s` and `history_1m` collections are append-only (`allow update: if false; allow delete: if false;`). No user can edit outcomes or clear history.
5. **Timeframe Binding**: Documents in `history_30s` must have `timeframe == '30S'`; documents in `history_1m` must have `timeframe == '1M'`.
6. **Zero Shadow Fields, Zero PII & Bounded Sizes**: Every document enforces exact `keys().hasAll(...)` and `keys().hasOnly(...)`, strict types, numeric bounds (`0..9` for digits), regex guards, and `.size()` limits on every string. Shared records contain zero PII (`email`, `phone`, etc. are forbidden).
7. **Temporal & Author Integrity**: `createdAt` must equal `request.time` on creation, and `createdBy` (shared) / `ownerId` (legacy) must strictly equal `request.auth.uid`.
8. **Secure List Queries**:
   - Legacy `/users/{userId}/history_*` `allow list` enforces `existing().ownerId == request.auth.uid`.
   - Shared `/shared_workspaces/{workspaceId}/history_*` and `/shared_workspaces/{workspaceId}/live_signals_*` `allow list` enforce `workspaceId == 'global' && existing().visibility == 'shared'` without any `get()` or `exists()` calls inside `allow list`.
9. **First-Writer-Wins Live Signal Immutability**: Active period live signals in `live_signals_30s` and `live_signals_1m` are strictly append-only (`allow update: if false; allow delete: if false;`), so the first device locking a period's canonical Auto-Pilot signal cannot be overwritten by lagging devices or tampered with.

## 2. The "Dirty Dozen" Attack Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated Read/Write**: `auth = null` attempting to read or create `/shared_workspaces/global/history_30s/r1` or `/shared_workspaces/global/live_signals_30s/s1`.
2. **Unverified Email Spoof**: Authenticated user with `email_verified: false` attempting to create `/shared_workspaces/global` or read shared history/live signals.
3. **Author Identity Spoofing on Create**: User `u1` creating `/shared_workspaces/global/history_30s/r1` or `/shared_workspaces/global/live_signals_30s/s1` with `createdBy: "u2"`.
4. **Rogue Workspace Injection**: User `u1` attempting to create `/shared_workspaces/evil_room` (`workspaceId != 'global'`).
5. **Orphaned Subcollection Write**: User `u1` creating `/shared_workspaces/global/history_30s/r1` or `/shared_workspaces/global/live_signals_30s/s1` before `/shared_workspaces/global` exists.
6. **Shadow / Ghost Field & PII Injection**: Valid shared record or live signal payload plus unexpected field `email: "leak@test.com"` or `isAdmin: true`.
7. **History & Live Signal Tampering (Update)**: Any verified user attempting to `update` `status` on history or overwrite `bs`/`mainNum` on an existing locked live signal doc.
8. **History & Live Signal Clearing (Delete)**: Any verified user attempting to `delete` an existing shared history or live signal doc.
9. **Resource Poisoning (Oversized ID)**: Document ID exceeding 128 chars or containing invalid characters (`../bad$id`).
10. **Value Poisoning (Out-of-Bounds Digit / Visibility Spoof)**: `mainNum: 99`, `violetDigit: 3`, `period: "abc"`, `visibility: "private"`, or oversized strings.
11. **Timestamp Forgery**: Providing a client timestamp instead of `serverTimestamp()` (`createdAt != request.time`).
12. **Timeframe Mismatch**: Writing `timeframe: "1M"` into `/shared_workspaces/global/history_30s/{recordId}` or `/shared_workspaces/global/live_signals_30s/{signalId}`.
