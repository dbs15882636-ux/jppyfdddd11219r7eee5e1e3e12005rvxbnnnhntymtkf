# TiTS AI Mod — 마스터 기획안 (Phase 1)

- **문서 버전**: `v1.1 (Track A Implemented · Track B Spec Locked)`
- **작성일**: 2026-12-25
- **대상 게임**: `TiTS 0.9.170+` (검증 빌드: `TiTS.exe 0.9.170.7343`, `Electron 17.4.7`, `Chromium 98.0.4758.141`, `Node v16.13.0`, `asar: false`)
- **상태**: Phase 1 (`v1.0`) + Track A (`v1.1` UI/프롬프트 통일) 구현 및 설치 완료 · Track B (`v1.1` 전수 카탈로그 & 고품질 프로필) 기획 확정/착수 대기
- **프로젝트 경로**: `tits-ai-mod/`
- **체크포인트**: [CHECKPOINT-v1.0.md](./CHECKPOINT-v1.0.md)

---

## 1. 프로젝트 비전 & CoC2 경험 기반 6대 설계 원칙

이전 `coc2-ai-mod` 프로젝트에서 얻은 장점(가벼운 대화 연동, 업데이트 내성, 세이브 무오염 사이드카, 조건부 캐릭터 프로필)은 계승하고, 아쉬웠던 점(초기 기획 부재로 인한 수정 어려움, 컨텍스트 불투명성과 성인 씬으로 인한 일상 대화 검열 전염, 기억 혼동, 불편한 패널 UI)을 구조적으로 해소한다.

1. **설계 우선 (Design-First) & 단일 진실 공급원**
   - 코드 한 줄을 작성하기 전에 기획안 문서 세트(`docs/00`~`04`)를 완성·확정하고, 구현 이후 문서와 코드가 1:1로 일치하도록 `v1.0`으로 갱신·동기화했다.
2. **3계층 독립 구동 구조**
   - 구동 우선순위: **`원본 TiTS` → `정착지 모드 (Phase 2)` → `AI 모드 (Phase 1)`**
   - AI 모드는 원본 TiTS 단독 위에서도 완전히 작동하며(`ExtensionRegistry` 빈 레지스트리 상태), 추후 정착지 모드는 AI 없이도 스크립트 기반으로 단독 작동하도록 설계한다.
   - 두 모드를 함께 사용하면 `ExtensionProvider` 계약을 통해 AI 모드의 관계성·기억·옷장·원장 기능이 정착지 환경과 자연스럽게 결합된다.
3. **업데이트 내성 (Update-Resilient) & AI 모드 단독 시 바닐라 세이브 100% 무오염**
   - AI 모드는 게임 번들(`main.*.js`, `content_*.js`, `vendors.*.js`, `runtime.*.js`)을 수정하지 않고 `main.js`, `preload.js`, `index.html` 3개 진입 파일만 얇게 패치한다.
   - AI 모드의 모든 상태는 외부 사이드카 스냅샷(`userData/tits-ai-mod/snapshots/`)에 복합 `(slotKey, fingerprint)` 및 세이브 지문(`fingerprint`)으로 바인딩하여, 게임이 업데이트되어도 동일 세이브에 모드만 재설치하면 그대로 작동한다.
   - 외부 `npm` 의존성 0개(순수 JS 및 Node 내장 모듈만 사용)로 `node_modules` 없이도 즉시 구동된다.
   - *(참고: 추후 Phase 2 정착지 모드는 일반 게임 모드와 동일하게 원본 게임을 확장·덮어쓰는 방식이며 세이브 변경이 발생한다.)*
4. **프롬프트·컨텍스트 100% 투명성**
   - RisuAI의 `[채팅 봇]` / `[페르소나]` / `[기타 봇]` 설정 구조를 채택하고, **Request Inspector**로 API 전송 직전 최종 프롬프트와 출처(`trace`)·시스템 순서 경고(`warnings`)를 열람·단발 편집·재전송할 수 있다.
   - 숨겨진 하드코딩 프롬프트 0%를 원칙으로 하며, 상태 추출(`stateExtractionMode: 'inline' | 'aux' | 'off'`)·요약(`summarizationPrompt`)·재요약(`reSummarizationPrompt`) 프롬프트도 전부 편집 가능한 템플릿으로 노출한다.
   - 언어 강제 지시는 내장하지 않는다(기본 영문 템플릿, 한국어 출력 등 언어 제어는 유저가 프롬프트 설정으로 자유 지정).
   - 생성 파라미터(`temperature`, `topP`, `frequencyPenalty`, `presencePenalty`)는 기본 미전송(`sendSamplingParams: false`)이며 명시적 토글 시에만 페이로드에 포함한다.
