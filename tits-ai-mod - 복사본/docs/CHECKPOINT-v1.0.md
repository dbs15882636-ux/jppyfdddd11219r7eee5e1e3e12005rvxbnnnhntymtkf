# TiTS AI Mod — Phase 1 (`v1.0`) 최종 체크포인트

- **체크포인트 버전**: `v1.0`
- **완료일**: 2026-12-24
- **대상 게임**: `Trials in Tainted Space (TiTS) 0.9.170` (`TiTS.exe 0.9.170.7343`, `Electron 17.4.7`, `Chromium 98.0.4758.141`, `Node v16.13.0`, `asar: false`)
- **작업 디렉토리**: `F:\내 드라이브\작업 폴더\tits-ai-mod`

---

## 1. Phase 1 (`M0`–`M6`) 완료 산출물 요약

| 마일스톤 | 상태 | 구현 산출물 |
|---|---|---|
| **M0: 스캐폴딩, 인스톨러 & 메인 저장·보안** | ✅ 완료 | `package.json`, `Install.cmd`, `Remove.cmd`, `install.py`, `src/main/credentials.cjs`, `src/main/snapshot-store.cjs`, `src/preload/bridge.cjs`, `tests/installer.test.cjs` |
| **M1: LLM 라우터, `.risup` 코덱 & 프롬프트 엔진** | ✅ 완료 | `src/main/llm-client.cjs`, `src/main/risup-codec.cjs`, `src/main/index.cjs`, `src/core/risu-prompt-engine.js`, `tests/main-and-risup.test.cjs` |
| **M2: HypaMemory v3 & 로컬 검색 엔진** | ✅ 완료 | `src/core/hypav3-engine.js`, `src/core/local-retrieval.js`, `tests/hypav3-and-retrieval.test.cjs` |
| **M3: 프로필 추출기, 조건 평가 & 확장 레지스트리** | ✅ 완료 | `tools/extract-tits-profiles.cjs`, `src/core/condition-eval.js`, `src/core/profile-compiler.js`, `src/core/extension-registry.js`, `profiles/_SCHEMA.md`, `profiles/*.profile.json` (204개), `tests/prompt-and-profiles.test.cjs`, `tests/extractor.test.cjs` |
| **M4: 옷장, 해제불가 잠금, 원장 & 세션 컨트롤러** | ✅ 완료 | `src/core/wardrobe-store.js`, `src/core/world-ledger.js`, `src/core/session-controller.js`, `tests/wardrobe-and-ledger.test.cjs` |
| **M5: TiTS 어댑터 & 스타일 1 UI** | ✅ 완료 | `src/adapter/{state-reader,wardrobe-watcher,scene-detector,ui-adapter,save-hook,bootstrap}.js`, `src/ui/{hud-toolbar,chat-bar,wardrobe-drawer,ledger-drawer,inspector-modal,studio-modal}.js`, `tests/session-and-adapters.test.cjs` |
| **M6: 문서 `v1.0` 확정, Gate 2 회귀 검증 & 최종 체크포인트** | ✅ 완료 | `docs/00-MASTER-PLAN.md` ~ `docs/04-UI-UX-AND-CHAT-FLOW.md` (`v1.0`), `docs/CHECKPOINT-v1.0.md`, `tests/gate2-probes.test.cjs` |

---

## 2. 아키텍처 및 핵심 제약 검증 결과

1. **4계층 UMD 분리 & 외부 의존성 0개**:
   - `package.json`에 `dependencies`/`devDependencies` 없음 (`node_modules` 불필요).
   - `src/core/*.js`, `src/adapter/*.js`, `src/ui/*.js` 전 모듈이 CommonJS(`module.exports`) 및 브라우저 전역(`globalThis.TiTSAI.*`) 양쪽에서 동일하게 로드·동작한다.
2. **Electron 17.4.7 / Node v16.13.0 런타임 호환성**:
   - `src/main/*.cjs` 전 파일에서 Node 16.13 미지원 전역 `fetch` 및 `structuredClone`을 사용하지 않고 내장 `http`/`https`와 커스텀 취소 토큰(`createCancelToken`)으로 구현했다.
   - `src/` 및 `tools/` 전체 `.js`/`.cjs` 파일 대상 `node --check` 문법 검사 통과 (`0` errors).
3. **프롬프트 투명성 & 기본값**:
   - 숨겨진 하드코딩 프롬프트 0%, 출력 언어 강제 지시 0%.
   - `sendSamplingParams: false` 기본값으로 `temperature`/`top_p`/`frequency_penalty`/`presence_penalty`는 명시적 활성화 전까지 요청 페이로드에서 생략된다.
   - `stateExtractionMode: 'inline' | 'aux' | 'off'` 지원 및 편집 가능 템플릿 제공.
