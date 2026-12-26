# Tài liệu Kỹ thuật & Giải thích Cơ chế Game Pikachu (Onet) Online

Tài liệu này được viết theo hướng **giải thích từ gốc tới ngọn cho người học lập trình web & game real-time**. Mọi số liệu, tên hàm, tên sự kiện và cấu trúc dữ liệu đều bám sát 100% mã nguồn thực tế trong dự án (`FE/` và `BE/`).

---

## Mục lục

1. [Tổng quan kiến trúc hệ thống](#1-tổng-quan-kiến-trúc-hệ-thống)
2. [Cấu trúc dữ liệu & Thuật toán lõi Pikachu](#2-cấu-trúc-dữ-liệu--thuật-toán-lõi-pikachu)
3. [Kết nối mạng, Cold-Start & Quản lý trạng thái Online](#3-kết-nối-mạng-cold-start--quản-lý-trạng-thái-online)
4. [Quản lý Phòng chơi, Ghép trận & Vòng đời Trận đấu](#4-quản-lý-phòng-chơi-ghép-trận--vòng-đời-trận-đấu)
5. [Cơ chế thi đấu Real-time, Chống gian lận & Xếp hạng](#5-cơ-chế-thi-đấu-real-time-chống-gian-lận--xếp-hạng)
6. [Giao diện Frontend, Đồ họa, Âm thanh & Xoay ngang Mobile](#6-giao-diện-frontend-đồ-họa-âm-thanh--xoay-ngang-mobile)
7. [Bảng tra cứu toàn bộ sự kiện Socket.IO & Cấu trúc thư mục](#7-bảng-tra-cứu-toàn-bộ-sự-kiện-socketio--cấu-trúc-thư-mục)

---

## 1. Tổng quan kiến trúc hệ thống

### 1.1. Mô hình Client – Server (Server-Authoritative)

Game sử dụng mô hình **Server-Authoritative** (Server là nguồn chân lý duy nhất — *Single Source of Truth*):

- **Frontend (`FE/`, deploy trên Vercel)**:
  - React 19 + TypeScript + Vite + Tailwind CSS v4 + `socket.io-client`.
  - Chịu trách nhiệm **hiển thị giao diện**, phát **âm thanh**, vẽ **đường nối laser**, bắt thao tác click/chạm của người chơi và gửi yêu cầu (ví dụ: *"Tôi muốn ăn cặp `(r1, c1)` và `(r2, c2)`"*) lên Server.
  - Tự chạy engine cục bộ (`FE/src/engine/pikachu.ts`) khi người chơi chọn chế độ **Luyện tập Offline (9 màn)**.
- **Backend (`BE/`, deploy trên Render Free Tier)**:
  - Node.js + TypeScript + Express + Socket.IO (`BE/src/index.ts`, `BE/src/game/roomManager.ts`).
  - Lưu trạng thái phòng, hàng đợi ghép trận và danh sách người dùng online **trực tiếp trong RAM** (dùng `Map` và `Set` của JavaScript) để đạt độ trễ thấp nhất mà không cần cài thêm Redis hay Database ngoài ở giai đoạn MVP.
  - Toàn bộ logic quyết định thắng/thua, tính điểm, đếm ngược thời gian, kiểm tra đường nối hợp lệ, dồn ô (gravity) và đảo bảng (shuffle) trong chế độ Online đều do Server thực hiện. **Client không bao giờ được tự cộng điểm hay tự sửa bảng Online.**

```mermaid
flowchart LR
    subgraph Client["Frontend (Vercel - React + Vite)"]
        UI["UI & PikachuBoard (CSS Grid + SVG)"]
        Sound["SoundEffects (BGM + Web Audio)"]
        ClientSock["Socket.IO Client"]
        LocalEngine["Engine Offline (9 Màn)"]
    end

    subgraph Server["Backend (Render - Node.js + Socket.IO)"]
        HTTP["Express (/ , /health)"]
        SockSrv["Socket.IO Server (ping 8s / timeout 6s)"]
        RM["RoomManager (RAM State: Rooms, Queues, OnlineUsers)"]
        SrvEngine["Engine Core (BFS, Gravity, Shuffle)"]
    end

    UI <--> ClientSock
    UI --> Sound
    UI <--> LocalEngine
    ClientSock <-->|"WebSocket / Polling"| SockSrv
    ClientSock -.->|"GET /health (đánh thức Render)"| HTTP
    SockSrv <--> RM
    RM <--> SrvEngine
```

### 1.2. Hai thể thức thi đấu (Game Modes) & Quy mô phòng

Dự án hỗ trợ kết hợp linh hoạt giữa **2 thể thức** (`GameMode`) và **2 quy mô phòng** (`MaxPlayersOption: 2 | 4`):

| Thể thức (`mode`) | Cơ chế bảng | Trải nghiệm & Xung đột | Băng thông đồng bộ khi ăn cặp |
| :--- | :--- | :--- | :--- |
| **`shared`** (Chung 1 bảng – Tranh giành) | Tất cả người chơi (2 hoặc 4) nhìn **cùng 1 ma trận** `room.sharedBoard`. | Ai click nhanh hơn ăn cặp đó; ô vừa ăn biến mất ngay trên màn hình của mọi người. | Server chỉ cần gửi tọa độ 2 ô bị xóa + đường nối + danh sách điểm (`board` gửi kèm hoặc để client tự áp dụng gravity đồng nhất, trong code hiện tại gửi `board` trong payload). |
| **`dual`** (Bảng giống nhau – Đua tốc độ) | Lúc bắt đầu, Server tạo 1 ma trận gốc rồi **clone (sao chép sâu)** ra mỗi người chơi 1 bản `player.board` giống hệt nhau. | Công bằng tuyệt đối, không bị giật tay nhau. Ai xóa sạch bảng trước được `+500` điểm thưởng tốc độ, hoặc điểm cao hơn khi hết giờ thì thắng. | Server **tối ưu băng thông**: gửi `board` riêng cho người vừa ăn (`actorSocket`), còn các đối thủ khác chỉ nhận `board: null` + tỷ lệ `% hoàn thành` và điểm số mới. |

> **Tại sao giới hạn tối đa 4 người trên Render Free Tier?**
> Render Free Tier có 512 MB RAM và 0.1 vCPU chia sẻ. Với 4 người/phòng, số lượng kết nối đồng thời, tần suất broadcast `players_updated` và tính toán BFS/Shuffle trên bảng `9x16` vẫn giữ độ trễ mượt ở mức vài mili-giây mà không gây nghẽn Event Loop.

---

## 2. Cấu trúc dữ liệu & Thuật toán lõi Pikachu

Logic cốt lõi nằm ở [`BE/src/engine/pikachu.ts`](file:///e:/3.Coding/18.pikachu/BE/src/engine/pikachu.ts) và bản đồng bộ cho chế độ Offline tại [`FE/src/engine/pikachu.ts`](file:///e:/3.Coding/18.pikachu/FE/src/engine/pikachu.ts).

### 2.1. Ma trận có viền (Padded Matrix `11 x 18`)

- Bảng hiển thị thực tế có kích thước `DEFAULT_ROWS = 9` hàng × `DEFAULT_COLS = 16` cột = **144 ô** (tương ứng **72 cặp**, sử dụng 36 loại Pokemon có ID từ `1` đến `36`, mỗi loại xuất hiện 4 lần = 2 cặp).
- Để đường nối có thể **đi vòng ra mép ngoài** bảng mà không cần viết code `if/else` kiểm tra tràn biên, ma trận lưu trữ được bọc thêm 1 lớp viền `0` xung quanh, tạo thành mảng 2 chiều kích thước `(9 + 2) × (16 + 2) = 11 × 18`:
  - **Hàng `0` và `10`, Cột `0` và `17`**: Toàn bộ mang giá trị `0` (viền trống).
  - **Vùng chơi bên trong**: Hàng `1..9`, Cột `1..16`. Giá trị `0` nghĩa là ô đã bị ăn (trống), giá trị `1..36` là ID Pokemon.

### 2.2. Thuật toán tìm đường `findPath(board, p1, p2)` — 0-1 BFS

Luật Pikachu quy định 2 ô giống nhau nối được với nhau nếu có đường đi chỉ đi qua các ô `0`, với **tối đa 2 lần rẽ góc** (tức tối đa **3 đoạn thẳng**).

Thay vì dùng BFS thông thường (có thể tốn nhiều bước hơn khi tìm đường ít rẽ nhất), game sử dụng **0-1 BFS với hàng đợi hai đầu (Deque)** và lưu trạng thái theo hướng:

1. **Điều kiện lọc nhanh**:
   - `p1` và `p2` phải nằm trong vùng chơi (`1..9`, `1..16`), không trùng tọa độ, đều khác `0` và `board[p1.r][p1.c] === board[p2.r][p2.c]`.
2. **Mảng đánh dấu 3 chiều**:
   - `bestTurns[r][c][dir]` và `bestSteps[r][c][dir]` lưu số lần rẽ ít nhất (và số bước ít nhất nếu cùng số lần rẽ) để đi tới ô `(r, c)` theo hướng `dir` (`0: Lên`, `1: Phải`, `2: Xuống`, `3: Trái`).
3. **Cơ chế Deque (0-1 BFS)**:
   - Từ `p1`, đẩy 4 hướng ban đầu vào hàng đợi với `turns = 0`, `steps = 1`.
   - Khi mở rộng sang ô kế tiếp `(nr, nc)` theo hướng `nextDir`:
     - **Cấm quay đầu 180°** (`(dir + 2) % 4 === nextDir`) vì quay đầu tại chỗ là vô nghĩa.
     - Nếu `nextDir === dir` (đi thẳng): `nextTurns = turns` (chi phí rẽ = 0) → đẩy vào **đầu hàng đợi (`unshift`)** để ưu tiên đi thẳng trước.
     - Nếu `nextDir !== dir` (rẽ 90°): `nextTurns = turns + 1` (chi phí rẽ = 1) → nếu `nextTurns <= 2`, đẩy vào **cuối hàng đợi (`push`)**.
   - Chỉ được bước vào `(nr, nc)` nếu nó là đích `p2`, hoặc `board[nr][nc] === 0`.
4. **Truy vết & Làm gọn đường đi**:
   - Khi chạm `p2`, trả về mảng tọa độ `Point[]` gồm các **điểm góc (corners)** (đỉnh đầu, các điểm rẽ và đỉnh cuối) để Frontend vẽ các đoạn thẳng SVG sắc nét.

### 2.3. Kiểm tra hết nước đi (Deadlock) & Đảo bảng (Fisher-Yates)

Sau mỗi lần ăn cặp (và sau khi dồn ô theo quy luật màn chơi), Server gọi `ensurePlayableBoard(board)`:
1. `findAnyValidPair(board)`: Gom nhóm tọa độ các ô còn lại theo ID Pokemon (`1..36`), duyệt từng cặp cùng ID và gọi `findPath`. Chỉ cần thấy **1 cặp hợp lệ** là dừng ngay (trả về cặp đó — hàm này cũng dùng cho nút **Gợi ý / Hint**).
2. Nếu bảng còn ô (`remaining > 0`) nhưng không còn cặp nào nối được (**Deadlock**):
   - Gọi `shuffleBoardInPlace(board)`: Thu thập toàn bộ giá trị Pokemon đang có trên bảng (giữ nguyên vị trí các ô `0`, chỉ tráo giá trị tại các ô khác `0` bằng thuật toán **Fisher-Yates Shuffle**).
   - Lặp tối đa **60 lần** cho đến khi `findAnyValidPair(board)` tìm thấy ít nhất 1 nước đi hợp lệ.
   - Đánh dấu `shuffled = true` để Server/Client phát hiệu ứng thông báo tự động đảo bảng.

### 2.4. Quy luật 9 màn chơi (`applyLevelGravity(board, level)`)

Ngay sau khi xóa 2 ô `(r1, c1)` và `(r2, c2)` thành `0`, hàm `applyLevelGravity(board, level)` sẽ dồn các ô còn lại (khác `0`) trong vùng `1..9, 1..16` theo quy luật của màn hiện tại (`level` từ `1` đến `9`):

| Màn (`level`) | Tên quy luật | Cách xử lý trên ma trận |
| :--- | :--- | :--- |
| **1** | Đứng yên (Cổ điển) | Không làm gì, các ô giữ nguyên vị trí. |
| **2** | Rơi xuống dưới | Với từng cột `c`, gom các ô khác `0` và xếp từ hàng `rows` (9) ngược lên trên. |
| **3** | Trượt lên trên | Với từng cột `c`, gom các ô khác `0` và xếp từ hàng `1` xuống dưới. |
| **4** | Trượt sang trái | Với từng hàng `r`, gom các ô khác `0` và xếp từ cột `1` sang phải. |
| **5** | Trượt sang phải | Với từng hàng `r`, gom các ô khác `0` và xếp từ cột `cols` (16) sang trái. |
| **6** | Dồn vào giữa (Ngang) | Chia cột theo `midCol = Math.floor(cols / 2) = 8`. Nửa trái (`1..8`) dồn sát về cột `8`; nửa phải (`9..16`) dồn sát về cột `9`. |
| **7** | Tách ra 2 bên (Ngang) | Nửa trái (`1..8`) đẩy sát ra mép trái (từ cột `1`); nửa phải (`9..16`) đẩy sát ra mép phải (từ cột `16`). |
| **8** | Dồn vào giữa (Dọc) | Chia hàng theo `midRow = Math.ceil(rows / 2) = 5`. Nửa trên (`1..5`) rơi xuống sát hàng `5`; nửa dưới (`6..9`) đẩy lên sát hàng `6`. |
| **9** | Tách ra trên – dưới (Dọc) | Nửa trên (`1..5`) đẩy sát lên mép trên (từ hàng `1`); nửa dưới (`6..9`) tụt sát xuống mép dưới (từ hàng `9`). |

Ngoài ra, khi tạo phòng hoặc ghép trận, người chơi có thể chọn:
- **Cố định 1 màn (`1..9`)**: Chơi mãi 1 quy luật đó.
- **Đi từ Màn 1 → 9 (`levelOption = 0`)**: Ván 1 chơi Màn 1; khi bấm "Đấu lại" (`request_rematch`), phòng tự động tiến lên màn tiếp theo theo công thức `((matchesPlayed) % 9) + 1` (hết Màn 9 quay lại Màn 1).

---

## 3. Kết nối mạng, Cold-Start & Quản lý trạng thái Online

### 3.1. Xử lý Cold-Start trên Render Free Tier

Render Free Tier sẽ đưa service Backend vào trạng thái ngủ (*spin down*) nếu không có HTTP traffic trong ~15 phút. Khi người dùng mở web:
1. Frontend khởi tạo Socket.IO Client (`FE/src/App.tsx`) kết nối tới `VITE_BACKEND_URL`.
2. Song song đó, Frontend gọi HTTP `GET /health` lên Backend để đánh thức container sớm nhất có thể, đồng thời hiển thị trạng thái *"Đang kết nối / Đang đánh thức server..."* nếu Socket chưa `connected`.
3. Khi kết nối thành công, Socket.IO dùng cấu hình `pingInterval: 8000` (8 giây gửi ping 1 lần) và `pingTimeout: 6000` (6 giây không phản hồi coi như mất kết nối) trong [`BE/src/index.ts`](file:///e:/3.Coding/18.pikachu/BE/src/index.ts#L30-L37).

### 3.2. Định danh người chơi & Gộp nhiều Tab (`Multi-tab Deduplication`)

Một lỗi phổ biến khi làm danh sách Online là mở 2 tab trình duyệt cùng 1 người nhưng bị đếm thành 2 người online, hoặc tự thấy chính mình trong danh sách mời đấu. Hệ thống giải quyết triệt để vấn đề này bằng 3 lớp:

1. **Token bền vững (`localStorage`)**:
   - Hàm `getOrCreatePlayerToken()` trong [`FE/src/App.tsx`](file:///e:/3.Coding/18.pikachu/FE/src/App.tsx) tạo hoặc đọc `token` duy nhất lưu trong `localStorage` (`pikachu_player_token`).
   - Ngay khi Socket vừa `connect`, Client gửi sự kiện `register_session` kèm `{ token, name }`.
2. **Cấu trúc `onlineUsers` gộp theo `token`**:
   - Trên Backend ([`BE/src/game/roomManager.ts`](file:///e:/3.Coding/18.pikachu/BE/src/game/roomManager.ts)), mỗi người chơi trong `onlineUsers: Map<string, OnlineUserEntry>` được định danh bằng `token` (không phải `socket.id`).
   - Mỗi `OnlineUserEntry` giữ một tập hợp `socketIds: Set<string>`. Nếu người dùng mở 3 tab, cả 3 `socket.id` đều nằm chung trong `socketIds` của cùng 1 `token` → **chỉ tính là 1 người online**.
   - Nếu một `token` đã có kết nối cũ trước đó khi vừa join phòng hoặc chuyển tab, Server dùng `socketByToken` và `socketIds` để cập nhật đúng socket đang hoạt động.
3. **Lọc Bot / Prerender của trình duyệt & Vercel**:
   - Chrome/Edge hoặc các bot kiểm tra link (Vercelbot, HeadlessChrome, Lighthouse...) thường mở trang ngầm để preload, gây ra "bóng ma" làm tăng sai số người online.
   - Frontend kiểm tra `isAutomatedBotBrowser()` (kiểm tra `navigator.webdriver`, User-Agent bot, và `document.visibilityState === 'prerender'`) để **không kết nối Socket** nếu là bot/prerender.
   - Backend cũng kiểm tra `BOT_UA_REGEX` trên header `user-agent` khi nhận `register_session` để từ chối ghi nhận bot vào `onlineUsers`.

### 3.3. Heartbeat 8 giây, Dọn Zombie Socket & Đóng tab tức thì

- **Heartbeat chủ động**: Cứ mỗi `8000 ms` (8 giây), Client gửi `presence_ping` lên Server. Server cập nhật `entry.lastSeen = Date.now()`.
- **Quét Zombie Socket**: Server chạy `setInterval` mỗi 8 giây. Nếu một `socket.id` không còn tồn tại trong `io.sockets.sockets` hoặc `now - entry.lastSeen > 25000` (25 giây im lặng), Server xóa `socket.id` đó khỏi `entry.socketIds`. Khi `socketIds.size === 0`, người dùng bị xóa khỏi `onlineUsers` và danh sách mới được phát cho mọi người.
- **Đóng tab tức thì**: Khi người dùng đóng tab hoặc tải lại trang, Frontend lắng nghe sự kiện `beforeunload` và `pagehide` của trình duyệt để bắn ngay `client_closing` trước khi kết nối bị cắt. Server nhận được sẽ xóa socket ngay mà không cần chờ hết `pingTimeout` 6 giây.

### 3.4. Trạng thái Online & Bộ lọc danh sách mời

Mỗi user trong `onlineUsers` có trạng thái động (`getUserStatus(token)`):
- **`idle`** (Rảnh — có thể mời): Không ở trong phòng nào và không trong hàng đợi ghép trận.
- **`searching`** (Đang tìm trận): Đang nằm trong hàng đợi `matchQueues`.
- **`in_room`** (Đang trong phòng chờ): Đang ở phòng có `status === "waiting"`.
- **`playing`** (Đang thi đấu): Đang ở phòng có `status === "countdown" | "playing"`.

Khi Server phát `online_users`, Frontend hiển thị tổng số người online và trong danh sách mời đấu sẽ lọc bỏ chính `myToken` để người chơi không bao giờ mời nhầm chính mình.

---

## 4. Quản lý Phòng chơi, Ghép trận & Vòng đời Trận đấu

```mermaid
stateDiagram-v2
    [*] --> waiting: create_room / find_match đủ người
    waiting --> countdown: Chủ phòng start_game (đủ >= 2 người & tất cả ready) hoặc Auto-match
    countdown --> playing: Hết 3 giây (COUNTDOWN_SECONDS = 3)
    playing --> finished: Hết bảng (Dual) / Sạch bảng (Shared) / Hết 300s / Đối thủ bỏ cuộc
    finished --> waiting: request_rematch (giữ phòng, reset điểm, tăng màn nếu chọn 1-9)
    waiting --> [*]: Tất cả rời phòng
    finished --> [*]: Tất cả rời phòng
```

### 4.1. Phòng riêng (Private Room) & Hệ thống Lời mời

1. **Tạo phòng (`create_room`)**:
   - Server sinh mã phòng 6 ký tự ngẫu nhiên (`generateRoomId`), đặt người tạo làm `hostToken` (ghế `seat = 1`, mặc định `ready = true`).
   - Chủ phòng có quyền chỉnh `mode` (`shared` | `dual`), `maxPlayers` (`2` | `4`), và `levelOption` (`0` = đi từ 1–9, hoặc `1..9`). Khi bất kỳ cấu hình nào thay đổi, mọi thành viên khác trong phòng bị reset `ready = false` để tránh bấm sẵn sàng nhầm chế độ.
2. **Mời đấu (`invite_player`)**:
   - Chống spam: Server giữ `inviteCooldowns` (`4000 ms` giữa 2 lần mời tới cùng một người).
   - Chỉ mời được người đang `idle`. Nếu hợp lệ, Server phát `room_invite` tới **tất cả socket** (các tab) của người được mời.
   - Nếu người được mời bấm **Từ chối (`decline_invite`)**, Server gửi `invite_declined` ngược lại cho người mời. Nếu bấm **Chấp nhận**, Client gọi `join_room` với `roomId` nhận được.

### 4.2. Hàng đợi Ghép trận (Matchmaking) & Smart Timer 10 giây

Server duy trì **4 hàng đợi độc lập** ứng với 4 tổ hợp `(mode, maxPlayers)`:
- `shared_2`, `dual_2`, `shared_4`, `dual_4`.

Quy trình ghép trận (`find_match`):
- **Với chế độ 2 người (`maxPlayers === 2`)**: Chỉ cần hàng đợi có đủ **2 người** là Server ghép cặp ngay lập tức, tạo phòng và bắt đầu đếm ngược 3 giây (`countdown`).
- **Với chế độ 4 người (`maxPlayers === 4`)**:
  - Nếu đủ **4 người**: Bắt đầu ngay lập tức!
  - Nếu mới có **2 hoặc 3 người** chờ: Server không bắt họ chờ vô hạn. Ngay khi hàng đợi 4 người đạt mốc **2 người**, Server bật một bộ đếm **Smart Timer `MULTIPLAYER_QUEUE_WAIT_MS = 10000` ms (10 giây)**.
  - Trong 10 giây đó, Client nhận được `matchmaking_status` kèm `waitRemainingSeconds` để hiển thị đếm ngược. Nếu có người thứ 3, thứ 4 vào trước khi hết 10s và đủ 4 người → vào trận ngay. Nếu hết 10s mà chỉ có 2 hoặc 3 người → **trận đấu vẫn tự động bắt đầu** với 2 hoặc 3 người hiện có!

### 4.3. Ngắt kết nối giữa trận (Reconnect Grace 15s) & Chuyển Host

- Khi đang ở trạng thái `countdown` hoặc `playing`, nếu 1 người chơi mất mạng (`disconnect` nhưng không phải chủ động bấm `leave_room` hay `client_closing`):
  - Server **không xử thua ngay**, mà đánh dấu `player.connected = false`, thông báo `opponent_connection` cho phòng và bật timer `RECONNECT_GRACE_MS = 15000` ms (15 giây).
  - Trong 15 giây này, nếu người chơi kết nối lại (`register_session` với đúng `token`), timer bị hủy, Server gửi lại toàn bộ `room_snapshot` để họ chơi tiếp bình thường.
  - Nếu quá 15 giây không quay lại: Server coi như họ bỏ cuộc. Trong phòng 2 người, người còn lại thắng ngay; trong phòng 4 người, người bỏ cuộc bị loại (hoặc nếu chỉ còn 1 người kết nối, người đó thắng).
- **Chuyển quyền Chủ phòng (`hostToken`)**: Nếu chủ phòng rời phòng ở trạng thái `waiting` hoặc `finished` mà vẫn còn người khác, Server tự động chuyển `hostToken` cho người chơi còn lại có số ghế (`seat`) nhỏ nhất.

---

## 5. Cơ chế thi đấu Real-time, Chống gian lận & Xếp hạng

```mermaid
sequenceDiagram
    participant P1 as Người chơi 1 (FE)
    participant S as Server (RoomManager + Engine)
    participant P2 as Người chơi 2..N (FE)

    P1->>S: try_match { roomId, p1: {r,c}, p2: {r,c} }
    Note over S: 1. Kiểm tra trạng thái phòng === "playing"<br/>2. Lấy board (sharedBoard hoặc P1.board)<br/>3. Kiểm tra 2 ô tồn tại & cùng ID<br/>4. Chạy findPath(board, p1, p2)
    alt Hợp lệ
        Note over S: 5. Xóa 2 ô = 0 (Atomic trên Event Loop)<br/>6. applyLevelGravity(board, level)<br/>7. ensurePlayableBoard(board)<br/>8. Tính Combo (<= 4000ms) & Điểm
        S-->>P1: match_success (kèm board mới, path, score, players)
        S-->>P2: match_success (Shared: board mới / Dual: board=null, players)
    else Không hợp lệ / Chậm tay hơn (ô đã = 0)
        S-->>P1: match_rejected { reason }
    end
```

### 5.1. Giải quyết xung đột khi 2 người click cùng lúc (Chế độ `shared`)

Vì **Node.js chạy đơn luồng (Single-threaded Event Loop)**, mọi gói tin `try_match` gửi tới Server đều được xếp hàng và xử lý tuần tự từng cái một, không bao giờ có chuyện 2 hàm `tryMatch` chạy song song đè dữ liệu của nhau:
- Người A và Người B cùng click vào 1 cặp ô gần như đồng thời.
- Gói tin của Người A đến Event Loop trước 2 mili-giây → `findPath` hợp lệ → Server gán 2 ô đó thành `0` và chạy `applyLevelGravity` **ngay lập tức** → phát `match_success` cho cả phòng.
- Gói tin của Người B được xử lý ngay sau đó → Server đọc `room.sharedBoard` và thấy 1 trong 2 ô đã thành `0` (hoặc đã bị dồn sang ô khác) → Server từ chối bằng `match_rejected` (Client rung nhẹ báo lỗi).

### 5.2. Luật tính điểm, Combo & Trợ giúp

- **Thời lượng trận đấu**: `MATCH_DURATION_SECONDS = 300` giây (5 phút), đồng hồ chạy hoàn toàn trên Server (`timer_tick` mỗi 1 giây) để chống hack thời gian từ trình duyệt.
- **Công thức điểm Online**:
  - Thời gian nối tiếp giữ Combo: `COMBO_WINDOW_MS = 4000` ms (4 giây). Nếu `now - player.lastMatchAt <= 4000`, `combo = Math.min(10, combo + 1)`; ngược lại `combo = 1`.
  - Điểm mỗi cặp: `100 + (combo - 1) * 25` (tối đa `325` điểm/cặp ở Combo x10).
  - Trong chế độ `dual`, người đầu tiên xóa sạch 144 ô (`remainingTiles === 0`) được thưởng thêm **`+500` điểm** (Speed Clear Bonus) và trận đấu kết thúc ngay.
- **Trợ giúp (Online)**:
  - **Gợi ý (`request_hint`)**: Mỗi người có `3` lượt/trận (`hintsLeft = 3`). Server tìm 1 cặp hợp lệ bằng `findAnyValidPair` và chỉ gửi riêng tọa độ cặp đó về cho người yêu cầu (`hint_result`).
  - **Đảo bảng chủ động (`request_shuffle`)**: Chỉ dùng trong chế độ `dual`, mỗi người có `2` lượt (`shufflesLeft = 2`). Chi phí: **trừ `50` điểm** (`Math.max(0, score - 50)`) và **reset `combo` về `0`**. (Ở chế độ `shared`, không cho phép tự ý đảo bảng để tránh phá nhịp của đối thủ; bảng chỉ tự đảo khi cả bảng bị Deadlock).
- **Chế độ Offline (Luyện tập)**:
  - Điểm mỗi cặp: `10 + (combo - 1) * 5`. Có `5` lượt gợi ý và `10` lượt đảo bảng miễn phí.

### 5.3. Thuật toán Bảng xếp hạng Real-time (Live Leaderboard)

Ở cả Server (`determineRankedWinner` trong [`BE/src/game/roomManager.ts`](file:///e:/3.Coding/18.pikachu/BE/src/game/roomManager.ts)) và Client (`sortPlayersByRank` trong [`FE/src/components/LiveLeaderboard.tsx`](file:///e:/3.Coding/18.pikachu/FE/src/components/LiveLeaderboard.tsx)), thứ hạng của 2–4 người chơi được sắp xếp nhất quán theo **5 tiêu chí phân định (Tie-breakers)** từ trên xuống dưới:

1. **`score`** (Điểm số): Cao hơn xếp trên.
2. **`remainingTiles`** (Số ô còn lại — trong chế độ `dual`): Ít hơn xếp trên (ai dọn bảng sạch hơn thắng khi bằng điểm).
3. **`pairsMatched`** (Tổng số cặp đã ăn): Nhiều hơn xếp trên.
4. **`maxCombo`** (Chuỗi combo cao nhất đạt được): Cao hơn xếp trên.
5. **`seat`** (Số ghế `1..4`): Nhỏ hơn xếp trên (để đảm bảo thứ tự ổn định tuyệt đối).

---

## 6. Giao diện Frontend, Đồ họa, Âm thanh & Xoay ngang Mobile

### 6.1. Đồ họa Pokemon cổ điển & Bảng SVG Overlay

- **Sprite Pokemon**: Bộ 36 hình ảnh đặt tại `FE/public/pokemon/1.png` → `36.png` ([`FE/src/utils/pokemon.ts`](file:///e:/3.Coding/18.pikachu/FE/src/utils/pokemon.ts)). Đây là ảnh gốc Kawai 2003 đã được phóng nét lên độ phân giải **320×400** bằng thuật toán **EPX Scale4x + UnsharpMask**, giữ nguyên 100% màu sắc và hình dáng cổ điển nhưng sắc nét trên màn hình Retina/4K.
- **Vẽ bảng & Đường nối (`PikachuBoard.tsx`)**:
  - Bảng dùng hệ tọa độ logic cố định `CELL_W = 80`, `CELL_H = 100`, khoảng viền `GUTTER = 28` cho đường nối đi vòng ra mép ngoài.
  - Thẻ ô dùng **CSS Grid** (dễ responsive và hiệu ứng hover/chọn), còn đường nối laser dùng **SVG Overlay** đè lên trên (`pointer-events: none`).
  - Trong phòng nhiều người (`shared`), mỗi người chơi sở hữu **màu đường nối laser riêng theo số ghế (`seat`)** để nhìn là biết ai vừa ăn cặp nào:
    - Bản thân mình: **Đỏ** (`#ef4444`).
    - Ghế 1: **Cam** (`#f97316`) · Ghế 2: **Xanh dương** (`#0ea5e9`) · Ghế 3: **Xanh ngọc** (`#10b981`) · Ghế 4: **Tím hồng** (`#d946ef`).

### 6.2. Hệ thống Âm thanh (`SoundEffects`)

Quản lý tập trung tại [`FE/src/utils/sound.ts`](file:///e:/3.Coding/18.pikachu/FE/src/utils/sound.ts):
- **Nhạc nền gốc (`pikachu_bgm.mp3`)**: Phát lặp vô hạn (`loop = true`, `volume = 0.4`).
  - Vì trình duyệt (đặc biệt Safari/Chrome Mobile) **chặn tự động phát nhạc (Autoplay Policy)** trước khi người dùng chạm vào trang, class `SoundEffects` tự gắn listener một lần vào `pointerdown`, `touchstart`, `keydown` để mở khóa và phát nhạc ngay ở cú chạm đầu tiên.
  - Lắng nghe `visibilitychange`: tự tạm dừng nhạc khi người chơi ẩn tab/thu nhỏ app điện thoại và phát lại khi quay lại.
- **Hiệu ứng âm thanh (SFX) bằng Web Audio API**: Toàn bộ tiếng click (`select`), ăn điểm (`match` — cao độ tăng dần theo `combo`), đối thủ ăn (`opponentMatch`), lỗi (`error`), đảo bảng (`shuffle`), đếm ngược (`tick`), lời mời (`invite`), thắng/thua (`victory`/`defeat`) đều được tổng hợp trực tiếp bằng sóng âm (`OscillatorNode` + `GainNode`) trong code, **không tốn dung lượng tải file mp3 lẻ** và phát tức thì không độ trễ.
- Trạng thái tắt/bật nhạc nền (`pikachu_bgm_muted`) và hiệu ứng (`pikachu_sfx_muted`) được lưu vào `localStorage`.

### 6.3. Responsive 1 màn hình & Xoay ngang Mobile không cần Auto-Rotate

- **Desktop 1 màn hình (`desktop-one-screen`)**: Sảnh chính chia làm 3 cột cân đối trên máy tính (`min-width: 1024px`) để toàn bộ phần chọn chế độ, tạo/vào phòng và danh sách Online hiển thị gọn trong `100dvh` mà **không cần cuộn trang**.
- **Xoay ngang ép buộc bằng CSS (`forced-landscape-stage`)**:
  - Nhiều người dùng điện thoại khóa tính năng "Tự động xoay" (*Auto-Rotate*) của hệ điều hành, khiến `screen.orientation.lock('landscape')` bị trình duyệt từ chối.
  - Giải pháp trong [`FE/src/index.css`](file:///e:/3.Coding/18.pikachu/FE/src/index.css) và [`FE/src/App.tsx`](file:///e:/3.Coding/18.pikachu/FE/src/App.tsx): Khi người chơi bấm nút **"Xoay ngang"**, ứng dụng kích hoạt state `forcedLandscape = true`. Toàn bộ sân chơi được bọc trong container có kích thước `width: 100dvh; height: 100dvw` và xoay `transform: rotate(90deg)` ngay lập tức, hoạt động trên mọi điện thoại iOS/Android mà không phụ thuộc cài đặt hệ thống.

---

## 7. Bảng tra cứu toàn bộ sự kiện Socket.IO & Cấu trúc thư mục

### 7.1. Sự kiện Client → Server

| Tên sự kiện | Payload chính | Mục đích |
| :--- | :--- | :--- |
| `register_session` | `{ token, name }` | Đăng ký hoặc khôi phục phiên người chơi theo `token`, trả về `online_users` và `room_snapshot` nếu đang ở trong phòng. |
| `presence_ping` | `{ token }` | Heartbeat mỗi 8 giây để giữ trạng thái Online không bị coi là zombie. |
| `client_closing` | `{ token }` | Báo đóng tab / rời trang tức thì qua `beforeunload` / `pagehide`. |
| `update_name` | `{ name }` | Cập nhật tên hiển thị. |
| `invite_player` | `{ targetToken, roomId }` | Gửi lời mời vào phòng riêng (có cooldown 4 giây). |
| `decline_invite` | `{ fromToken, roomId }` | Từ chối lời mời vào phòng. |
| `create_room` | `{ mode, levelOption?, maxPlayers? }` | Tạo phòng riêng mã 6 ký tự. |
| `join_room` | `{ roomId }` | Tham gia phòng riêng bằng mã (hoặc chấp nhận lời mời). |
| `set_room_mode` | `{ roomId, mode }` | Chủ phòng đổi thể thức `shared` / `dual`. |
| `set_room_max_players` | `{ roomId, maxPlayers }` | Chủ phòng đổi quy mô `2` / `4` người. |
| `set_room_level` | `{ roomId, levelOption }` | Chủ phòng đổi màn (`0` = 1–9, hoặc `1..9`). |
| `toggle_ready` | `{ roomId }` | Bật/tắt trạng thái sẵn sàng. |
| `start_game` | `{ roomId }` | Chủ phòng bấm Bắt đầu (khi có >= 2 người và tất cả đã sẵn sàng). |
| `find_match` | `{ mode, levelOption?, maxPlayers? }` | Vào hàng đợi ghép trận tự động tương ứng. |
| `cancel_find_match` | *(không có)* | Rời hàng đợi ghép trận. |
| `try_match` | `{ roomId, p1, p2 }` | Gửi yêu cầu ăn cặp 2 ô `(r, c)` lên Server xác thực. |
| `request_hint` | `{ roomId }` | Xin 1 cặp gợi ý (tối đa 3 lần/trận). |
| `request_shuffle` | `{ roomId }` | Đảo bảng chủ động ở chế độ `dual` (-50 điểm, reset combo). |
| `request_rematch` | `{ roomId }` | Yêu cầu đấu lại ở màn hình kết thúc. |
| `leave_room` | `{ roomId }` | Rời phòng (nếu đang `playing` sẽ tính là bỏ cuộc). |

### 7.2. Sự kiện Server → Client

| Tên sự kiện | Đối tượng nhận | Ý nghĩa |
| :--- | :--- | :--- |
| `online_users` | Toàn bộ người chơi | Danh sách người chơi đang online cùng trạng thái (`idle`, `searching`, `in_room`, `playing`). |
| `room_invite` | Các socket của người được mời | Thông báo có lời mời vào phòng kèm mã phòng, tên người mời, chế độ, số người. |
| `invite_sent` / `invite_declined` | Người mời | Xác nhận đã gửi lời mời hoặc đối phương đã từ chối. |
| `matchmaking_status` | Người đang tìm trận | Trạng thái hàng đợi (`searching`, `idle`, số người đang chờ, `waitRemainingSeconds`). |
| `room_snapshot` | Từng thành viên trong phòng | Ảnh chụp đầy đủ trạng thái phòng, danh sách người chơi và ma trận `board` tương ứng của người nhận. |
| `countdown_tick` | Cả phòng | Đếm ngược `3 → 2 → 1 → 0` trước khi bắt đầu. |
| `timer_tick` | Cả phòng | Cập nhật `timeLeft` mỗi giây trong lúc thi đấu. |
| `match_success` | Cả phòng | Thông báo cặp ăn thành công kèm `path` vẽ tia sét, điểm mới, trạng thái `shuffled` và `board` (tối ưu cho `dual`). |
| `match_rejected` | Người vừa click sai | Từ chối nước đi kèm lý do (`reason`). |
| `hint_result` | Riêng người xin gợi ý | Trả về cặp `{ p1, p2 }` và `hintsLeft` còn lại. |
| `manual_shuffle_done` | Người đảo bảng (và cập nhật bảng điểm cho phòng) | Trả về bảng mới sau khi đảo, điểm đã trừ 50 và `shufflesLeft`. |
| `players_updated` | Cả phòng | Cập nhật nhanh thông số người chơi cho Bảng xếp hạng Real-time. |
| `opponent_connection` | Cả phòng | Báo có người mất kết nối (kèm `graceMs = 15000`) hoặc đã kết nối lại. |
| `game_over` | Cả phòng | Kết thúc trận: `winnerToken`, `reason`, bảng xếp hạng cuối cùng `standings`. |
| `action_error` | Người gửi lệnh lỗi | Thông báo lỗi nghiệp vụ (phòng đầy, sai mã, chưa đủ người...). |

### 7.3. Cấu trúc thư mục chính của dự án

```text
18.pikachu/
├── DOCS.md                               # Tài liệu giải thích cơ chế toàn diện (tệp này)
├── README.md                             # Hướng dẫn cài đặt & deploy nhanh
├── BE/
│   ├── render.yaml                       # Cấu hình deploy Render
│   └── src/
│       ├── index.ts                      # Khởi tạo Express, CORS, Socket.IO & lắng nghe sự kiện
│       ├── engine/
│       │   └── pikachu.ts                # Ma trận 11x18, 0-1 BFS findPath, Gravity 9 màn, Shuffle
│       └── game/
│           ├── types.ts                  # Định nghĩa kiểu dữ liệu phòng, người chơi, sự kiện
│           └── roomManager.ts            # Quản lý Online, Matchmaking 2p/4p, Phòng, Xử lý thi đấu
└── FE/
    ├── index.html                        # Viewport mobile & Google Fonts
    ├── vercel.json                       # Cấu hình SPA rewrite trên Vercel
    ├── public/
    │   ├── pikachu_bgm.mp3               # Nhạc nền Pikachu cổ điển
    │   └── pokemon/1.png ... 36.png      # 36 sprite Pokemon 320x400 nét cao (EPX Scale4x)
    └── src/
        ├── App.tsx                       # Màn hình Sảnh, Phòng chờ, Thi đấu, Offline & Socket logic
        ├── index.css                     # Nền gỗ cổ điển, Responsive 1-screen & CSS xoay ngang 90°
        ├── types/game.ts                 # Kiểu dữ liệu FE & hiệu ứng tia sét
        ├── engine/pikachu.ts             # Engine dùng cho chế độ luyện tập Offline 9 màn
        ├── utils/
        │   ├── pokemon.ts                # Ánh xạ ID 1..36 sang đường dẫn ảnh
        │   └── sound.ts                  # Quản lý BGM & tổng hợp SFX bằng Web Audio API
        └── components/
            ├── PikachuBoard.tsx          # Bảng lưới CSS Grid + lớp SVG vẽ tia sét nhiều màu
            ├── LiveLeaderboard.tsx       # Bảng xếp hạng Real-time (Desktop & Mobile compact)
            ├── OnlineUsersPanel.tsx      # Danh sách người chơi Online & nút mời đấu
            ├── LevelSelector.tsx         # Bộ chọn Màn 1-9 & chế độ đi từ 1→9
            ├── OpponentMiniBoard.tsx     # Bảng thu nhỏ tiến độ của đối thủ (1v1 Dual)
            └── ClassicLogo.tsx           # Logo Pikachu cổ điển
```
