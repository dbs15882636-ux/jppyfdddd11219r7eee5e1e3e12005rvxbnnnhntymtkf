# TiTS 0.9.170 엔진 실측 분석 & 아키텍처 설계

- **문서 버전**: `v1.0 (Approved & Implemented)`
- **상위 문서**: [00-MASTER-PLAN.md](./00-MASTER-PLAN.md)

---

## 1. TiTS 0.9.170 실측 기술 분석

`TiTS-0.9.170` 실행 바이너리 및 `resources/app` 번들을 직접 분석·검증한 결과, `coc2-ai-mod`와 유사한 Electron + React + Webpack 구조이지만 **Webpack 비공개 `SaveManager`**, **메서드형 캐릭터 스탯**, **단행 HTML 파서(`TT.outputParsed`)** 등 TiTS 고유의 기술적 특성을 정확히 반영해 어댑터를 설계·구현했다.

### 1.1 런타임, 패키징 및 번들 구조 (실측 완료)
- **실행 파일**: `TiTS.exe` (`ProductVersion: 0.9.170.7343`)
- **내장 런타임**: **`Electron 17.4.7` / `Chromium 98.0.4758.141` / `Node v16.13.0`**
  - **Node 16.13.0 호환성 제약**: Main 프로세스(`src/main/*.cjs`)는 Node 16.13에서 미지원되는 전역 `fetch` 및 `structuredClone`(Node 17+ 도입)을 **절대 사용하지 않으며**, 내장 `http`/`https`, 커스텀 `createCancelToken()`, `Object.prototype.hasOwnProperty.call`로 구현한다.
- **패키징**: `resources/app/package.json` (`"name": "tits"`, `"version": "0.9.170"`, `"main": "main.js"`, `"buildKey.asar": false`).
- **진입 파일 (3개)**:
  - `main.js` (680줄): 커스텀 프로토콜 `tits://titsapp/index.html`, `BrowserWindow` (`width: 1920, minWidth: 640, height: 1080, minHeight: 360, backgroundColor: "#2C3649"`, `nodeIntegration: true`, `devTools: true`), 바닐라 IPC `file:save`/`file:load`/`file:delete`/`file:reset`.
  - `preload.js` (19줄): `contextBridge.exposeInMainWorld('electronAPI', { ... })` (`contextIsolation: true` 기본값으로 인해 `window.electronAPI`는 렌더러에서 동결 상태 → 모드는 별도 네임스페이스 `window.titsAI` 노출).
  - `index.html` (84줄): React 루트 `<div id="app"></div>`, `<base href="tits://titsapp">`, `./runtime.*.js`, `./vendors.*.js`, `./main.*.js` (`defer="defer"`).
- **번들 파일**:
  - 코어: `runtime.*.js`, `vendors.*.js`, `main.a8268763.js` (41,752,131 bytes)
  - 콘텐츠 청크 (14개): `content_dhaal`, `content_first14`, `content_follower`, `content_gastigoth`, `content_mhenga`, `content_myrellion`, `content_new_texas`, `content_phaedra`, `content_poea`, `content_tarkus`, `content_tavros`, `content_uveto`, `content_vesperia`, `content_zhengshi`
- **캐릭터 레지스트리 & 갤러리 실측**:
  - `gamestate.initializeNPCs()` 내 **`204`개** `[globalVar, charKey, CtorRef]` 튜플 테이블 확인 (`window.<globalVar>` getter → `window.game.gamestate.characters[charKey]`).
  - Gallery/Codex 메타데이터 배열 내 **`641`개** 엔트리(`{ displayName, taggedGender, galleryCharacterName, indexingBust, lockedDescription, unlockedDescription }`) 확인.

### 1.2 확인된 런타임 전역 접근점

