# 게임플레이 설계: 옷장 · 해제불가 장비 · AI 자동 원장 · 조건부 프로필

- **문서 버전**: `v1.1 (Track A Implemented · Track B Spec Locked)`
- **상위 문서**: [00-MASTER-PLAN.md](./00-MASTER-PLAN.md)

---

## 1. 옷장 (Wardrobe / 외형 투영) 시스템 (`src/core/wardrobe-store.js`, `src/adapter/wardrobe-watcher.js`)

TiTS의 최고 성능 장비 강제 착용과 인벤토리 20칸 제한의 불편함을 해소하기 위해, 전투 스탯·밸런스는 전혀 건드리지 않고 AI 판정과 RP 외형에만 반영되는 옷장 시스템을 구현했다.

### 1.1 PC 옷장
- **자동 등록 (`wardrobe-watcher.js`)**: `creature.inventory`의 착용 슬롯과 `storage`를 감시해 바닐라 아이템과 AI 원장이 생성한 착용형 아이템을 자동 등록한다(`document.hidden === true`일 때는 백그라운드 폴링 스킵). 수동 추가·편집·삭제 지원.
- **대상 슬롯 (`ALL_SLOTS`, 10개)**:
  - `CORE_SLOTS` (5): `armor`, `upperUndergarment`, `lowerUndergarment`, `accessory`, `shield`
  - `EXTENDED_SLOTS` (5): `meleeWeapon`, `rangedWeapon`, `combatImplant`, `utilityImplant`, `equippedPiercings`
- **바닐라 `ITEM_FLAG_*` 태그 매핑 (`ITEM_FLAG_TAG_MAP`)**:
  - 문자열 플래그명과 숫자형 `GLOBAL.ITEM_FLAG_*` 상수 모두 해석해 의미 태그로 변환한다 (`ITEM_FLAG_EXPOSE_CHEST` → `expose:chest`, `ITEM_FLAG_EXPOSE_GROIN` → `expose:groin`, `ITEM_FLAG_EXPOSE_ASS` → `expose:ass`, `ITEM_FLAG_EXPOSE_FULL` → `expose:full`, `ITEM_FLAG_TRANSPARENT` → `transparent`, `ITEM_FLAG_SKIN_TIGHT` → `skintight`, `ITEM_FLAG_SWIMWEAR` → `swimwear`, `ITEM_FLAG_VAGINAL_CHASTITY`/`ANAL_CHASTITY` → `chastity`, `ITEM_FLAG_NO_REMOVE` → `locked:vanilla` 등).
- **코디 프리셋 & `[Wardrobe Projection: ON/OFF]` (`useWardrobeProjection`)**:
  - 여러 슬롯 조합을 이름 붙여 저장/적용/삭제(잠긴 슬롯은 프리셋 적용 시 건너뛰고 `skippedLocked` 반환).
  - **ON**: `{{tits_pc_outfit}}`에 `바닐라 실시간 신체 외형` + `옷장 착용 프리셋(및 잠금 상태)` 전달.
  - **OFF**: 실제 바닐라 착용 장비 전달.

### 1.2 Crew(동료) 개별 옷장 & 4단계 복장 변경 체크 (`evaluateCrewOutfitChange`)
- 동료마다 `charId.toLowerCase()`를 키로 독립 옷장을 보유한다.
- 복장 변경 요청 시 아래 **4단계 체크**를 거쳐 `accept` / `conditional` / `reject` (`{ allowed, decision, reason, hint }`)를 반환하며, AI 대화 컨텍스트에 주입된다:
  1. **잠금 여부**: 현재 슬롯 의상이 `lock.locked === true`인가? → 해제 전 교체 불가 (`reject`).
  2. **타인 착용(`fittedBy`)**: `requester`나 본인이 아닌 제3자(`fittedBy`)가 입힌 의상인가? → `deference < 50`이고 권위자 대상 `deference >= 0` 또는 `impression < 40`이면 거절.
  3. **관계 3지표 & 특성/플래그**: `impression <= -25` 또는 (`credibility <= -30 && deference < 20`)이면 거절.
  4. **노출/구속 태그 & 확장 훅**: `ExtensionRegistry.canChangeCrewOutfit` 최우선 확인 후, 구속/노예 태그(`chastity`/`slave`/`locked:vanilla`/`restraint`)는 높은 `deference >= 40` 또는 `impression >= 50`(또는 `exhibitionist`/`corrupted`) 요구, 노출 태그(`expose:*`/`transparent`/`swimwear`)는 수줍음/낮은 호감 시 거절 또는 조건부 수락(`conditional`).

---