5. **통제 불능의 창발적 재미 (자동 적용 + 3종 안전망)**
   - 대화 중 턴마다 승인 팝업/제안 배지 없이 아이템·트레잇·가시 각인·일시 효과·옷장 교체/잠금·퀘스트·관계 3지표가 **자동으로 부여/변경/제거**되고, `Finish`(또는 설정 시 `Return`) 시 요약이 자동 수행된다.
   - AI 환각·오작동에 대비해 ① 비간섭 **HUD 토스트 알림**, ② 메시지 리롤/삭제 시 **턴별 스냅샷(`turnDeltaSnapshot`) 롤백**, ③ UI 내 **GM 수동 편집/강제 해제**의 3종 안전망을 제공한다.
6. **캐릭터별 기억 격리 (원본 HypaMemory v3 충실 구현)**
   - 수백 명의 NPC를 다루는 TiTS 환경에 맞춰 **캐릭터(`charId`)별 독립 `chatLog[]` 및 독립 `HypaV3Data`**를 유지한다.
   - 그룹 대화(2인 이상 동석) 시에는 참여한 캐릭터들 각자의 로그에 해당 턴을 복제 기록하고, 편집/삭제 시에도 참여자 전체 로그에 동기화하여, 동석하지 않은 캐릭터에게 기억이 새어 나가는 현상을 구조적으로 차단한다.

---

## 2. 세이브별 사이드카 vs 전역 설정 분리 기준표

| 구분 | 저장 위치 | 포함 데이터 | 비고 |
|---|---|---|---|
| **세이브별 사이드카** | `userData/tits-ai-mod/snapshots/<hash>.json` + `snapshot-index.json` | • PC 옷장 (등록 아이템, 코디 프리셋, `useWardrobeProjection` ON/OFF, 잠금 상태)<br>• Crew 개별 옷장 (`charId`별 등록 의상, 착용 복장, `fittedBy`, 잠금 상태)<br>• AI 자동 원장 (`items`, `traits`, `tempEffects`, `quests`)<br>• 캐릭터별 채팅 로그 & 독립 `HypaV3Data` (요약·중요 핀·카테고리·`metrics`)<br>• 캐릭터별 `Dynamic Profile` (관계 3지표 `impression`/`credibility`/`deference`, `dynamicNotes`, `alertQueue`)<br>• 턴별 롤백 델타 스냅샷 (`turnDeltaSnapshots`, `alert_clear` 포함) | 세이브 슬롯 간 완전 격리. 복합 `(slotKey, fingerprint)` `slotBindings`로 슬롯 충돌 방지(최근 50개 보존 한도, `.tmp`→`rename` 원자적 저장 + `.bak` 복구) |
| **전역 설정** | `userData/tits-ai-mod/config/` | • RisuAI `[채팅 봇]` 프리셋(`presets/*.json`, `.risup`/`.risupreset` Import/Export) 및 `PromptItem[]` 템플릿<br>• `[페르소나]` 멀티 목록 (`personas.json`)<br>• `[기타 봇]` `HypaV3Preset` 목록 (`hypav3-presets.json`, `.json` Import/Export)<br>• API 공급자 설정 (`settings.json`), 메인/보조 모델 라우팅, 암호화 자격증명(`credentials.enc.json`, Windows DPAPI `main`/`aux`/`shared` 슬롯)<br>• 유저 커스텀 캐릭터 시트 및 프로필 오버라이드 (`config/profiles/*.profile.json`)<br>• HUD 환경 설정(토스트 지속시간, 단축키, `stateExtractionMode` 등) | 모든 세이브에서 공통 사용. 게임 업데이트·새 회차(`newGame`) 시작 시 그대로 유지 |

---