| 영역 | 전역/API | 용도 |
|---|---|---|
| **게임 상태 루트** | `window.game`, `window.game.gamestate` | `characters`, `ships`, `flags`, `days`, `hours`, `minutes`, `currentLocation`, `shipLocation`, `mailState`, `childState`, `codexState`, `mapState`, `locationStorage`, `eventQueue`, `gameInstanceInfo` |
| **빠른 별칭 전역** | `window.chars`, `window.ships`, `window.flags`, `window.days`, `window.hours`, `window.minutes`, `window.locationStorage` | `Object.defineProperty`로 `gamestate`에 연결된 읽기/쓰기 별칭 |
| **캐릭터 & Crew 헬퍼** | `window.pc`, `window.<charId>`, `window.crewRecruited(includeSpecial)`, `window.crewOnboard()` | 개별 캐릭터 인스턴스 및 영입/승선 동료 조회 (`chars[k].isRecruited()`) |
| **캐릭터 스탯 (메서드형)** | `pc.physique()`, `pc.reflexes()`, `pc.intelligence()`, `pc.aim()`, `pc.willpower()`, `pc.libido()` | 프로퍼티가 아닌 **무인자 메서드 호출**로 현재 유효 수치 조회 (`state-reader.js`에서 메서드 우선 호출) |
| **시간 API** | `window.GetGameTimestamp()`, `window.processTime(minutes)` | 분 단위 타임스탬프 계산, 일시 효과 자동 만료 및 `Finish` 시간 진행 |
| **UI & 출력 API** | `window.ui`, `window.output`, `window.clearOutput`, `window.clearMenu`, `window.showBust`, `window.addBust`, `window.clearBust`, `window.showName`, `window.clearName`, `window.mainGameMenu`, `ui.isModalVisible()` | 옵션 B 본문 통합 대화 출력, 초상화/화자명 제어, `ui.state` 스냅샷 복원(`Return`), 일상 복귀(`Finish`), 모달 차단 감지 |
| **보조 매니저** | `window.CM`, `window.MailManager`, `window.getMapManager`, `window.getShipManagement`, `window.getPlanetName`, `window.getSystemName` | 전투 상태, 메일, 맵/행성/함선명 조회 |

### 1.3 세이브 경로, Webpack 비공개 `SaveManager` & 프로토타입 훅 실측
- 바닐라 저장 경로: `app.getPath("userData")/GameData/<targetFileName>.json` (+ `_backup.json`), 렌더러 `window.electronAPI.saveFile` / `loadFile` / `deleteFile`.
- **핵심 실측 사항 (CoC2와의 차이)**:
  - TiTS의 `SaveManager` (`v.yq`)는 **Webpack 스코프 내부 비공개 객체**로 `window.SaveManager`나 `window.dataManager`로 노출되지 않는다.
  - 또한 `window.game.gamestate.getSaveObject()` 반환 객체에는 `hash`나 `savestamp` 필드가 없다.
- **검증된 공개 프로토타입 훅 진입점 (`src/adapter/save-hook.js`)**:
  1. `Object.getPrototypeOf(window.game.gamestate).getSaveObject`: 수동 슬롯 저장·오토세이브·파일 내보내기 모두 이 메서드를 경유한다. 세이브 객체는 전혀 변경하지 않고 결정적 페이로드 지문(`SHA-256` over `{ charName, days, hours, minutes, currentLocation, shipLocation, credits, flagsDigest }`)을 계산해 사이드카를 저장한다.
  2. `Object.getPrototypeOf(window.ui).saveGameToSlot(slot, note, confirmed)` & `saveCompleted()`: 덮어쓰기/메모 확인 다이얼로그 단계에서 슬롯이 조기 바인딩되지 않도록 **`confirmed === true` (`arguments[2] === true`)일 때만** 수동 슬롯 힌트(`'manual_' + slot` 또는 `'autosave_' + slot`)를 기록한다. 대기 중인 수동 슬롯 힌트가 없으면 오토세이브로 처리한다.
  3. `Object.getPrototypeOf(window.ui).loadGameFromSlot(slot, confirmed)` & `Object.getPrototypeOf(window.game).loadGame()` & `Object.getPrototypeOf(window.ui).loadCompleted()`: `ui.loadGameFromSlot`에서 덮어쓰기 확인이 없는 즉시 로드 시 `slotKey` (`manual_<slot>` 또는 `autosave_<slot>`)를 캡처해 두고, `loadSaveObject`가 아니라 **`gamestate.postLoad()` 완료 직후** 시점에서 지문을 계산하여 복합 `(slotKey, fingerprint)`로 정확한 사이드카를 복원한다. 복원 후 `wardrobeWatcher.scanAll({ force: true, preserveExistingEquipped: true })`를 호출해 복원된 `ai`/`manual` 옷장 복장이 바닐라 장비에 덮어쓰이지 않도록 보호한다.
  4. `Object.getPrototypeOf(window.game).newGame`: 새 게임 시작 시 `SessionController`(HypaV3/Wardrobe/WorldLedger), `UIAdapter`, `WardrobeWatcher` 캐시를 초기화하고 초기 바닐라 장비 스캔을 수행해 이전 회차 AI 상태가 누출되지 않게 한다.
  5. `Object.getPrototypeOf(window.ui).deleteGameFromSlot(slot, confirmed)`: **`confirmed === true` (`arguments[1] === true`)일 때만** 훅을 실행하며 `this.state.showAutosaveSlots`로 `'autosave_' + slot` vs `'manual_' + slot`을 구분한다. *(1-인덱스 UI 표시 번호를 받는 `deleteCompleted(s)`는 훅하지 않는다.)*
  6. **슬롯 충돌 방지 (`snapshot-store.cjs`)**: `slotBindings`는 복합 키 `(slotKey, fingerprint)` (`slot:<slotKey>::fp:<fp>`)로 매핑한다. 따라서 `Return`(0분 경과) 직후 동일 지문 상태에서 다른 슬롯에 저장해도 서로 덮어쓰거나 오염되지 않으며, `.json` 파일 Import/Export용으로는 `fingerprint` 단독 폴백 조회를 지원한다.

