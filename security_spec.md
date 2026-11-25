# Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default Deny**: Any unmatched path in Firestore is strictly denied (`allow read, write: if false`).
2. **Verified Identity**: All reads and writes require `request.auth != null` and `request.auth.token.email_verified == true`.
3. **Master Gate Relational Integrity**: A permanent history record in `/users/{userId}/history_30s/{recordId}` or `/users/{userId}/history_1m/{recordId}` can ONLY be created when the parent `/users/{userId}` document exists and its `ownerId == request.auth.uid`.
4. **Strict Immutability (Permanent History)**: Completed history documents in `history_30s` and `history_1m` are append-only (`allow update: if false; allow delete: if false;`). No client can alter outcomes or clear history.
5. **Timeframe Binding**: Documents in `history_30s` must have `timeframe == '30S'`; documents in `history_1m` must have `timeframe == '1M'`.
6. **Zero Shadow Fields & Bounded Sizes**: Every document enforces exact `keys().hasAll(...)` and `keys().hasOnly(...)`, strict types, numeric bounds (`0..9` for digits), regex guards, and `.size()` limits on every string.
7. **Temporal Integrity**: `createdAt` must equal `request.time` on creation.
8. **Secure List Queries**: `allow list` strictly enforces `resource.data.ownerId == request.auth.uid` without `get()` or `exists()` lookups.

## 2. The "Dirty Dozen" Attack Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated Read/Write**: `auth = null` attempting to read or create `/users/u1/history_30s/r1`.
2. **Unverified Email Spoof**: Authenticated user with `email_verified: false` attempting to create `/users/u1`.
3. **Identity Spoofing on Create**: User `u1` creating `/users/u1/history_30s/r1` with `ownerId: "u2"`.
4. **Cross-Tenant Path Access**: User `u1` attempting to read/write `/users/u2/history_30s/r1`.
5. **Orphaned Subcollection Write**: User `u1` creating `/users/u1/history_30s/r1` before `/users/u1` exists.
6. **Shadow / Ghost Field Injection**: Valid record payload plus unexpected field `isAdmin: true`.
7. **History Tampering (Update)**: Owner `u1` attempting to `update` `status` from `LOSS` to `WIN` on an existing history doc.
8. **History Clearing (Delete)**: Owner `u1` attempting to `delete` an existing history doc in `history_30s` or `history_1m`.
9. **Resource Poisoning (Oversized ID)**: Document ID exceeding 128 chars or containing invalid characters (`../bad$id`).
10. **Value Poisoning (Out-of-Bounds Digit / String)**: `mainNum: 99`, `period: "abc"`, or `shortP` > 16 chars.
11. **Timestamp Forgery**: Providing a client timestamp instead of `serverTimestamp()` (`createdAt != request.time`).
12. **Timeframe Mismatch**: Writing `timeframe: "1M"` into `/users/u1/history_30s/{recordId}`.