## 3. Phase 1 (AI 모드) 구현 마일스톤 완료 현황 (`M0` ~ `M6`)

| 단계 | 목표 | 구현 및 검증된 산출물 | 상태 |
|---|---|---|---|
| **M0** | 스캐폴딩, 인스톨러 & 메인 저장·보안 | `package.json`, `Install.cmd`/`Remove.cmd`/`install.py`(3개 진입 파일 얇은 패치, 21개 `RENDERER_SCRIPTS` 순서 주입, 바이트 단위 복원), `src/main/credentials.cjs`(DPAPI), `src/main/snapshot-store.cjs`(복합 `slotBindings` + `.bak` 복구 + 50개 보존 한도), `src/preload/bridge.cjs` (`window.titsAI`), `tests/installer.test.cjs` | ✅ 완료 |
| **M1** | LLM 라우터, `.risup` 코덱 & 프롬프트 엔진 | `src/main/llm-client.cjs`(Copilot OAuth / OpenAI / Gemini, Node 16.13 호환 `https` + 커스텀 취소 토큰, `sendSamplingParams` 기본 비활성), `src/main/risup-codec.cjs`(RPack/MsgPack/`0x78` zlib 자동 감지/AES-256-GCM), `src/main/index.cjs`(`titsai:*` IPC), `src/core/risu-prompt-engine.js`(6종 `PromptItem[]`, 10개 매크로, `{ messages, trace, warnings }`), `tests/main-and-risup.test.cjs` | ✅ 완료 |
| **M2** | 원본 HypaMemory v3 & 로컬 검색 엔진 | `src/core/hypav3-engine.js`(원본 알고리즘, `.json` 무손실 Import/Export, `compileMemoryContext`, `charId` 격리 & 그룹 복제/동기화, `aux` 폴백), `src/core/local-retrieval.js`(BM25 + 문자 2~3그램 코사인 + `simpleRRF`), `tests/hypav3-and-retrieval.test.cjs` | ✅ 완료 |
| **M3** | 프로필 추출기, 조건 평가 & 확장 레지스트리 | `tools/extract-tits-profiles.cjs`(204개 `initializeNPCs` 튜플 + 641개 Gallery 항목 파싱), `profiles/_SCHEMA.md` & `profiles/*.profile.json`(204개 생성, 컴파일 오류 0), `src/core/condition-eval.js`(`eval` 미사용), `src/core/profile-compiler.js`, `src/core/extension-registry.js`, `tests/prompt-and-profiles.test.cjs`, `tests/extractor.test.cjs` | ✅ 완료 |
| **M4** | 옷장, 해제불가 잠금, 원장 & 세션 컨트롤러 | `src/core/wardrobe-store.js`(PC/Crew 옷장, `ITEM_FLAG_NO_REMOVE` `vanillaLockInitialized`/`vanillaLockBroken` 가드, 5종 해제 경로 + `1d20 + Math.floor(stat/4) >= dc` + 60m 쿨다운, Crew 4단계 체크), `src/core/world-ledger.js`(참여자 인식 `{{tits_active_ledger}}`, `turnDeltaSnapshot` 역연산 및 `alert_clear` 복원), `src/core/session-controller.js`, `tests/wardrobe-and-ledger.test.cjs` | ✅ 완료 |
| **M5** | TiTS 어댑터 & 스타일 1 UI 통합 | `src/adapter/{state-reader,wardrobe-watcher,scene-detector,ui-adapter,save-hook,bootstrap}.js`(Webpack 비공개 `SaveManager` 우회 프로토타입 훅, `TT.outputParsed` 단행 HTML + `[`/`]` 이스케이프, `clearMenu()`+`clearOutput()`, `ui.isModalVisible()`, `Return` vs `Finish`), `src/ui/{hud-toolbar,chat-bar,wardrobe-drawer,ledger-drawer,inspector-modal,studio-modal}.js`(HypaMemory 관리 모달 포함, `data-tits-ai-mod="true"` 키보드 격리), `tests/session-and-adapters.test.cjs` | ✅ 완료 |
| **M6** | 문서 `v1.0` 확정 & 최종 검증 체크포인트 | `docs/00`~`04` `v1.0` 갱신, `docs/CHECKPOINT-v1.0.md` 작성, 전체 `npm test`(8개 파일 / 23개 스위트 / 70개 테스트 전원 통과) 및 무오염 검증 완료 | ✅ 완료 |