### 1.4 장비/아이템 및 상태효과 구조
- **확인된 `creature.inventory.*` 슬롯 (10개 계통)**:
  - 핵심 의상 슬롯 (5): `armor`, `upperUndergarment`, `lowerUndergarment`, `accessory`, `shield`
  - 확장 슬롯 (5): `meleeWeapon`, `rangedWeapon`, `combatImplant`, `utilityImplant`, `equippedPiercings` (객체/배열 형태 모두 지원)
  - 소지품: `inventory.storage` (`Array`, 기본 20슬롯), `inventory.equippedItems`
  - **주의**: `creature.upperUndergarment` / `creature.accessory`는 `Creature` 상에서 폐기(deprecated) 예정 별칭이므로 **`state-reader.js`는 반드시 `creature.inventory.<slot>`으로만 읽는다.**
- **아이템 플래그 (`GLOBAL.ITEM_FLAG_*`, `main.*.js` 내 `82`개 상수 검증)**:
  - `item.hasFlag(GLOBAL.ITEM_FLAG_*)` 또는 문자열/숫자 상수 매핑으로 의미 태그 변환:
  - 해제/고정: `ITEM_FLAG_NO_REMOVE` (`32`), `ITEM_FLAG_FIXED_EQUIPMENT`, `ITEM_FLAG_UNDROPPABLE`, `ITEM_FLAG_UNSELLABLE`
  - 노출/재질/체형: `ITEM_FLAG_EXPOSE_CHEST`, `ITEM_FLAG_EXPOSE_GROIN`, `ITEM_FLAG_EXPOSE_ASS`, `ITEM_FLAG_EXPOSE_FULL`, `ITEM_FLAG_TRANSPARENT`, `ITEM_FLAG_SKIN_TIGHT`, `ITEM_FLAG_SKIRT`, `ITEM_FLAG_SWIMWEAR`, `ITEM_FLAG_CLASSY_DRESS_CLOTHES`, `ITEM_FLAG_STRETCHY`, `ITEM_FLAG_COVER_BODY`
  - 구속/정조대/자극: `ITEM_FLAG_VAGINAL_CHASTITY`, `ITEM_FLAG_VAGINALLY_SEALED`, `ITEM_FLAG_ANAL_CHASTITY`, `ITEM_FLAG_ANALLY_SEALED`, `ITEM_FLAG_COCKRING`, `ITEM_FLAG_COCKSOCK`, `ITEM_FLAG_AUTO_MILKING`, `ITEM_FLAG_LIGHT_AUTOSTIM`
  - 특수/장비: `ITEM_FLAG_POWER_ARMOR`, `ITEM_FLAG_AIRTIGHT`, `ITEM_FLAG_PRESSURIZED`, `ITEM_FLAG_RAD_HARDENED`, `ITEM_FLAG_ANTIGRAV`, `ITEM_FLAG_HEATBELT`