## 2. 해제불가 (Locked / Unremovable) 장비 & 해제 시도 (`attemptUnlock`)

### 2.1 `ITEM_FLAG_NO_REMOVE` 1회 잠금 및 재잠금 방지 가드
- `wardrobe-watcher.js` → `WardrobeStore.observeVanillaEquipped`는 바닐라 `ITEM_FLAG_NO_REMOVE` 아이템을 **최초 관찰할 때만** (`!vanillaLockInitialized && !vanillaLockBroken`) 자동 잠금(`lockedBy: 'vanilla'`, 기본 `lockType: 'hybrid'`, `dc: 14`)을 걸고 `vanillaLockInitialized = true`로 표시한다.
- 플레이어가 옷장에서 잠금을 해제하면 `vanillaLockBroken = true`가 설정되어, 동일 장착 인스턴스를 다시 스캔하더라도 **자동 재잠금되지 않는다**. 해당 슬롯에 새 아이템 인스턴스(`instanceKey` 변경)가 장착되면 가드가 초기화된다.

### 2.2 잠금 유형별 허용 해제 방식 (`getAllowedUnlockMethods`, `v1.1`)
- **`electronic` / `biometric`**: `hack` + `force` + `beg` + `key` (`lockpick` 숨김 및 `method_not_allowed` 차단)
- **`mechanical` / `restraint`**: `lockpick` + `force` + `beg` + `key` (`hack` 숨김 및 `method_not_allowed` 차단)
- **`hybrid`** (일반 바닐라 `ITEM_FLAG_NO_REMOVE` 기본값): `hack` + `lockpick` + `force` + `beg` + `key`
- 명시적 `lock.unlockMethods` 배열이 지정된 경우 해당 배열이 최우선 적용된다.

### 2.3 해제 시도 5가지 경로, 판정 공식 & 알림 규칙

- **판정 공식 (`rollUnlockCheck`)**:
  $$\text{roll} = \text{1d20} + \lfloor \text{stat} / 4 \rfloor \ge \text{dc}$$
  *(테스트 결정성을 위해 `rng` 파라미터 주입 지원)*

| 시도 방식 (`method`) | 판정 스탯 | 실패 시 `lockedBy` 알림 | 특수 규칙 |
|---|---|---|---|
| **`hack`** | `pc.intelligence()` | **✅ 알림 전송** | `lockedBy`의 `alertQueue`에 실패 경보 추가 + `ExtensionRegistry.onLockAttemptFailed` 호출 |
| **`force`** | `pc.physique()` | **✅ 알림 전송** | `lockedBy`의 `alertQueue`에 실패 경보 추가 + `ExtensionRegistry.onLockAttemptFailed` 호출 |
| **`lockpick`** | `pc.reflexes()` | **❌ 알림 미전송 (`alerted: false`)** | 은밀 시도: 실패 시 알림 없이 **60분 쿨다운 (`LOCKPICK_COOLDOWN_MINUTES = 60`, `lockpickCooldownUntil`)** 적용 |
| **`beg`** | `lockedBy`와 AI 대화 진입 | — | `beg` 모드 전환 및 해제 애원 의도 힌트(`intentHint`)를 대화 컨텍스트에 주입 |
| **`key`** | `WorldLedger.items` 또는 바닐라 인벤토리 보유 체크 | — | `keyItemId` 일치 시 주사위 없이 즉시 해제 |
| **`GM Force Unlock`** | — | — | `forceUnlock`로 즉시 잠금 해제 (`vanillaLockBroken = true`) |

---

## 3. AI 자동 원장 (World Ledger) — 실시간 자동 적용 & 3종 안전망 (`src/core/world-ledger.js`, `src/core/session-controller.js`)

### 3.1 원장 데이터 모델
1. **`items[]`**: `{ id, name, category, slot?, tags[], description, effectOnUse?, originCharId, acquiredAt }` (`slot`이 있는 AI 아이템은 `WardrobeStore`에도 자동 등록).
2. **`traits[]`**: `visibility: 'private' | 'mark'`, `visibleTo: 'all' | 'party' | string[]`.
   - **참여자 인식 `{{tits_active_ledger}}` (`formatActiveLedger(participants)`)**: `visibility === 'private'` 트레잇은 **NPC 프롬프트에 절대 노출하지 않으며**, `'mark'`는 현재 대화 `participants`(및 `'party'` 여부, 종족 `race`)가 `visibleTo` 조건을 충족할 때만 노출한다.
