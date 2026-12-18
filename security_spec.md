# Graviterra Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **PII Isolation**: Private account email addresses live exclusively in `/users/{userId}` and can only be read, created, or updated by `request.auth.uid == userId` with a verified email. Listing `/users` is denied.
2. **Public Profile Integrity**: `/publicProfiles/{userId}` stores only non-PII (`uid`, `username`, `avatarColor`, `levelsCreated`, timestamps) and can only be mutated by its owner.
3. **Level Ownership & Immutability**: `/levels/{levelId}` must have `ownerId == request.auth.uid` on create, `id == levelId`, fixed dimensions (`width == 64`, `height == 32`), and `tiles` map bounded to `<= 1600` entries. `id`, `ownerId`, `ownerName`, `width`, `height`, and `createdAt` are immutable.
4. **Collaborative Access Gate**: Non-owners can only read a level if `isPublic == true`, and can only update `['tiles', 'updatedAt']` if `isPublic == true && allowCollab == true`.
5. **Master Gate for Presence**: `/levels/{levelId}/presence/{userId}` requires fetching the parent `/levels/{levelId}` document to verify the level exists and is either public or owned by the caller. Users may only write/delete their own `presence/{userId}` doc.
6. **Temporal Integrity**: All `createdAt` and `updatedAt` fields must strictly equal `request.time`.
7. **Fastest Clear Record Integrity**: Any verified player with access to a level (`isPublic == true || ownerId == request.auth.uid`) may update `['bestTimeMs', 'bestTimePlayerId', 'bestTimePlayerName', 'updatedAt']` ONLY when `bestTimePlayerId == request.auth.uid`, `bestTimeMs` is an integer in `[100, 36000000]`, and `bestTimeMs` strictly beats any existing `bestTimeMs` (or no record exists yet). New levels cannot fabricate a pre-existing record on creation. Whenever an owner updates level settings/tiles (Action 1) or a collaborator updates tiles (Action 2), they may reset `bestTimeMs`, `bestTimePlayerId`, and `bestTimePlayerName` strictly to `null` (never non-null).
8. **All-Coins Clear Condition**: Only the level owner may toggle `requireAllCoins` (`bool`) via the owner settings update action.

## 2. Adversarial "Dirty Dozen" Payloads (All Must Be Rejected)
1. **PII Read Leak**: User B calls `get /users/{userA}` -> DENIED (`userId != request.auth.uid`).
2. **User Directory Scraping**: Any user calls `list /users` -> DENIED (no `allow list`).
3. **Unverified Account Write**: Unverified auth token attempts `create /levels/{id}` -> DENIED (`email_verified != true`).
4. **Shadow Field Injection**: Owner updates `/levels/{id}` adding `{ isFeatured: true }` -> DENIED (`hasOnly` & `affectedKeys().hasOnly`).
5. **Owner Spoofing**: User A creates `/levels/{id}` with `ownerId: userB` -> DENIED (`incoming().ownerId == request.auth.uid`).
6. **Private Level Scraping**: User B lists `/levels` without `isPublic == true` -> DENIED (`allow list` requires `existing().isPublic == true || existing().ownerId == request.auth.uid`).
7. **Unauthorized Collab Edit**: User B updates `tiles` on a level where `allowCollab == false` -> DENIED.
8. **Collaborator Escalation**: Collaborator on an open collab level tries to change `title`, `requireAllCoins`, or `ownerId` -> DENIED (`affectedKeys().hasOnly(['tiles', 'updatedAt'])`).
9. **ID Poisoning**: Creating `/levels/../../evil$id` or 200-char ID -> DENIED (`isValidId`).
10. **Denial-of-Wallet Oversized Tile Map**: Submitting `tiles` map with `> 1600` entries or 5KB title string -> DENIED (`size()` guards).
11. **Backdated Timestamp Forgery**: Creating a level with client-forged `createdAt` -> DENIED (`incoming().createdAt == request.time`).
12. **Orphaned Presence Injection**: Creating `/levels/nonexistent_id/presence/{uid}` -> DENIED (Master Gate `exists()`/`get()` on parent level).
13. **Record Spoofing / Slower Time Overwrite**: Player tries to set `bestTimePlayerId` to another UID, submit `bestTimeMs: 0`, or submit a slower `bestTimeMs >= existing().bestTimeMs` -> DENIED.