### 1.5 `TT.outputParsed` 단행 HTML 및 파서 안전 규칙
- TiTS의 `ui.debouncedRender`는 렌더링마다 `parser.parse(ui.state.preText)`를 실행하고, `TT.outputParsed` / `TT.parserInjection`은 원문 내 **`\n`을 `<br>`로 치환**한 뒤 파싱한다.
- 따라서 `src/adapter/ui-adapter.js`는 다음 두 규칙을 강제한다:
  1. 본문 내 모든 `[` → `&#91;`, `]` → `&#93;` (및 `&`, `<`, `>`) 이스케이프 적용.
  2. 출력 HTML은 **raw `\r`·`\n`이 0개인 완전 단행(single-line) HTML**로 생성하고, 산문 줄바꿈만 `<br/>`로 변환한다.
- `Return` 시에는 `mainGameMenu()`를 호출하지 않고 진입 직전 캡처한 `ui.state` 스냅샷(`preText`, `postText`, `previousText`, `buttons`, `busts`, `nameShown`, `author`, `mainElement`, `savedBlockSaving`, `gamestate.inSceneBlockSaving`)을 복원한 뒤 `ui.render()`만 호출한다.

---

## 2. 4계층 모듈 아키텍처

```text
tits-ai-mod/
├── package.json                 # Node>=16.13.0, 외부 npm 의존성 0개, "npm test": "node --test tests/*.test.cjs"
├── Install.cmd / Remove.cmd     # 순수 ASCII 래퍼 (chcp 65001, PYTHONUTF8=1)
├── install.py                   # main.js / preload.js / index.html 3개 얇은 패치 & 바이트 단위 복원
├── docs/                        # 정식 기획안 v1.0 및 CHECKPOINT-v1.0.md
├── tools/
│   └── extract-tits-profiles.cjs  # TiTS 번들(204 튜플 + 641 갤러리 + 14 청크) 추출기
├── profiles/                    # 204개 *.profile.json + _SCHEMA.md
├── src/
│   ├── main/                    # [계층 1] Electron Main 프로세스 (.cjs, Node 16.13 안전)
│   │   ├── index.cjs              # titsai:* IPC 등록, CredentialStore 통합, 설정/프리셋/프로필 I/O, 취소 토큰
│   │   ├── credentials.cjs        # Windows DPAPI (CurrentUser) 암호화 (main/aux/shared)
│   │   ├── llm-client.cjs         # Copilot OAuth Device Flow, OpenAI 호환, Gemini API
│   │   ├── risup-codec.cjs        # .risup / .risupreset (공식 512B rpack_map.bin + 0x78 zlib + MsgPack + AES-256-GCM)
│   │   └── snapshot-store.cjs     # 복합 (slotKey, fingerprint) 사이드카 스냅샷 CRUD/Import/Export
│   ├── preload/
│   │   └── bridge.cjs             # contextBridge -> window.titsAI (version: "1.0.0")
│   ├── core/                    # [계층 2] 게임 비의존 순수 로직 (UMD: Node + Browser)
│   │   ├── extension-registry.js  # Phase 2 연동용 ExtensionProvider 레지스트리 (Phase 1 비어 있음)
│   │   ├── condition-eval.js      # 선언형 when 조건식 평가기 (eval 미사용)
│   │   ├── local-retrieval.js     # BM25 (k1=1.5,b=0.75) + 2~3그램 코사인 + simpleRRF (k=60)
│   │   ├── profile-compiler.js    # 4단계 우선순위 조건부 프로필 컴파일러
│   │   ├── hypav3-engine.js       # RisuAI HypaMemory v3 원본 알고리즘 + 프리셋 입출력 + 그룹 복제
│   │   ├── wardrobe-store.js      # PC/Crew 옷장, 코디 프리셋, 4단계 체크, 5종 잠금 해제 & 쿨다운
│   │   ├── world-ledger.js        # 원장 5종 + turnDeltaSnapshot 역연산 롤백 (alert_clear 포함)
│   │   ├── risu-prompt-engine.js  # PromptItem[] 6종 스택, 10개 매크로, {messages,trace,warnings}
│   │   └── session-controller.js  # 세대/취소 가드 파이프라인, inline/aux/off 추출, 그룹 동기화
│   ├── adapter/                 # [계층 3] TiTS 전역과 접촉하는 유일한 계층 (UMD)
│   │   ├── state-reader.js        # 읽기 전용 스냅샷, 순수 JS SHA-256 지문, ITEM_FLAG 매핑
│   │   ├── wardrobe-watcher.js    # 장비 자동 등록 + ITEM_FLAG_NO_REMOVE 1회 잠금 + preserveExistingEquipped 가드
│   │   ├── scene-detector.js      # 화자 자동 감지 (nameShown, busts, 텍스트, 위치 + 확장 훅)
│   │   ├── ui-adapter.js          # 단행 HTML, [ ] 이스케이프, 인라인 턴 컨트롤, Return/Finish
│   │   ├── save-hook.js           # gamestate/game/ui 프로토타입 훅 (loadGameFromSlot slotKey, confirmed===true)
│   │   └── bootstrap.js           # 단일 부팅 진입점, 단축키(F8/F9/Alt+W/Alt+L/Esc), HUD 조립
│   └── ui/                      # [계층 4] 모드 전용 UI (data-tits-ai-mod="true" 격리)
│       ├── hud-toolbar.js         # 드래그 가능 HUD 툴바 4버튼 + 토스트 알림 스택
│       ├── chat-bar.js            # 옵션 B 하단 대화 바 + Group+ 팝오버 + Finish 경고 모달
│       ├── wardrobe-drawer.js     # PC/Crew 옷장 + 5종 해제 시도 모달 + GM 강제 해제
│       ├── ledger-drawer.js       # 아이템/트레잇·각인/일시효과/퀘스트 드로어 + GM CRUD
│       ├── inspector-modal.js     # Request Inspector (출처/토큰/경고/단발 편집 재전송/Raw JSON)
│       └── studio-modal.js          # F9 RisuAI 스타일 설정창 (6개 탭 + HypaMemory 관리 모달)
└── tests/                       # 8개 파일, 23개 스위트, 70개 단위/통합 테스트 (npm test)
```

