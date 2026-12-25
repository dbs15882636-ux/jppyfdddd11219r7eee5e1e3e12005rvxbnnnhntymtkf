# RisuAI 호환 프롬프트 엔진 · HypaMemory v3 · Request Inspector 기획

- **문서 버전**: `v1.1 (Track A Implemented)`
- **상위 문서**: [00-MASTER-PLAN.md](./00-MASTER-PLAN.md)
- **참조 기준**: `kwaroran/Risuai` 원본 소스 (`BotSettings.svelte`, `PromptSettings.svelte`, `PersonaSettings.svelte`, `OtherBotSettings.svelte`, `src/ts/process/prompt.ts`, `src/ts/process/memory/hypav3.ts`)

---

## 1. 설계 철학 (100% 투명성 + 원본 충실성)

1. **숨겨진 프롬프트 0%**: 시스템 지시, 출력 형식 가이드, 상태 변화 추출 지시(`DEFAULT_INLINE_DELTA_PROMPT`, `DEFAULT_AUX_EXTRACTION_PROMPT`), 요약/재요약 프롬프트까지 모두 UI에서 열람·편집 가능하다.
2. **언어 강제 문구 미삽입**: 내장 기본 템플릿은 영문 기준으로 작성하며, 한국어 등 출력 언어 강제 지시는 코드 어디에도 내장하지 않는다.
3. **생성 파라미터 기본 비활성화**: `sendSamplingParams` 기본값은 `false`이며, `llm-client.cjs`는 `sendSamplingParams === true`일 때만 `temperature`, `top_p`, `frequency_penalty`, `presence_penalty`를 API 요청 본문에 포함한다.
4. **메인 / 보조 모델 분리**: 롤플레이 응답(`role: 'main'`)과 HypaMemory v3 요약·재요약 및 보조 추출(`role: 'aux'`)을 독립된 공급자/모델로 라우팅할 수 있다.

---

## 2. `[채팅 봇]` (`BotSettings` + `PromptSettings` 대응)

### 2.1 공급자 & 모델 라우팅 (`src/main/llm-client.cjs`, `src/main/credentials.cjs`, `src/main/index.cjs`)
- **지원 공급자**:
  1. **GitHub Copilot**: OAuth Device Flow (`CLIENT_ID = "Iv1.b507a08c87ecfe98"`, `vscode/1.96.0`, `copilot-chat/0.24.0`, 세션 토큰 `expiresAt - 90` 자동 갱신)
  2. **OpenAI 호환 API**: HTTPS 강제 (`localhost`/`127.0.0.1`/`[::1]` HTTP 예외 허용, URL 내 자격증명 금지)
  3. **Google Gemini API**: `generateContent` 요청 포맷 및 모델 목록 조회 지원
- **자격증명 보안**: `src/main/index.cjs`가 `CredentialStore` (`src/main/credentials.cjs`)로 `credentials.enc.json` 영속화를 통합 관리하며, `.bak` 백업 회전 + Windows DPAPI (`System.Security` `ProtectedData`, `DataProtectionScope::CurrentUser`, `windowsHide: true`, `timeout: 10000`) 암호화 저장 및 DPAPI 불가 환경 시 `sessionOnly` 인메모리 폴백을 제공한다.
- **3-슬롯 토큰 관리 (`main` / `aux` / `shared`)**:
  - `resolveTokenWithFallback`: `aux` 요청 시 `aux → shared → main` 순, `main` 요청 시 `main → shared` 순으로 폴백 조회.
- **상태 변화 추출 모드 (`settings.stateExtractionMode`)**:
  - `'inline'`: 프리셋의 편집 가능한 `TiTS State Delta Format` (`isDeltaFormat: true`) 블록을 활성화해 메인 모델 응답 끝 `<tits_delta>{...}</tits_delta>`를 파싱.
  - `'aux'`: 인라인 지시 블록을 생략하고 메인 응답 직후 편집 가능한 `settings.auxExtractionPrompt`로 보조(`aux`) 모델에 상태 추출 요청(미설정/실패 시 비치명적 경고 토스트 후 정상 진행).
  - `'off'`: 자동 상태 추출 비활성화.

