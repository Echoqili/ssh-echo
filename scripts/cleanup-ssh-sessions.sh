#!/bin/bash
# 在 131 上执行，清理 130 上的 SSH 会话
sshpass -p 'licco123' ssh -o StrictHostKeyChecking=no licco@192.168.58.130 'bash -s' << 'CLEANUP'
echo "=== 清理前 sshd 会话 ==="
ps -u licco -o pid,comm | grep sshd || echo "none"
echo "=== 执行清理 ==="
echo 'licco123' | sudo -S -p '' pkill -u licco sshd 2>/dev/null || true
sleep 3
echo "=== 清理后 sshd 会话 ==="
ps -u licco -o pid,comm | grep sshd | wc -l
echo "done"
CLEANUP
