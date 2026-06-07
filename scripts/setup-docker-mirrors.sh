#!/usr/bin/env bash
# 在 VM 上执行：配置 Docker 国内镜像源 + 放通防火墙 + 重启 dockerd
# 用法：sudo bash setup-docker-mirrors.sh

set -e

echo "=========================================="
echo "[1/5] 备份 /etc/docker/daemon.json"
echo "=========================================="
sudo mkdir -p /etc/docker
if [ -f /etc/docker/daemon.json ]; then
    sudo cp /etc/docker/daemon.json /etc/docker/daemon.json.bak.$(date +%Y%m%d%H%M%S)
    echo "已备份"
else
    echo "原文件不存在，将直接创建"
fi

echo "=========================================="
echo "[2/5] 写入镜像源配置"
echo "=========================================="
sudo tee /etc/docker/daemon.json > /dev/null <<'JSON'
{
  "registry-mirrors": [
    "https://docker.registry.cyou",
    "https://docker-cf.registry.cyou",
    "https://dockercf.jsdelivr.fyi",
    "https://docker.jsdelivr.fyi",
    "https://dockertest.jsdelivr.fyi",
    "https://mirror.aliyuncs.com",
    "https://dockerproxy.com",
    "https://mirror.baidubce.com",
    "https://docker.m.daocloud.io",
    "https://docker.nju.edu.cn",
    "https://docker.mirrors.sjtug.sjtu.edu.cn",
    "https://docker.mirrors.ustc.edu.cn",
    "https://mirror.iscas.ac.cn",
    "https://docker.rainbond.cc"
  ],
  "max-concurrent-downloads": 10,
  "log-driver": "json-file",
  "log-opts": {
    "max-size": "100m",
    "max-file": "3"
  }
}
JSON
echo "daemon.json 已写入:"
sudo cat /etc/docker/daemon.json

echo "=========================================="
echo "[3/5] 重启 dockerd"
echo "=========================================="
sudo systemctl daemon-reload
sudo systemctl restart docker
sleep 3
sudo systemctl is-active docker && echo "dockerd 已在运行" || (echo "dockerd 启动失败，查看日志:"; sudo journalctl -u docker -n 30 --no-pager)

echo "=========================================="
echo "[4/5] 放通 Docker 所需端口 (iptables)"
echo "=========================================="
# 容器默认桥接端口 3306 (MySQL) 等
for PORT in 80 443 3306 8080; do
    if command -v iptables >/dev/null 2>&1; then
        sudo iptables -C INPUT -p tcp --dport $PORT -j ACCEPT 2>/dev/null \
            || sudo iptables -I INPUT -p tcp --dport $PORT -j ACCEPT
        echo "iptables: 已放通 $PORT/tcp"
    fi
done

# nftables 兼容（如果默认使用 nft）
if command -v nft >/dev/null 2>&1 && sudo nft list ruleset >/dev/null 2>&1; then
    sudo nft add table inet filter 2>/dev/null || true
    sudo nft 'add chain inet filter input { type filter hook input priority 0 ; }' 2>/dev/null || true
    for PORT in 80 443 3306 8080; do
        sudo nft add rule inet filter input tcp dport $PORT accept 2>/dev/null \
            && echo "nft: 已放通 $PORT/tcp" || true
    done
fi

# ufw 兜底
if command -v ufw >/dev/null 2>&1; then
    sudo ufw allow 80/tcp   2>/dev/null || true
    sudo ufw allow 443/tcp  2>/dev/null || true
    sudo ufw allow 3306/tcp 2>/dev/null || true
    sudo ufw allow 8080/tcp 2>/dev/null || true
    echo "ufw: 已放通 80/443/3306/8080"
fi

# firewalld 兜底
if command -v firewall-cmd >/dev/null 2>&1; then
    sudo firewall-cmd --permanent --add-port=80/tcp   2>/dev/null || true
    sudo firewall-cmd --permanent --add-port=443/tcp  2>/dev/null || true
    sudo firewall-cmd --permanent --add-port=3306/tcp 2>/dev/null || true
    sudo firewall-cmd --permanent --add-port=8080/tcp 2>/dev/null || true
    sudo firewall-cmd --reload 2>/dev/null || true
    echo "firewalld: 已放通 80/443/3306/8080"
fi

echo "=========================================="
echo "[5/5] 验证镜像源生效"
echo "=========================================="
sudo docker info 2>/dev/null | grep -A 20 "Registry Mirrors" || echo "未检测到 Registry Mirrors 段"

echo "=========================================="
echo "完成后请回到本地执行："
echo "  sudo docker pull docker.m.daocloud.io/library/mysql:8.0"
echo "  或"
echo "  sudo docker pull mysql:8.0"
echo "=========================================="