### 2.2 멀티 프리셋 & `.risup` / `.risupreset` 바이너리 코덱 (`src/main/risup-codec.cjs`)

외부 `npm` 패키지 없이 순수 Node `zlib` / `crypto` + 공식 `kwaroran/Risuai` 512바이트 `rpack_map.bin` (256바이트 인코드 + 256바이트 디코드 치환표) + 내장 MsgPack 인코더/디코더로 구현되었다.

```text
[Import]  바이너리 → buf[0] === 0x78 감지 (.risupreset: raw zlib / 그 외: decodeRPack)
          → zlib.inflateSync() → decodeMsgpack() → { presetVersion, type:'preset', preset|pres }
          → AES-256-GCM 복호화 (key: SHA-256("risupreset"), 12-byte zero IV, 16-byte tag)
          → decodeMsgpack() → Preset 객체

[Export]  Preset 객체 (WeakSet 순환 참조 가드로 임의 중첩 깊이에서 API 키/OAuth 토큰/패스워드 제거, 알 수 없는 필드 보존)
          → encodeMsgpack() → AES-256-GCM 암호화 (12-byte zero IV, 16-byte tag)
          → zlib.deflateSync() → (.risup: encodeRPack / .risupreset: raw zlib)
```

- **`.risup` / `.risupreset` 필드 지원**:
  - `promptTemplate` (`PromptItem[]`), `mainPrompt`, `jailbreak`, `globalNote`, `promptSettings` (`assistantPrefill`, `postEndInnerFormat`, `sendChatAsSystem`, `sendName`, `utilOverride`, `trimStartNewChat`) 완전 지원.
  - `formatingOrder`, `promptPreprocess`, `presetRegex`, `lua`, `customFlags` 및 미지의 확장 필드는 Round-trip 유실 없이 보존.
  - `temperature`, `topP`, `frequencyPenalty`, `presencePenalty`는 Import 시 보존하되 `sendSamplingParams: false`로 기본 비활성화.

### 2.3 `PromptItem[]` 6종 블록 스택 (`src/core/risu-prompt-engine.js`)

| 블록 `type` | 세부 필드 | 역할 |
|---|---|---|
| `plain` / `jailbreak` / `cot` | `type2`: `'normal' \| 'globalNote' \| 'main'`, `text`, `role`: `'system' \| 'user' \| 'bot'`, `name?`, `enabled?`, `isDeltaFormat?` | 고정 지시문, 시스템 프롬프트, 탈옥/문체 지시, 글로벌 노트, 편집 가능한 TiTS 상태 추출 지시 |
| `chatML` | `text`, `name?`, `enabled?` | `<\|im_start\|>role\n...<\|im_end\|>` 파싱 후 개별 메시지로 전개 |
| `persona` / `description` / `lorebook` / `postEverything` / `memory` | `innerFormat?`, `role2?`, `name?`, `enabled?` | 동적 컨텍스트 삽입 (`description`: 조건부 프로필+Dynamic Profile+Crew 의상, `lorebook`: 유저 로어+`ExtensionRegistry.getExtraContextBlocks`, `memory`: `HypaV3Engine.compileMemoryContext` 결과) |
| `authornote` | `innerFormat?`, `defaultText?`, `role2?`, `name?`, `enabled?` | 장면별 작가 노트 |
| `chat` | `rangeStart`, `rangeEnd` (`number \| 'end'`), `chatAsOriginalOnSystem?`, `name?`, `enabled?` | 최근 대화 로그 슬라이스 주입 |
| `cache` | `name`, `depth`, `role`: `'user' \| 'assistant' \| 'system' \| 'all'`, `enabled?` | 캐시 포인트 메타데이터 부착 (`stripCacheMetadata`가 OpenAI/Gemini 전송 전 안전 제거) |

- **`buildPrompt(options)` 반환 계약**:
  - `{ messages, trace, warnings, totalTokens, cacheHints }` 반환.
  - `trace`: 각 메시지별 `{ index, role, sourceTag, blockName, tokens, cachePoint? }` 추적 정보.
  - `warnings`: `system` 메시지가 비-`system` 메시지 뒤에 오는 경우 `SYSTEM_AFTER_NON_SYSTEM` 경고 배열을 생성하며, **메시지를 임의로 재정렬하지 않는다**.

