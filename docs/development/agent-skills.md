# Skill và công cụ làm việc của dự án

Tra [8 quy tắc dự án theo chủ đề](../../AGENTS.md#quy-tac-du-an) khi chọn skill cho một thay đổi.

Repo chứa 32 skill có thể sử dụng và hai bản ghi module BMAD trong `.agents/skills/`. Bảng dưới mô tả khi nào chọn mỗi skill. Việc một skill có trong Git cho biết nó có sẵn cho người làm dự án. Lịch sử gọi từng skill trong một đợt làm việc cần bằng chứng từ phiên đó.

## Chọn quy trình, thiết lập và tuỳ chỉnh

| Skill | Khi sử dụng |
|---|---|
| [bmad](../../.agents/skills/bmad/SKILL.md) | Điểm vào BMAD, thiết lập hoặc sửa runtime và chọn quy trình theo mục tiêu. |
| [bmad-help](../../.agents/skills/bmad-help/SKILL.md) | Tra bước kế tiếp theo trạng thái initiative. |
| [bmad-customize](../../.agents/skills/bmad-customize/SKILL.md) | Tuỳ chỉnh hành vi của skill hoặc agent BMAD. |
| [bmad-project-context](../../.agents/skills/bmad-project-context/SKILL.md) | Đối chiếu hướng dẫn làm việc của agent với repo. |

## Phân tích và đặc tả

| Skill | Khi sử dụng |
|---|---|
| [bmad-brainstorming](../../.agents/skills/bmad-brainstorming/SKILL.md) | Tạo và khai triển phương án. |
| [bmad-forge-idea](../../.agents/skills/bmad-forge-idea/SKILL.md) | Kiểm tra giả định trước khi chọn ý tưởng. |
| [bmad-deep-recon](../../.agents/skills/bmad-deep-recon/SKILL.md) | Nghiên cứu chuyên đề hoặc tổng hợp báo cáo đã có. |
| [bmad-product-brief](../../.agents/skills/bmad-product-brief/SKILL.md) | Viết brief cho sản phẩm. |
| [bmad-prfaq](../../.agents/skills/bmad-prfaq/SKILL.md) | Viết thông cáo dự kiến và câu hỏi thường gặp để làm rõ giá trị. |
| [bmad-prd](../../.agents/skills/bmad-prd/SKILL.md) | Soạn hoặc kiểm tra yêu cầu sản phẩm. |
| [bmad-spec](../../.agents/skills/bmad-spec/SKILL.md) | Chuyển đầu vào thành đặc tả triển khai. |
| [bmad-ux](../../.agents/skills/bmad-ux/SKILL.md) | Ghi quyết định thiết kế và hành vi trải nghiệm. |
| [bmad-architecture](../../.agents/skills/bmad-architecture/SKILL.md) | Ghi quyết định kiến trúc và hợp đồng giữa các phần. |

## Lập kế hoạch, triển khai và kiểm tra

| Skill | Khi sử dụng |
|---|---|
| [bmad-create-epics-and-stories](../../.agents/skills/bmad-create-epics-and-stories/SKILL.md) | Chia yêu cầu thành epic và story. |
| [bmad-sprint-planning](../../.agents/skills/bmad-sprint-planning/SKILL.md) | Đánh giá sẵn sàng và lập trạng thái sprint. |
| [bmad-build](../../.agents/skills/bmad-build/SKILL.md) | Thực hiện story hoặc sửa lỗi đến bước kiểm chứng. |
| [bmad-build-auto](../../.agents/skills/bmad-build-auto/SKILL.md) | Chạy quy trình build một story tự động khi được chỉ định. |
| [bmad-qa-generate-e2e-tests](../../.agents/skills/bmad-qa-generate-e2e-tests/SKILL.md) | Bổ sung kiểm thử API và E2E cho chức năng đã triển khai. |
| [bmad-code-review](../../.agents/skills/bmad-code-review/SKILL.md) | Rà soát thay đổi mã và tổng hợp phát hiện. |
| [bmad-review](../../.agents/skills/bmad-review/SKILL.md) | Đánh giá tài liệu hoặc diff theo góc nhìn được chọn. |
| [security-audit](../../.agents/skills/security-audit/SKILL.md) | Rà soát bảo mật và ghi nhận phát hiện theo phạm vi công việc. |
| [handbook-sync](../../.agents/skills/handbook-sync/SKILL.md) | Phát hiện module `/handbook` bị ảnh hưởng sau thay đổi hệ thống và đồng bộ ảnh + nội dung theo phần. |
| [bmad-walkthrough](../../.agents/skills/bmad-walkthrough/SKILL.md) | Hướng dẫn người phụ trách đọc và kiểm một thay đổi. |
| [bmad-correct-course](../../.agents/skills/bmad-correct-course/SKILL.md) | Đề xuất điều chỉnh khi thay đổi ảnh hưởng sprint. |
| [bmad-retrospective](../../.agents/skills/bmad-retrospective/SKILL.md) | Tổng kết epic theo bằng chứng. |

## Vai trò và thảo luận

| Skill | Khi sử dụng |
|---|---|
| [bmad-agent-analyst](../../.agents/skills/bmad-agent-analyst/SKILL.md) | Phân tích nghiệp vụ và nhu cầu. |
| [bmad-agent-architect](../../.agents/skills/bmad-agent-architect/SKILL.md) | Làm việc theo vai trò kiến trúc sư. |
| [bmad-agent-dev](../../.agents/skills/bmad-agent-dev/SKILL.md) | Làm việc theo vai trò phát triển. |
| [bmad-agent-pm](../../.agents/skills/bmad-agent-pm/SKILL.md) | Làm việc theo vai trò quản lý sản phẩm. |
| [bmad-agent-ux-designer](../../.agents/skills/bmad-agent-ux-designer/SKILL.md) | Làm việc theo vai trò thiết kế trải nghiệm. |
| [bmad-advanced-elicitation](../../.agents/skills/bmad-advanced-elicitation/SKILL.md) | Đào sâu giả định và cải thiện kết quả vừa tạo. |
| [bmad-party-mode](../../.agents/skills/bmad-party-mode/SKILL.md) | Tổ chức thảo luận từ nhiều vai trò. |

## Cài đặt và nguồn phiên bản

- Hai bản ghi [bmod-core-tools](../../.agents/skills/bmod-core-tools/SKILL.md) và [bmod-method](../../.agents/skills/bmod-method/SKILL.md) mô tả module cho BMAD. Khi chọn công việc, dùng các skill ở bảng trên.
- Git quản lý nội dung các thư mục. Lock hiện ghi nguồn, commit và hash riêng cho sáu mục gồm `bmad`, `bmad-build`, `bmad-build-auto`, `bmod-core-tools`, `bmod-method` và `security-audit`. Muốn biết bản đã dùng của các skill còn lại, đối chiếu nội dung tại commit của repo. [Lock](../../skills-lock.json)
- Trên máy phát triển dùng BMAD, chuẩn bị `uv` và Node từ 22.20.0 cho Skills CLI. Quy trình `bmad setup` sinh runtime cục bộ trong `_bmad/`. Kết quả làm việc nằm trong `_bmad-output/`. Cả hai được Git bỏ qua. [Hướng dẫn dự án](../../AGENTS.md) · [Thiết lập BMAD](../../.agents/skills/bmad/references/setup.md)

## Danh sách Antigravity khai báo trong repo

Tệp `.agents/skills.json` chọn thêm 20 tên bằng `include_only` từ ba đường dẫn của Antigravity. Khi bàn giao máy phát triển, đối chiếu đường dẫn với bản cài của máy. Git có lưu manifest này, còn cây `.antigravity/` nằm ngoài cây file được theo dõi tại mốc đối chiếu. [Manifest](../../.agents/skills.json)

| Bộ công cụ | Thư mục mà manifest tham chiếu | Skill được chọn |
|---|---|---|
| Superpowers | `.antigravity/skills/obra__superpowers/skills` | `brainstorming`, `writing-plans`, `executing-plans`, `test-driven-development`, `systematic-debugging`, `verification-before-completion`, `requesting-code-review`, `receiving-code-review`, `finishing-a-development-branch`, `subagent-driven-development` |
| Engineering | `.antigravity/skills/mattpocock__skills/skills/engineering` | `codebase-design`, `domain-modeling`, `diagnosing-bugs`, `improve-codebase-architecture`, `to-spec`, `to-tickets`, `implement-spec` |
| UI/UX | `.antigravity/skills/nextlevelbuilder__ui-ux-pro-max-skill/.claude/skills` | `ui-ux-pro-max`, `design-system`, `ui-styling` |

Skill `plan:plan` được gọi từ plugin của Codex trong đợt lập kế hoạch này. Khi tái lập ở máy khác, kiểm tra plugin trong môi trường Codex của người làm việc. Hai bộ phận có vòng đời riêng là cài đặt công cụ trên máy phát triển và triển khai ứng dụng POS trên VPS.

## Công cụ ngoài thư mục skill của repo

Playwright CLI chạy suite E2E của web. Với kiểm tra tương tác có đăng nhập, quy ước workspace dùng Ego Lite. Graphify tạo bản đồ tra cứu cục bộ theo `.graphifyignore`. Khi xem DB qua DBHub, chọn nguồn `fnb_pos`, tra schema bằng `search_objects_fnb_pos` rồi mới dùng `execute_sql_fnb_pos` cho truy vấn đọc giới hạn kết quả. Đây là công cụ cho máy phát triển hoặc phiên hỗ trợ. VPS phục vụ POS dùng các phụ thuộc trong [hướng dẫn vận hành](../operations/git-and-vps-deployment.md). [Cấu hình Playwright](../../apps/web-app/playwright.config.ts) · [Quy tắc lập chỉ mục](../../.graphifyignore)