### `v1.1` 개선 트랙 (`Track A` · `Track B`)

| 트랙 | 내용 | 상태 |
|---|---|---|
| **Track A** | PC 프로필 형식 통일(`=== [PLAYER CHARACTER: {{user}}] ===`, `{{tits_pc_meta}}`, 미수정 레거시 `default` 프리셋 자동 마이그레이션), `Location × Category` 태그 기반 대형 캐릭터 피커 모달(`[👥 Browse]`/`[Group +]`), MMORPG 풀스크린 10슬롯 Wardrobe + 그리드 팝업 + 잠금 유형별(`electronic`/`biometric`→해킹, `mechanical`/`restraint`→락픽, `hybrid`→둘 다) 액션 팝업, MMORPG 풀스크린 Ledger (`npm test` 71/71 PASS, `TiTS-0.9.170-MOD` 설치 완료) | ✅ 완료 |
| **Track B** | 전수 캐릭터/아키타입 카탈로그(`tools/catalog-v1.1.json`), 5개 카테고리 우선순위(`Recruitable` > `Persistent NPC` > `Recurring Enemy` > `Boss` > `Generic Enemy`), Tier 1/2/3 깊이 기준(억지 패딩 금지, 원문 정독, 성인/변신/타우르 외형 전면 반영), 기존 204개 추출 오류 교정 및 누락 캐릭터(`Shock Hopper`, `Tivf`, `Jezzy`, `Hyraxi Alpha`, `Advanced Sexbot (A.H.S.)`, `The Twins` 등) 전수 작성 | 📋 기획 확정 · 착수 대기 |

---

## 4. Phase 2 (버려진 정거장 정착지 모드) 예약 요약 & 확장 훅 계약

Phase 2 상세 기획은 Phase 1 완료 후 별도 문서 세트로 작성하며, 현재 확정된 전제와 Phase 1에 구현 완료된 훅 계약은 다음과 같다.

- **해금 조건**: `Tarkus` 메인 폭탄 사건 해결 후 보상으로 **버려진 정거장(Abandoned Station)** 획득. (규모 조절을 위해 소행성 대신 정거장으로 확정)
- **핵심 콘셉트**: 우주선 Crew 수 제한·복귀 제약을 넘어, 동료(Crew)와 일회용 보스/NPC(감금·모집)를 한 정거장에 모아 생활시키는 거점 시뮬레이션. 관리 실패 시 동료/연인/배우자에 대한 NTR·타락 전개 가능.
- **이벤트 진행 리듬**: **방문 트리거 기반 이벤트 체인** — 이벤트 A를 본 뒤 `N시간/일` 경과 후 특정 위치를 방문해야 이벤트 B가 발생(미방문 시 미발동). 꼼꼼히 읽지 않으면 놓치기 쉬운 미세한 배리에이션과 2~3회 체크 성공/실패 분기로 암약 차단 또는 다음 이벤트 진행.
- **저작 툴 계획**: 기본 뼈대(blurb·기초 이벤트·대사·감금/모집 가능 캐릭터 정의)를 먼저 구축하고, 유저가 노골적 수위나 재미있는 이벤트로 손쉽게 교체·확장할 수 있는 편집 툴 제공.
- **Phase 2 정착지 합류 예정 VIP 6인 (`settlementCandidate: true`, Tier 1 우선 작성)**:
  - `Tivf` (`Zheng Shi`), `Hyraxi Alpha` (`Phaedra`), `Shock Hopper` (`Zheng Shi`), `Jezzy` (`Dhaal`), Kiroquest **`Advanced Sexbot (A.H.S.)`** (`KQ_MINIBOSS_DOWNED`), Kiroquest **`The Twins (Model 17 & Model 18)`** (`KQ_TWINS_DOWNED`).
  - 추후 Phase 2에서 이름 부여 및 정착지 설정이 추가되면 해당 6인의 프로필을 업데이트하여 연동한다.