---

## 3. `[페르소나]` & 11종 TiTS 실시간 매크로 · 통일 PC 프로필 (`v1.1`)

`BUILTIN_MACROS` (대소문자 무시, 2패스 전개):

| 매크로 | 치환 내용 |
|---|---|
| `{{char}}` | 현재 대화 상대 이름 (그룹 시 동석자 쉼표 연결) |
| `{{user}}` | 활성 페르소나 `username` (미설정 시 `pc.short`) |
| `{{persona}}` | 활성 페르소나 `personaPrompt` |
| `{{tits_pc_meta}}` | NPC 메타 라인과 동일 형식 (`Race: ... \| Gender: ... \| Pronouns: ... \| Class: ... \| Level: ... \| Location: ... \| Time: ...`) |
| `{{tits_pc_body}}` | 바닐라 실시간 PC 신체 외형 (`- ` 불릿 라인) |
| `{{tits_pc_outfit}}` | PC 옷장 `useWardrobeProjection` ON 시 선택 코디+잠금 상태, OFF 시 실제 바닐라 장비 (`- ` 불릿 라인) |
| `{{tits_pc_status}}` | PC 레벨·HP·Lust·주요 스탯·바닐라 상태효과 (`- ` 불릿 라인) |
| `{{tits_location}}` | 현재 행성·구역·방 이름 (`ExtensionRegistry.getExtraLocations` 포함) |
| `{{tits_time}}` | 현재 인게임 날짜·시간 (`Day X, HH:MM`) |
| `{{tits_crew_outfits}}` | 동석한 Crew의 개별 옷장 복장·`fittedBy`·잠금 상태 (`- ` 불릿 라인) |
| `{{tits_active_ledger}}` | 참여자(`participants`) 가시성 필터 통과 `mark` + 일시 효과 + 활성 퀘스트 (`private` 트레잇 절대 비노출, `- ` 불릿 라인) |

### 통일된 `TiTS Live Context` (`globalNote`) 블록 형식 (`v1.1`)
NPC 블록(`=== [CHARACTER 1: ...] ===`)과의 혼동을 방지하기 위해 기본 `default` 프리셋의 `TiTS Live Context` 블록을 아래와 같이 통일했다(`migrateDefaultLiveContextBlock`으로 미수정 레거시 텍스트 자동 업그레이드):

```text
=== [PLAYER CHARACTER: {{user}}] ===
{{tits_pc_meta}}
Appearance:
{{tits_pc_body}}
Equipped Outfit:
{{tits_pc_outfit}}
Status & Stats:
{{tits_pc_status}}
Active Ledger (Traits / Marks / Temp Effects / Quests):
{{tits_active_ledger}}

=== [CREW OUTFITS] ===
{{tits_crew_outfits}}
```

---

## 4. `[기타 봇]` — 원본 RisuAI HypaMemory v3 (`src/core/hypav3-engine.js`)

### 4.1 `HypaV3Preset` & `HypaV3Settings` (`.json` 무손실 입출력)
`importPresetJson` / `exportPresetJson` / `exportPresetObject`는 알 수 없는/실험적 필드를 상위 객체와 `settings` 객체 양쪽 모두에서 손실 없이 보존한다.

- `settings` 구현 필드: `summarizationModel`, `summarizationPrompt`, `reSummarizationPrompt`, `memoryTokensRatio` (`0.2`), `extraSummarizationRatio` (`0`), `maxChatsPerSummary` (`6`), `recentMemoryRatio` (`0.4`), `similarMemoryRatio` (`0.4`), `enableSimilarityCorrection`, `preserveOrphanedMemory` (`true`), `processRegexScript`, `doNotSummarizeUserMessage`, `summaryChunkSeparator` (`"\n\n"`), `queryChatCount` (`4`), `alwaysToggleOn` (`true`).