### 코딩 & 호환성 규칙
- **UMD 이중 모듈 패턴**: `src/core/*.js`, `src/adapter/*.js`, `src/ui/*.js` 전 모듈은 `module.exports`와 `globalThis.TiTSAI.<ModuleName>` 모두에서 동일하게 동작한다.
- **외부 의존성 0개**: `node_modules` 없이 순수 JS/Node 내장 모듈(`crypto`, `zlib`, `fs`, `path`, `http`, `https`, `child_process`)만으로 동작한다.
- **Electron 17 / Node 16.13 안전**: `fetch` / `structuredClone` 미사용, 커스텀 취소 토큰 사용.

---

## 3. 업데이트 내성 인스톨러 & 세이브 무오염 사이드카

### 3.1 얇은 진입점 패치 & 21개 `RENDERER_SCRIPTS` 로드 순서
- `install.py`는 `<target>/resources/app`, `<target>/app`, `<target>` 순으로 앱 폴더를 탐색해 **`main.js`**, **`preload.js`**, **`index.html`** 3개 파일만 마커(`TITS_AI_MOD_START` / `TITS_AI_MOD_END`)로 패치한다.
- 최초 설치 시 `.tits-ai-mod-backup/` + `manifest.json`에 SHA-256 해시와 바이트 원본을 저장하며, 재설치 시에도 원본 백업을 덮어쓰지 않는다(멱등성).
- `index.html`의 `</body>` 직전에 주입되는 정확한 **21개 `<script defer="defer">` 로드 순서**:
  1. `./tits-ai-mod/src/core/extension-registry.js`
  2. `./tits-ai-mod/src/core/condition-eval.js`
  3. `./tits-ai-mod/src/core/local-retrieval.js`
  4. `./tits-ai-mod/src/core/profile-compiler.js`
  5. `./tits-ai-mod/src/core/hypav3-engine.js`
  6. `./tits-ai-mod/src/core/wardrobe-store.js`
  7. `./tits-ai-mod/src/core/world-ledger.js`
  8. `./tits-ai-mod/src/core/risu-prompt-engine.js`
  9. `./tits-ai-mod/src/core/session-controller.js`
  10. `./tits-ai-mod/src/adapter/state-reader.js`
  11. `./tits-ai-mod/src/adapter/wardrobe-watcher.js`
  12. `./tits-ai-mod/src/adapter/scene-detector.js`
  13. `./tits-ai-mod/src/adapter/ui-adapter.js`
  14. `./tits-ai-mod/src/adapter/save-hook.js`
  15. `./tits-ai-mod/src/ui/hud-toolbar.js`
  16. `./tits-ai-mod/src/ui/chat-bar.js`
  17. `./tits-ai-mod/src/ui/wardrobe-drawer.js`
  18. `./tits-ai-mod/src/ui/ledger-drawer.js`
  19. `./tits-ai-mod/src/ui/inspector-modal.js`
  20. `./tits-ai-mod/src/ui/studio-modal.js`
  21. `./tits-ai-mod/src/adapter/bootstrap.js`