4. **Webpack 비공개 `SaveManager` 우회 & 세이브 무오염**:
   - `save-hook.js`는 `gamestate.getSaveObject`, `ui.saveGameToSlot(..., confirmed===true)`, `ui.saveCompleted`, `ui.loadGameFromSlot` (`slotKey`: `manual_<slot>`/`autosave_<slot>` 캡처), `game.loadGame`/`ui.loadCompleted`(`postLoad` 이후 지문 계산 + `wardrobeWatcher.scanAll({ force: true, preserveExistingEquipped: true })`), `game.newGame`, `ui.deleteGameFromSlot(..., confirmed===true)` 프로토타입에 안전하게 훅한다.
   - `snapshot-store.cjs`는 복합 `(slotKey, fingerprint)` `slotBindings`로 슬롯 충돌을 방지하고 `.tmp`→`rename` + `.bak` 백업 복구 및 최대 50개 보존 한도를 유지한다.
5. **`.risup` 공식 코덱, 자격증명 통합 & Inspector 격리**:
   - `src/main/risup-codec.cjs`는 공식 `kwaroran/Risuai` 512바이트 `rpack_map.bin` 테이블 + `WeakSet` 순환 참조 가드가 포함된 임의 깊이 민감 키 살균(`cloneAndSanitize`)을 사용한다.
   - `src/main/index.cjs`는 `CredentialStore` (`src/main/credentials.cjs`)로 `credentials.enc.json` 영속화(`.bak` 회전 + DPAPI/세션 폴백)를 통합한다.
   - `src/adapter/bootstrap.js`는 `lastInspectorPayload`를 `aux`/HypaV3 호출로부터 격리(`role === 'main'` 전용)하고 `NPC First` 실행 시에도 최신 프롬프트와 추적 정보를 갱신한다.
6. **파서 안전성 & UI 키보드 격리**:
   - `ui-adapter.js`는 `clearMenu()` + `clearOutput()`으로 바닐라 입력을 차단하고, `ui.isModalVisible()` / `modalType` / `mainElement`로 차단 화면을 감지하며, `TT.outputParsed` 호환 단행 HTML과 `[`/`]` (`&#91;`/`&#93;`) 이스케이프를 적용한다.
   - 모든 UI 루트에 `data-tits-ai-mod="true"` 키보드 전파 격리를 적용해 TiTS 단축키 오작동을 차단한다.

---

## 3. 캐릭터 프로필 추출 통계 (`tools/extract-tits-profiles.cjs`)

- **추출 원본**: `F:\내 드라이브\작업 폴더\TiTS-0.9.170` (`main.a8268763.js` + `content_*.js` 14개 청크, 읽기 전용)
- **실측 엔트리**: `initializeNPCs` 튜플 **`204`개**, Gallery/Codex 메타데이터 **`641`개**, `GLOBAL.ITEM_FLAG_*` 상수 **`82`개**
- **생성 프로필 (`profiles/*.profile.json`)**:
  - 총 생성 수: **`204`개** (`0` parse/compile errors)
  - `bustKeys` 보유: **`204` / 204**
  - `crewFlags` 보유: **`30` / 204**
  - 스포일러 가드 `milestones` 보유: **`137` / 204** (`tools/extract-tits-profiles.cjs`가 `0` 기준치 `flagGte: 0` 스포일러 누출을 방지해 `ardia.profile.json` `codex_unlocked` 등에서는 `any: [flagEq: 0, flagGte: 1]` 사용)
  - 스키마 문서: `profiles/_SCHEMA.md`

---

## 4. 자동화 테스트 결과 (`npm test`)

실행 명령: `npm test` (`node --test tests/*.test.cjs`, Node 내장 테스트 러너, 목업 LLM 및 합성 픽스처 사용)

