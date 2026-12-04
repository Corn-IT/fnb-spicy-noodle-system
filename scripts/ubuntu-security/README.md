# Cập nhật bảo mật Ubuntu cho VPS POS

Máy chủ Ubuntu dùng `unattended-upgrades` để làm mới danh sách gói lúc 03:15 và cài bản vá bảo mật lúc 03:45 mỗi ngày, theo giờ Việt Nam. Nguồn tự động là kho bảo mật Ubuntu cho bản Ubuntu đang dùng. Timer bỏ qua lượt đã lỡ khi VPS tắt và chờ khung giờ kế tiếp.

## Áp dụng cấu hình

Chạy từ thư mục này trong phiên quản trị sau khi đã sao lưu cấu hình APT và systemd.

```bash
sudo install -m 0644 52-fnb-security 99-fnb-periodic /etc/apt/apt.conf.d/
sudo install -D -m 0644 apt-daily.timer.conf /etc/systemd/system/apt-daily.timer.d/90-fnb-pos.conf
sudo install -D -m 0644 apt-daily-upgrade.timer.conf /etc/systemd/system/apt-daily-upgrade.timer.d/90-fnb-pos.conf
sudo systemctl daemon-reload
sudo systemctl enable apt-daily.timer apt-daily-upgrade.timer
sudo systemctl restart apt-daily.timer apt-daily-upgrade.timer
```

Kiểm chính sách bằng `apt-config dump` và `sudo unattended-upgrade --dry-run`. Kiểm lượt chạy kế tiếp bằng `systemctl list-timers apt-daily.timer apt-daily-upgrade.timer`. Xem kết quả các lượt đã chạy qua `journalctl -u apt-daily-upgrade.service` và nhật ký `unattended-upgrades`.

Khi có yêu cầu reboot, thực hiện trong khung bảo trì sau khi xác minh bản sao lưu. Sau khi máy lên, kiểm `dpkg --audit`, `apt-get check`, kernel đang chạy, trạng thái Docker và dịch vụ báo cáo. Health POS qua HTTPS phải trả `200` với PostgreSQL đã kết nối.