### 3.2 세이브/로드/삭제/새게임 훅 라이프사이클

```mermaid
sequenceDiagram
    participant Game as TiTS (game / gamestate / ui)
    participant Hook as save-hook.js
    participant Store as snapshot-store.cjs (Main)
    participant Core as SessionController / Wardrobe / Ledger

    Game->>Hook: ui.saveGameToSlot(slot, note, confirmed===true)
    Hook->>Hook: pendingManualSave 슬롯 힌트 기록 (autosave_/manual_+slot)
    Game->>Hook: gamestate.getSaveObject()
    Hook->>Hook: 페이로드 SHA-256 지문 계산 (세이브 객체 미수정)
    Hook->>Core: sessionController.serialize()
    Hook->>Store: saveSnapshot({ fingerprint, slotKey, source, meta, state })
    Store->>Store: 복합 (slotKey, fingerprint) slotBindings 갱신 + .tmp/.bak 원자 저장

    Game->>Hook: ui.loadGameFromSlot(slot, confirmed) -> game.loadGame() / ui.loadCompleted() (postLoad 이후)
    Hook->>Hook: pendingLoadSlotKey (manual_/autosave_+slot) + StateReader.computeSaveFingerprint()
    Hook->>Store: loadSnapshot({ fingerprint, slotKey })
    alt 매칭 사이드카 존재
        Store-->>Hook: snapshot 반환
        Hook->>Core: sessionController.deserialize(snapshot.state) + wardrobeWatcher.scanAll(force, preserveExistingEquipped)
    else 신규/바닐라 세이브
        Store-->>Hook: null
        Hook->>Core: sessionController.reset() + wardrobeWatcher.scanAll(force)
    end

    Game->>Hook: game.newGame()
    Hook->>Core: sessionController.reset() + uiAdapter.reset() + wardrobeWatcher.scanAll(force)

    Game->>Hook: ui.deleteGameFromSlot(slot, confirmed===true)
    Hook->>Store: deleteSlotSnapshot({ slotKey, isAutosave })
```

---

## 4. 3계층 연동 계약 (`ExtensionProvider` API)

`src/core/extension-registry.js`는 우선순위(`priority`, 기본 `100`) 정렬·예외 격리(`recentErrors` 최대 20개 기록)·병합 정책을 갖춘 레지스트리를 제공하며, `globalThis.TiTSAI.registerExtension(provider)` / `unregisterExtension(id)`로 전역 노출된다. Phase 1 단독 실행 시 등록 수는 `0`이다.

```js
/**
 * @typedef {Object} ExtensionProvider
 * @property {string} id                      // 예: "tits-settlement-mod"
 * @property {string} [name]                  // 표시 이름 (생략 시 id)
 * @property {number} [priority]              // 호출 우선순위 (기본 100, 낮을수록 우선)
 * @property {(ctx?:Object) => Array<{id:string, name:string, zone:string, residents:string[], tags:string[]}>} [getExtraLocations]
 * @property {(ctx:{charIds:string[], location:string, timestamp:number}) => Array<{title:string, content:string}>} [getExtraContextBlocks]
 * @property {(charId:string) => Object|null} [getCharacterMetadata]
 * @property {(event:{targetCharId:string, itemId:string, itemName:string, method:'hack'|'force', lockedBy:string, timestamp:number, roll?:number, dc?:number}) => void} [onLockAttemptFailed]
 * @property {(delta:{turnId:string, charIds:string[], changes:Object[]}) => void} [onTurnApplied]
 * @property {(req:{charId:string, fromOutfit:Object, toOutfit:Object, requester:string}) => {allowed:boolean, reason?:string}|null} [canChangeCrewOutfit]
 */
```