| 테스트 파일 | 스위트 | 통과 | 비고 |
|---|---|---|---|
| `tests/extractor.test.cjs` | 1 | 2 / 2 | 합성 번들 추출(`--char` 필터 포함) + 생성된 204개 프로필 전체 컴파일 검증 |
| `tests/gate2-probes.test.cjs` | 5 | 7 / 7 | Gate 2 경계 프로브 및 회귀 테스트 (`.risup` 손상/심층 중첩 살균, Node 16.13 API 부재 검증, 그룹 턴 다단계 롤백, 락피킹 은밀/재잠금 방지/슬롯 비충돌, 204개 프로필 스포일러 억제) |
| `tests/hypav3-and-retrieval.test.cjs` | 3 | 12 / 12 | UMD 로드, BM25 + 2~3그램 코사인 + `simpleRRF`, `HypaV3Engine` 격리/그룹 복제/메트릭/폴백 |
| `tests/installer.test.cjs` | 0 *(top-level)* | 4 / 4 | 얇은 패치, 21개 `RENDERER_SCRIPTS` 순서, 멱등 재설치, 바이트 단위 언인스톨, `credentials.cjs`, `snapshot-store.cjs` |
| `tests/main-and-risup.test.cjs` | 0 *(top-level)* | 14 / 14 | 공식 `rpack_map.bin` `.risup`/`.risupreset` `0x78` 자동 감지/AES-256-GCM 라운드트립, `CredentialStore` 영속화, Copilot/OpenAI/Gemini 라우팅, `PromptItem[]` 6종 & 매크로 |
| `tests/prompt-and-profiles.test.cjs` | 3 | 9 / 9 | `ConditionEval`, `ProfileCompiler` 4단계 병합, `ExtensionRegistry` 우선순위·예외 격리 |
| `tests/session-and-adapters.test.cjs` | 7 | 9 / 9 | `StateReader`, `WardrobeWatcher` (`preserveExistingEquipped`), `SceneDetector`, `UIAdapter`, `SaveHook` (`loadGameFromSlot` `slotKey`), `Bootstrap` (`lastInspectorPayload` `aux` 격리 & `NPC First` 갱신) + 6종 UI 모듈 DOM/키보드 격리 |
| `tests/wardrobe-and-ledger.test.cjs` | 4 | 13 / 13 | `ITEM_FLAG_NO_REMOVE` 가드, 5종 해제 경로 + 60m 쿨다운, Crew 4단계 체크, `turnDeltaSnapshot` 롤백(`alert_clear` 포함), `SessionController` |
| **합계 (8개 파일)** | **23** | **70 / 70** | **실패 0 / 건너뜀 0 / 취소 0** |

---

## 5. 인스톨러 & 읽기 전용 무결성 확인

- **인스톨러/언인스톨러 (`install.py`, `Install.cmd`, `Remove.cmd`)**:
  - `Install.cmd` / `Remove.cmd`는 순수 ASCII(`chcp 65001`, `PYTHONUTF8=1`)로 작성되어 한글 경로 및 공백 경로(`F:\내 드라이브\작업 폴더\...`)를 안전하게 처리한다.
  - `install.py`는 `<appDir>/main.js`, `preload.js`, `index.html` 3개만 마커 패치하고, 최초 원본을 `.tits-ai-mod-backup/` + `manifest.json`에 보존해 멱등 재설치 및 바이트 단위 완벽 복원을 수행한다.
  - 게임 번들(`main.*.js`, `content_*.js`, `vendors.*.js`, `runtime.*.js`) 및 바닐라 세이브(`GameData/*.json`)는 일절 수정하지 않는다.
- **대상 폴더 무결성 검증**:
  - `F:\내 드라이브\작업 폴더\TiTS-0.9.170`: 완전 읽기 전용 유지 (미수정).
  - `F:\내 드라이브\작업 폴더\coc2-ai-mod`: 완전 읽기 전용 유지 (미수정).
  - `F:\내 드라이브\작업 폴더\TiTS-0.9.170-MOD`: `install.py status` 기준 미설치(클린 상태)이며, `main.js` / `preload.js` / `index.html` SHA-256 해시가 바닐라 `TiTS-0.9.170`과 바이트 단위 100% 일치함 검증:
    - `main.js`: `CBB72544F3194FF5F7A86A0B88FC022632C7A3BBEEA40CB25C67974CBD48E844`
    - `preload.js`: `09AA188A4764EFE423AB4B8CF0836D25D41F591E6218C33CD1AD83B47017E275`
    - `index.html`: `DF410347605C61AE917D8B30706B45B4A032A52C5E528DE8CA72333F0BF407AE`

---

## 6. 보류된 Phase 2 (버려진 정거장 정착지 모드) 인계 사항

Phase 2 구현 시 AI 모드 코어를 수정하지 않고 아래 예약 지점을 통해 결합한다.

1. **런타임 확장 등록 API (`src/core/extension-registry.js`)**:
   - `globalThis.TiTSAI.registerExtension(provider)` / `unregisterExtension(id)`
   - 6종 훅: `getExtraLocations`, `getExtraContextBlocks`, `getCharacterMetadata`, `onLockAttemptFailed`, `onTurnApplied`, `canChangeCrewOutfit`
2. **UI 및 데이터 연동 지점**:
   - `SceneDetector`의 정착지 위치/거주자 확장 (`getExtraLocations`)
   - `RisuPromptEngine` `lorebook` 블록 자동 주입 (`getExtraContextBlocks`)
   - `ProfileCompiler` 4순위 확장 메타데이터 (`getCharacterMetadata`)
   - `WardrobeStore` 해제 실패 알림 연계 (`onLockAttemptFailed`) 및 동료 복장 제약 (`canChangeCrewOutfit`)
   - `SessionController` 턴 반영 후 정착지 플래그 연계 (`onTurnApplied`)
   - `StudioModal` `진단/세이브` 탭에 등록된 `ExtensionProvider` 현황 표시 구현 완료
