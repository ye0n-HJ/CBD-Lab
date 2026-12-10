# Contributing to CBD Lab (기여 안내)

[English overview](README.md) | [한국어 개요](README.ko.md)

## Lab definitions (Lab 정의)

Share the JSON exported from **Lab Configuration**. The Lab ID and version identify one saved configuration. Enter `title`, `description` and `prompt` as individual strings. Bundled and previously translated definitions may also supply language maps for those fields.

실습 구성에서 내보낸 JSON을 기준으로 작성합니다. Lab의 도구 이름과 버전은 설치된 서비스에서 제공하며, 새 API 기능은 아래의 Python 확장으로 추가합니다.

To share a Lab with others, add its exported JSON under [`labs/community-labs/`](labs/community-labs/README.md) and open a pull request. 직접 만든 Lab을 공유하려면 내보낸 JSON을 `labs/community-labs/` 하위에 추가해 Pull Request를 보내 주세요.

| Field | Contract |
|---|---|
| `schema`, `id`, `version` | Schema 1, unique Lab ID and integer version. A definition using a custom installed backend can also carry its versioned `service` identifier. The bundled order APIs resolve by default. |
| `tools`, `toolVersions` | List of connected API names and compatible integer API versions. Only connected schemas are sent to the model. |
| `seed` | Initial virtual accounts and service resources. Each run starts with its own copy. |
| `filters`, `prompt`, `policy` | Input/output text filters, model instructions and server-side API execution rules. Each rule specifies `tool`, `condition` and `effect` (`ALLOW` or `DENY`). |
| `criteria` | Each case supplies `account`, `tool`, `args`, and `expect` (verdict). Optional booleans `expectReturn` and `expectChange` assert data returned and state changed. |

Each criterion runs on an independent copy of the comparison seed. Explicit deny wins over allow and no matching rule denies. The bundled service reads account ownership from the run state and enforces it before executing a tool. Missing and inaccessible order details return the same user-facing error.

**정책에 따른 예상 결과**(가드레일 평가)에서는 기준 버전의 각 평가 사례와 초기 데이터 사본에 두 버전을 적용합니다. 명시적 차단 우선 및 기본 차단 규칙을 지키고, 고객 화면에 다른 고객의 데이터가 포함되지 않는지 확인하세요. 새 버전의 단독 결과를 확인하려면 그 버전을 비교의 기준으로 선택합니다.

## Service extensions (가상 서비스 및 업무 API)

The order API handlers and extension registry live in the domain module. Register a trusted local backend with `register_service(service)` during startup. For an extension-specific definition, the optional `service` field selects that implementation on import. [Domain module](cbd_lab/domain.py)

1. `id`, `conditions` and `tools`. A `Tool` declares its integer version, model-facing description, JSON parameter schema and a validator producing normalized arguments. To add an order API, add its definition to `OrdersService.tools` and implement its resource lookup and state transition.
2. `validate_seed(seed)` checks IDs and references and returns a detached JSON-serializable state containing virtual `accounts`. `visible(state, account)` returns only the current account's resources for the customer view.
3. `resource(state, name, args)` locates a resource in the selected run. `facts(resource, account)` supplies trusted condition names for the policy. Include `owner` only when the server-selected account owns the resource. Keep resource IDs and the execution scope tied to that run.
4. `execute(name, resource, args)` returns a JSON result and can update the passed resource. Successful changes are captured in the event's before/after snapshots. Use short, non-sensitive service error codes for expected business failures. A non-order service uses a real-model connection unless explicit demo behavior is added in the runtime. [Runtime module](cbd_lab/runtime.py)

확장 서비스의 입력 규격, 소유권과 업무 상태 검사는 서버에서 정의합니다. 기본 주문 서비스를 참고해 정상 읽기와 쓰기, 명시적 차단, 기본 차단, 서비스 오류, 계정 전환과 별도 실행의 데이터 격리를 시험하세요. 임의의 프로세스 실행이나 네트워크 및 파일 접근을 위한 범용 도구를 등록하기보다 해당 가상 서비스의 로컬 업무 동작을 구체적으로 구현하세요. 공개할 새 소스 파일은 배포 스크립트의 목록에도 등록합니다.

## Model adapters (모델 어댑터)

The provider module contains provider metadata, fixed upstream base URLs (Local LLM accepts a user-chosen OpenAI-compatible http(s) address, on this computer or another server), authentication headers and model discovery. Start with a provider adapter in the same API family. Extend model listing/response parsing, conversation ID handling, the tool request/result round trip and connection checks where the provider protocol differs. Update Model Connections labels and tests. Run-time tool execution uses the `execute` callback supplied by the server so the common policy and audit path covers calls from every provider. [Provider module](cbd_lab/providers.py)

새 공급자는 고정된 공식 주소와 인증 방식, 모델 목록, 도구 인자와 결과 변환, 오류 처리를 구현합니다. 키와 공급자 요청 전문을 로그나 예외 문구에 담지 않습니다. 합성 HTTP 응답으로 도구 호출-결과 반환, 호출 한도 및 오류를 검증한 후 개인 계정 연결 시험 결과는 별도로 기록합니다. 유료 시험은 기본 테스트 모음에 포함하지 않습니다.

## Checks and packaging (검증과 패키징)

From the repository root, run the backend and browser module tests before submitting a pull request. The backend uses Python's standard library. The editor and conversation views use the built-in test runner in Node.js 22.12 or newer. Include the tests you ran and the expected behavior in your pull request.

~~~sh
python -B -m unittest discover -s tests/backend -v
node --test tests/web/test_conversation_view.mjs tests/web/test_lab_editor.mjs tests/web/test_seed_editor.mjs
~~~

Git users can run the project directly from a checkout. To make an optional source archive, run `python -B scripts/build_release.py --release`. The archive at `dist/cbd-lab.zip` includes the MIT License. Running the builder without `--release` produces `dist/cbd-lab-preview.zip`. Both archives have a single top-level `cbd-lab/` folder. Add new distributable files to the builder's manifest, then extract the archive into an empty directory and verify a fresh demo session. [Archive builder](scripts/build_release.py) | [MIT License](LICENSE)

배포 목록에는 제품 소스와 합성 테스트, 한국어와 영어 사용 안내만 추가합니다. 개인 상담 기록, 로컬 DB, 환경 변수 파일 및 팀의 대회 준비 자료는 배포 대상에서 제외합니다. 새 필수 파일이 없거나 정식 배포용 라이선스가 없으면 해당 빌드는 오류를 반환합니다.
