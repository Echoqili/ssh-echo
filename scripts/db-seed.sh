#!/usr/bin/env bash
# SSH Echo - 数据库种子脚本 (macOS / Linux)
# 用法: npm run db:seed      启动并灌入演示数据
#       npm run db:reset     重置数据（保留容器）
#       npm run db:stop      停止并删除容器
#       npm run db:logs      查看 MySQL 日志

set -euo pipefail

CONTAINER_NAME="mysql-demo"
MYSQL_PORT="3306"
MYSQL_ROOT_PWD="rootpass"
MYSQL_DB="demo"
MYSQL_IMAGE="mysql:8.0"

# 颜色
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; CYAN='\033[0;36m'; NC='\033[0m'
step() { echo -e "${CYAN}==> $1${NC}"; }
ok()   { echo -e "${GREEN} ✓  $1${NC}"; }
warn() { echo -e "${YELLOW} ⚠  $1${NC}"; }
err()  { echo -e "${RED} ✗  $1${NC}"; }

# 检查 Docker
if ! command -v docker >/dev/null 2>&1; then
  err "未检测到 Docker，请先安装: https://docs.docker.com/engine/install/"
  exit 1
fi

container_exists() {
  docker ps -a --format '{{.Names}}' | grep -q "^${CONTAINER_NAME}$"
}
container_running() {
  docker ps --format '{{.Names}}' | grep -q "^${CONTAINER_NAME}$"
}

case "${1:-up}" in
  stop)
    step "停止并删除容器 ${CONTAINER_NAME} ..."
    if container_exists; then
      docker rm -f "${CONTAINER_NAME}" >/dev/null
      ok "已停止"
    else
      warn "容器不存在"
    fi
    exit 0
    ;;
  logs)
    if container_exists; then
      docker logs -f "${CONTAINER_NAME}"
    else
      err "容器 ${CONTAINER_NAME} 不存在"
      exit 1
    fi
    exit 0
    ;;
  reset)
    if container_running; then
      step "重置数据 ..."
      sql_path="$(dirname "$0")/seed.sql"
      # MySQL 8 caching_sha2_password 必须走 TCP + 环境变量传密码，
      # 否则 docker exec 走 unix socket 时会拒签。
      docker exec -i -e MYSQL_PWD="${MYSQL_ROOT_PWD}" "${CONTAINER_NAME}" \
        mysql -uroot --protocol=tcp -h 127.0.0.1 < "${sql_path}" >/dev/null
      ok "数据已重置"
    else
      err "容器未运行，请先执行: npm run db:seed"
      exit 1
    fi
    exit 0
    ;;
esac

# 默认：启动 + 灌入数据
if container_exists; then
  if container_running; then
    ok "容器 ${CONTAINER_NAME} 已在运行"
  else
    step "启动已有容器 ${CONTAINER_NAME} ..."
    docker start "${CONTAINER_NAME}" >/dev/null
    ok "已启动"
  fi
else
  step "创建并启动 MySQL 容器 ..."
  docker run -d --name "${CONTAINER_NAME}" \
    -p "${MYSQL_PORT}:3306" \
    -e MYSQL_ROOT_PASSWORD="${MYSQL_ROOT_PWD}" \
    -e MYSQL_DATABASE="${MYSQL_DB}" \
    -v "${CONTAINER_NAME}-data:/var/lib/mysql" \
    "${MYSQL_IMAGE}" >/dev/null
  ok "容器已创建"
fi

# 等待 MySQL 就绪
step "等待 MySQL 就绪 ..."
ready=false
for i in $(seq 1 30); do
  # 走 TCP + MYSQL_PWD，避免 MySQL 8 caching_sha2_password 拒签
  if docker exec -e MYSQL_PWD="${MYSQL_ROOT_PWD}" "${CONTAINER_NAME}" \
       mysqladmin ping -uroot --protocol=tcp -h 127.0.0.1 >/dev/null 2>&1; then
    ready=true
    break
  fi
  printf "."
  sleep 1
done
echo ""

if [ "$ready" != "true" ]; then
  err "MySQL 启动超时"
  echo "查看日志: docker logs ${CONTAINER_NAME}"
  exit 1
fi
ok "MySQL 已就绪"

# 灌入数据
step "灌入演示数据 ..."
sql_path="$(dirname "$0")/seed.sql"
if [ ! -f "${sql_path}" ]; then
  err "未找到 seed.sql: ${sql_path}"
  exit 1
fi
docker exec -i -e MYSQL_PWD="${MYSQL_ROOT_PWD}" "${CONTAINER_NAME}" \
  mysql -uroot --protocol=tcp -h 127.0.0.1 < "${sql_path}" >/dev/null
ok "数据已灌入"

echo ""
echo -e "${GREEN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${GREEN} 🎉  MySQL 演示环境已就绪${NC}"
echo -e "${GREEN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""
echo " 连接信息："
echo "   主机:   127.0.0.1"
echo "   端口:   ${MYSQL_PORT}"
echo "   用户:   root"
echo "   密码:   ${MYSQL_ROOT_PWD}"
echo "   数据库: ${MYSQL_DB}"
echo ""
echo " 后续操作："
echo "   npm run db:reset   重置数据"
echo "   npm run db:stop    停止容器"
echo "   npm run db:logs    查看日志"
echo "   npm run db:stop    停止容器"
echo "   npm run db:logs    查看日志"
