# Pikachu 1v1 Arena (Online Real-time Onet Game)

Dự án web game **Pikachu (Onet) Solo 1v1 Online** theo mô hình **Server-Authoritative**, gồm 2 thư mục độc lập:
- `FE/`: **React 19 + TypeScript + Vite + Tailwind CSS v4 + Socket.IO Client** (Tối ưu deploy trên **Vercel**).
- `BE/`: **Node.js + TypeScript + Express + Socket.IO** (Tối ưu deploy trên **Render Free Tier**).

---

## Tính năng nổi bật

1. **Hỗ trợ đầy đủ 2 thể thức Solo 1v1**:
   - **Chung 1 Bảng (Shared Board - Tranh giành trực tiếp)**: 2 người chơi cùng nhìn 1 ma trận `9x16` (có viền `11x18`). Server xử lý đơn luồng chống xung đột khi 2 người click cùng lúc; cặp ăn trước biến mất ngay lập tức kèm tia sét trên màn hình đối thủ.
   - **2 Bảng Giống Nhau (Dual Race - Đua tốc độ)**: Server sinh 1 ma trận gốc giống hệt nhau và nhân bản cho 2 người chơi, kèm **Mini-Radar** hiển thị tiến độ xóa bảng của đối thủ theo thời gian thực.
2. **Phòng riêng đấu với bạn bè & Ghép trận nhanh**:
   - Tạo phòng lấy **mã phòng 6 ký tự** hoặc copy **link mời trực tiếp (`?room=XXXXXX`)**.
   - Ghép trận ngẫu nhiên 1v1 theo từng chế độ.
   - Chế độ **Luyện tập Offline** chơi ngay trên trình duyệt (kể cả khi đang chờ Render Free Tier khởi động lại sau khi ngủ).
3. **Thuật toán chuẩn & Chống gian lận**:
   - Tìm đường nối tối đa **2 lần rẽ (3 đoạn thẳng)** bằng thuật toán **0-1 BFS** có viền `0` bao ngoài để nối vòng qua mép bảng.
   - Tự động phát hiện **Deadlock (hết nước đi)** và đảo các ô còn lại (`shuffle`).
   - Đồng hồ đếm ngược, tính điểm & Combo chạy hoàn toàn trên Server, hỗ trợ **Reconnection trong 15 giây** khi rớt mạng/F5.

---

## Chạy ở máy cá nhân (Local Development)

### 1. Chạy Backend (`BE`)
```bash
cd BE
npm install
npm run dev
```
Server mặc định chạy tại `http://localhost:4000` (Health check: `http://localhost:4000/health`).

### 2. Chạy Frontend (`FE`)
Mở terminal thứ hai:
```bash
cd FE
npm install
npm run dev
```
Mở trình duyệt tại `http://localhost:5173`.
> **Mẹo test nhanh 1v1 trên 1 máy**: Mở **2 tab trình duyệt** cùng vào `http://localhost:5173` (mỗi tab được cấp `sessionStorage` token riêng biệt nên có thể tự tạo phòng hoặc ghép trận đấu với nhau ngay lập tức!).

---

## Hướng dẫn Deploy (FE trên Vercel & BE trên Render Free Tier)

### Bước 1: Deploy Backend lên Render (Free Tier)
1. Đẩy source code lên GitHub repository.
2. Vào [Render Dashboard](https://dashboard.render.com/) -> **New +** -> **Web Service** -> chọn repo của bạn.
3. Cấu hình thông số:
   - **Root Directory**: `BE`
   - **Runtime**: `Node`
   - **Build Command**: `npm install && npm run build`
   - **Start Command**: `npm start`
   - **Instance Type**: `Free`
4. Thêm Environment Variable trên Render:
   - `FRONTEND_URL`: `*` (hoặc điền domain Vercel của bạn sau khi có, ví dụ `https://pikachu-1v1.vercel.app`)
5. Sau khi deploy xong, copy URL Render của bạn (ví dụ: `https://pikachu-1v1-be.onrender.com`).

### Bước 2: Deploy Frontend lên Vercel
1. Vào [Vercel Dashboard](https://vercel.com/new) -> Import cùng GitHub repository đó.
2. Cấu hình thông số:
   - **Root Directory**: `FE`
   - **Framework Preset**: `Vite`
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
3. Thêm Environment Variable trên Vercel:
   - `VITE_BACKEND_URL`: `https://pikachu-1v1-be.onrender.com` *(thay bằng URL Render ở Bước 1, không có dấu `/` ở cuối)*
4. Bấm **Deploy** và thưởng thức!