### 4.2 `compileMemoryContext` 예산 할당 & `metrics` 추적
`compileMemoryContext(charId, queryText, budgetTokens, preset, retriever)` 동작:
1. 총 메모리 예산 = `Math.floor(budgetTokens * clamp01(settings.memoryTokensRatio))`.
2. **`isImportant: true` 요약 우선 배치** → `metrics.lastImportantSummaries` 기록.
3. 잔여 예산을 `recentMemoryRatio`(최신 청크), `similarMemoryRatio`(`queryChatCount`개 최근 발화 기반 `local-retrieval.js` 검색 결과), 잔여 랜덤/탐색 슬롯에 배분하며 버킷 간 중복 인덱스를 제거하고 `metrics`(`lastRecentSummaries`, `lastSimilarSummaries`, `lastRandomSummaries`)를 갱신한다.

### 4.3 캐릭터별 독립 기억, 그룹 복제 & 요약 트리거
- **엄격한 `charId` 격리**: `stores[charId.toLowerCase()]`마다 독립된 `chatLog[]`, `summaries[]`, `categories[]`, `metrics`를 보유한다.
- **그룹 턴 복제 & 편집/삭제 동기화**: `recordTurn`은 `participants[]`의 모든 캐릭터 로그에 동일 `turnId` 턴을 기록하고, 비참여 캐릭터에는 절대 기록하지 않는다. `editTurn` / `deleteTurn` 역시 모든 참여자 로그에 동시 반영한다.
- **요약 트리거 (`shouldTriggerAutoSummarize`)**:
  1. `Finish`: 미요약 대상 턴 존재 시 항상 자동 실행.
  2. `Return`: `autoSummarizeOnReturn === true`일 때만 실행.
  3. 대화 중 턴 누적: 미요약 eligible 턴 수 > `maxChatsPerSummary * (1 + extraSummarizationRatio)`.
  - `doNotSummarizeUserMessage` 및 `summaryChunkSeparator` 준수.
  - `aux` 미설정/실패 시 예외로 대화를 중단하지 않고 비치명적 경고만 반환하며 턴 로그를 보존한다.

### 4.4 로컬 경량 검색 엔진 (`src/core/local-retrieval.js`)
- **토크나이저**: Unicode NFKC 정규화 + 소문자 영문/숫자/한글 단어 추출(`[\p{L}\p{N}]+`), 문자 `2~3-gram` 추출(1글자 토큰 보존).
- **스코어러 1 (BM25)**: `k1 = 1.5`, `b = 0.75`.
- **스코어러 2 (문자 2~3-gram 코사인 유사도)**: 한국어 조사 변화·어형 변화·오탈자 대응.
- **랭킹 융합 (`simpleRRF`)**: `score(d) = sum(1 / (k + rank_i(d)))` (`k = 60`, 리스트 내 중복 제거).

### 4.5 HypaMemory 관리 모달 (`src/ui/studio-modal.js`)
`[기타 봇 (HypaV3)]` 탭의 `🧠 Open HypaMemory Manager` 버튼으로 실행:
- 캐릭터 선택 드롭다운 및 현재 `metrics` (`Important`, `Recent`, `Similar`, `Random` 인덱스 목록) 배지 표시
- 요약 청크별 출처 배지(`important`/`recent`/`similar`/`random`), 본문 직접 편집, 삭제, **`★ Pinned` (`isImportant`) 토글**, 카테고리 생성 및 할당
- 상단 액션 바: `[Summarize Now]`, `[Re-summarize Selected (N)]`, `[Rebuild Local Index]`

---

## 5. Request Inspector (`src/ui/inspector-modal.js`)

`F8` 대화 바의 `🔍 Inspector` 버튼 및 `F9` AI Studio `Inspector` 탭에서 공유 `renderInspectorView`를 사용한다.
- 메시지 역할별 색상 구분(`system` 보라 / `user` 파랑 / `assistant` 금색), 출처 태그(`sourceTag`, `blockName`), 메시지별 및 합계 추정 토큰 수 표시
- `SYSTEM_AFTER_NON_SYSTEM` 감지 시 상단 `⚠ System Order Warning` 배지 표시
- 메시지 내용 인라인 수정 후 **`Send Modified (One-Shot)`** 단발 재전송 (원본 프리셋 비변경)
- **`View Raw JSON` / `Hide Raw JSON`** 토글 및 **`Copy JSON`** 버튼으로 직전 요청·추적·경고·응답 원문 즉시 확인
