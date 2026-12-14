# Security Specification — Federal Civic Registry (Firestore Rules TDD)

## 1. Core Data Invariants
1. **Master Gate Membership**: No document inside any subcollection under `/registries/{registryId}` can be read or written unless the authenticated, email-verified user is a registered member in `/registries/{registryId}/members/{request.auth.uid}` or the bootstrapped admin (`mitanshrs@gmail.com` with `email_verified == true`).
2. **Self-Role Escalation Prevention**: A verified user auto-joining an `openAccess: true` registry may ONLY create `/registries/{registryId}/members/{request.auth.uid}` with `role == 'editor'` and `uid == request.auth.uid`. They cannot self-assign `owner`, `official_gov`, or `gov_worker`.
3. **Strict Path & Schema Validation**: Every document ID path variable must satisfy `isValidId(id)` (`^[a-zA-Z0-9_\-]+$`, max 128 chars). Every string field has an explicit `.size()` bound and every array field has a strict `.size() <= MAX` bound.
4. **Temporal & Immutability Integrity**: `createdAt == request.time` on create; `createdAt == existing().createdAt` and `updatedAt == request.time` on update. `ownerId` on `/registries/{registryId}` is immutable after creation.
5. **Terminal Approval State Protection**: Once an `ApprovalRequest` reaches `Approved` or `Declined`, non-admin members cannot retroactively rewrite its status or `madeByMark`.
6. **No Blanket List Scraping**: `/registries` list queries evaluate `resource.data.openAccess == true || resource.data.ownerId == request.auth.uid || isAdmin()`.

## 2. The "Dirty Dozen" Attack Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Read/Write**: `request.auth == null` attempting to read `/registries/main/citizens/cz-1`.
2. **Unverified Email Spoof**: `request.auth.token.email == 'mitanshrs@gmail.com'` with `email_verified == false`.
3. **Self-Admin / Owner Escalation**: User creating `/registries/main/members/{uid}` with `{ role: 'owner' }` on an open registry.
4. **Shadow Field Injection**: Creating a `Citizen` doc with an unexpected ghost key `isSuperAdmin: true`.
5. **ID Poisoning**: Writing to `/registries/main/plots/../../evil$id` or a 200-char ID string.
6. **Denial-of-Wallet String Bloat**: Setting `Citizen.username` to a 5,000-character string.
7. **Unbounded Array Injection**: Uploading 500 items into `Plot.blocks` or `Citizen.bannedCityCodes`.
8. **Client Timestamp Forgery**: Creating a `Territory` with a backdated `createdAt` instead of `request.time`.
9. **Immutable `createdAt` Tampering**: Updating a `Plot` and changing `createdAt` or `docId`.
10. **Orphan Subcollection Write**: Non-member writing to `/registries/private-server/citizens/cz-99`.
11. **Terminal Approval Rewrite**: Non-admin attempting to revert an `Approved` `ApprovalRequest` back to `Pending`.
12. **Blanket Registry Listing**: Listing private (`openAccess: false`) registries owned by another user.
