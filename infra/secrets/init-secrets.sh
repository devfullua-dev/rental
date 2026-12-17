#!/bin/sh
# Одноразовий сервіс secrets-init: при першому старті генерує випадкові паролі PostgreSQL і Redis у томі секретів.
# Паролів у репозиторії немає. Ідемпотентно: наявний пароль ніколи не перезаписується (інакше він розійдеться
# з уже ініціалізованою базою); похідні файли (URL, redis.conf) щоразу перебудовуються з паролів атомарно.
set -eu
umask 022
dir=/secrets

# 32 випадкові байти в hex: безпечно вставляти в URL без екранування.
random_hex() { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; }

# Запис через тимчасовий файл + mv: споживач ніколи не прочитає напівзаписаний файл.
write_atomic() {
  printf '%s' "$2" > "$dir/.$1.tmp"
  mv "$dir/.$1.tmp" "$dir/$1"
}

ensure_password() {
  if [ ! -s "$dir/$1" ]; then
    write_atomic "$1" "$(random_hex)"
    echo "{\"level\":\"info\",\"msg\":\"secret generated\",\"name\":\"$1\"}"
  fi
}

ensure_password db-password
ensure_password redis-password
db_password="$(cat "$dir/db-password")"
redis_password="$(cat "$dir/redis-password")"

write_atomic database-url "postgres://${DB_USER}:${db_password}@${DB_HOST}:5432/${DB_NAME}"
write_atomic redis-url "redis://:${redis_password}@${REDIS_HOST}:6379"
# noeviction — вимога BullMQ: Redis не має витісняти ключі черги. Кожен ключ застосунку має власний TTL.
write_atomic redis.conf "requirepass ${redis_password}
maxmemory-policy noeviction
"
echo '{"level":"info","msg":"secrets ready"}'