3. **`tempEffects[]`**: `{ id, name, description, appliedAt, durationMinutes, expiresAt, removable, sourceCharId }`. `checkExpiredEffects(nowTimestamp)`가 `GetGameTimestamp() >= expiresAt` 만료를 감지해 제거 및 토스트 알림을 발생시킨다.
4. **`quests[]`**: `{ id, title, description, giverCharId, status: 'active' | 'completed' | 'failed', dueAt?, objectives[] }`.
5. **`dynamicProfiles[charId]`**: `{ charId, impression, credibility, deference (-100..+100 클램프), dynamicNotes[], alertQueue[] }`.

### 3.2 턴별 자동 반영, `turnDeltaSnapshot` 롤백 & 그룹 동기화
- `applyTurnDelta(turnId, ops, nowTimestamp, wardrobeStore)` 지원 15종 연산:
  `item_add`, `item_remove`, `trait_add`, `trait_remove`, `mark_add`, `mark_remove`, `effect_add`, `effect_remove`, `quest_add`, `quest_update`, `outfit_change`, `outfit_lock`, `outfit_unlock`, `relation_delta`, `alert_clear`.
- 모든 연산은 적용 직전 **정확한 역연산 패치(`turnDeltaSnapshots[turnId].inverseOps`)**를 기록한다(`alert_clear`로 지워진 `alertQueue` 항목 복원 및 `WardrobeStore` 상태 복원 포함).
- **3종 안전망**:
  1. **비간섭 HUD 토스트**: 적용된 각 델타와 잠금 경보를 우측 상단 토스트로 즉시 통지.
  2. **`turnDeltaSnapshot` 롤백 & 그룹 동기화**: `SessionController`에서 AI 턴을 **Regenerate**하거나 **Delete**하면 `rollbackTurn(turnId)`로 원장+옷장을 원복하고, **Edit / Regenerate / Delete 모두 해당 턴의 `participants` 전체 `HypaV3Data.chatLog[]`에 동기화**한다.
  3. **GM 수동 편집 / 강제 해제**: `WardrobeDrawer`, `LedgerDrawer`, `StudioModal` 프로필/관계 탭에서 모든 항목을 직접 추가·수정·삭제·해제할 수 있다.

---

## 4. 조건부 캐릭터 프로필 (`v1.1`) & Track B 작성 기준

### 4.1 `v1.1` 확장 메타데이터 필드
기존 `v1.0` 스키마에 아래 필드를 추가하여 `Location × Category` 캐릭터 피커와 Tier 기반 작성 파이프라인을 지원한다.
- `primaryLocation`: 첫 만남이 가능한 기본 행성/지역 1개 (`Ship / Crew`, `Mhen'ga`, `Tavros Station`, `Tarkus`, `New Texas`, `Myrellion`, `Uveto`, `Zheng Shi`, `Dhaal`, `Phaedra`, `Vesperia`, `Gastigoth`, `Misc`). 그 외 등장 지역은 `locationHints[]`에 유지.
- `category`: `Recruitable` | `Persistent NPC` | `Recurring Enemy` | `Boss` | `Generic Enemy` (작성 우선순위도 동일 순서)
- `tier`: `1` | `2` | `3`
- `settlementCandidate`: `boolean` (`Recruitable` Crew 및 Phase 2 정착지 합류 예정 VIP 6인에 `true`)
- `base.goals[]`: 캐릭터의 기본 목표·동기 목록 (`Goals & Motivations:`)
- `base.combatBehavior[]`: 전투 AI 행동·스킬·승패 씬 행동 (`Combat & Scene Behavior:`)

### 4.2 Tier 1 / 2 / 3 깊이 기준 & LLM 프롬프트 문체 3대 원칙 (`v1.1`)

| Tier | 대상 | 기본 토큰 가이드라인 | 작성 원칙 |
|---|---|---|---|
| **Tier 1** | `Recruitable` + 핵심 스토리 `Persistent NPC` + **Phase 2 정착지 VIP 6인** | **700~1,000+ 토큰** | 게임 원문(외형·변신/타우르 묘사·대사·이벤트·퀘스트)을 정독해 `appearanceSummary`, `personality`, `background`, `goals`, `speechStyle`(`sampleLines` 포함), `valuesAndLikes`를 충실히 작성하고, 퀘스트/이벤트/관계 플래그별로 **1~3줄 조건부 `milestones`**와 변신용 `formOverrides`를 보강 |
| **Tier 2** | 일반 `Persistent NPC` + `Recurring Enemy` + `Boss` | **500~800 토큰** | 핵심 플래그 `milestones` + 전투 행동 묘사·대사·씬 전부 반영 (**원문 정보 부족 시 억지 패딩 금지**) |
| **Tier 3** | `Generic Enemy` 아키타입 | **300~600 토큰** | 명확한 행동 바리에이션(`Bored Jumper` vs `Jumper Interceptor` 등)은 개별 분리, 단순 피부/색상 바리에이션(`Kerokora` 등)은 단일 아키타입 통합. 전투 묘사·대사·씬 전부 수집하되 **부족하면 억지로 늘리지 않고 비워둠** |