- **Phase 1 구현 완료된 예약 인터페이스**: `src/core/extension-registry.js` 및 `globalThis.TiTSAI.registerExtension` / `unregisterExtension` ([01-TITS-ENGINE-AND-ARCHITECTURE.md](./01-TITS-ENGINE-AND-ARCHITECTURE.md#4-3계층-연동-계약-extensionprovider-api)). Phase 1 단독 실행 시 등록된 프로바이더는 `0`개이며 모든 호출은 안전한 no-op으로 동작한다.

---

## 5. 문서 목차 & `v1.0` 확정 검토 체크리스트

### 문서 구성
1. [00-MASTER-PLAN.md](./00-MASTER-PLAN.md) — 비전, 설계 원칙, 저장 분리, 마일스톤, Phase 2 예약 요약 *(현재 문서)*
2. [01-TITS-ENGINE-AND-ARCHITECTURE.md](./01-TITS-ENGINE-AND-ARCHITECTURE.md) — TiTS 0.9.170 실측 분석, 4계층 구조, 인스톨러/사이드카, `ExtensionProvider` 계약
3. [02-RISUAI-PROMPT-AND-HYPAMEMORY.md](./02-RISUAI-PROMPT-AND-HYPAMEMORY.md) — `[채팅 봇]`, `.risup`, `[페르소나]`, `[기타 봇]` HypaMemory v3, 로컬 검색, Request Inspector, HypaMemory 관리 모달
4. [03-GAMEPLAY-WARDROBE-LEDGER-AND-PROFILES.md](./03-GAMEPLAY-WARDROBE-LEDGER-AND-PROFILES.md) — PC/Crew 옷장, 해제불가 장비 & 해제 시도 알림 규칙, 자동 원장 & 안전망, 조건부 프로필
5. [04-UI-UX-AND-CHAT-FLOW.md](./04-UI-UX-AND-CHAT-FLOW.md) — HUD 툴바, 본문 통합 채팅(옵션 B), `Return`/`Finish` 경고, 드로어/모달 와이어프레임
6. [CHECKPOINT-v1.0.md](./CHECKPOINT-v1.0.md) — Phase 1 (`M0`–`M6`) 최종 구현·테스트·무오염 검증 체크포인트

### `v1.0` 확정 체크리스트 (검토 및 구현 검증 완료)
- [x] 6대 설계 원칙과 3계층 독립 구동 방향에 누락/충돌이 없는가? → `ExtensionRegistry` 0개 상태 단독 동작 및 4계층 UMD 분리 검증 완료.
- [x] 세이브별 사이드카 vs 전역 설정 분리 기준이 사용 패턴과 맞는가? → `snapshots/` 복합 `(slotKey, fingerprint)` + `config/` 전역 분리 구현 및 테스트 통과.
- [x] RisuAI `[채팅 봇]`/`[페르소나]`/`[기타 봇]` 및 HypaMemory v3 호환 범위에 빠진 기능이 없는가? → `.risup`/`.risupreset` 코덱, `PromptItem[]` 6종, `HypaV3Preset` `.json` 무손실 입출력, 로컬 검색(`BM25`+`2~3-gram`+`simpleRRF`), 관리 모달 전부 구현.
- [x] 옷장(PC/Crew), 복장 변경 체크, 해제불가 시도 실패 알림 규칙(해킹/힘 알림, 락피킹 무알림)이 의도와 일치하는가? → 5종 해제 경로, `1d20 + Math.floor(stat/4) >= dc`, 60분 락피킹 쿨다운, `ITEM_FLAG_NO_REMOVE` 1회 잠금 가드, Crew 4단계 체크 검증 완료.
- [x] 자동 적용 + 3종 안전망(토스트, 턴 롤백, GM 편집)으로 충분한가? → `turnDeltaSnapshot` 역연산(`alert_clear` 및 옷장 상태 포함)과 그룹 참여자 전체 동기화 테스트 통과.
- [x] `Return` vs `Finish` 경고 문구·시간 경과 처리·HUD 배치가 플레이 흐름에 편안한가? → `clearMenu()`+`clearOutput()`, `ui.isModalVisible()` 가드, `Return` 무경과 복원, `Finish` 경고 모달 + `processTime()` + `mainGameMenu()`, `data-tits-ai-mod="true"` 키보드 격리 구현 완료.