- **LLM 프롬프트 문체 3대 원칙 (모델 혼란·분홍 코끼리 방지)**:
  1. **긍정 단정 서술 (`Is A`)**: `"Is A, not B"`, `"rather than ..."`, `"instead of ..."`, `"without ..."` 같은 부정 비교 문구를 금지하고 캐릭터가 무엇인지/어떻게 행동하는지만 단정적으로 서술한다.
  2. **괄호 최소화**: `(...)` 괄호 주석을 최대한 배제하고 꼭 필요한 정보는 자연스러운 문장으로 풀어 서술한다.
  3. **원문 기준 노골적·속어 표현 허용**: TiTS는 성인 RPG이므로 신체 변이(예: `Amber` 드라이어드 사슴 하반신 등)·해부학·성향·속어/은어·전투/씬 디테일을 완곡화하거나 검열하지 않고 원문 기준으로 정확하게 반영한다.
- **오류 교정**: 기존 `v1.0` 자동 추출기에서 기본값(`race: "human"` 등)만 들어가 누락/오류난 Transformative 외형과 빈 성격/말투/배경을 전수 수정한다.

### 4.3 Phase 2 정착지 합류 예정 VIP 6인 (`settlementCandidate: true`, Tier 1)

| 캐릭터 | `charId` | 기본 지역 | 비고 (추후 Phase 2 이름/설정 업데이트 대상) |
|---|---|---|---|
| **Tivf** | `tivf` | `Zheng Shi` | Zheng Shi Station NPC/조우 (`content_zhengshi`, `main`) |
| **Hyraxi Alpha** | `hyraxi_alpha` | `Phaedra` | Phaedra (`content_phaedra`, `Hyraxi Alpha`) |
| **Shock Hopper** | `shock_hopper` | `Zheng Shi` | Zheng Shi Station (`content_zhengshi`, `main`) |
| **Jezzy** | `jezzy` | `Dhaal` | Dhaal Narc 던전 (`content_dhaal`, `main`) |
| **Advanced Sexbot (A.H.S.)** | `advanced_sexbot` | `Misc` *(Kiro Quest)* | Kiroquest 미니보스 (`KQ_MINIBOSS_DOWNED`) |
| **The Twins (Model 17 & Model 18)** | `the_twins` | `Misc` *(Kiro Quest)* | Kiroquest 쌍둥이 보스 (`KQ_TWINS_DOWNED`, 버스트 `kq_twin_a`, `kq_twin_b`) |

### 4.4 기존 추출기 & 4단계 병합 우선순위
- **1차 자동 추출기 (`tools/extract-tits-profiles.cjs`)**: `TiTS-0.9.170`의 `main.a8268763.js`(`initializeNPCs` `204`개 튜플 + Gallery/Codex `641`개 메타데이터) 및 `14`개 `content_*.js` 청크를 읽기 전용으로 파싱하여 기본 `204`개 `profiles/*.profile.json`을 생성했으며, `parseFlagConditionExpr`의 `flagGte: 0` 스포일러 방지 규칙(`any: [flagEq: 0, flagGte: 1]`)은 `v1.1`에서도 그대로 유지한다.
- **카탈로그 빌더 (`tools/build-catalog.cjs`)**: 전체 `initializeNPCs` + Gallery 항목 + 누락 적/NPC를 병합·중복 제거해 `tools/catalog-v1.1.json`을 생성한다.
- **선언형 조건 평가 (`src/core/condition-eval.js`)**: `eval` 없이 `all`/`any`/`not`/`flag`/`flagEq`/`flagGte`/`flagGt`/`isRecruited`/`questStatus`/`relationGte`/`hasTrait`/`hasItem` 등 선언형 `when` AST를 안전하게 평가해 스포일러 없는 블록만 활성화한다.
- **4단계 병합 우선순위 (`src/core/profile-compiler.js`)**:
  1. `Dynamic Profile` (`impression`, `credibility`, `deference`, `dynamicNotes[]`, `alertQueue[]`)
  2. 유저 커스텀 오버라이드 (`userData/tits-ai-mod/config/profiles/*.profile.json`)
  3. 조건부 바닐라 프로필 (`profiles/<charId>.profile.json`)
  4. Phase 2 확장 메타데이터 (`ExtensionRegistry.getCharacterMetadata(charId)`)
