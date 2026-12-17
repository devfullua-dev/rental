#!/bin/sh
# Точка входу образів api і worker: бере DATABASE_URL і REDIS_URL з файлів секретів (*_FILE),
# якщо їх не задано явно, і передає керування процесу. Секрети генерує сервіс secrets-init при першому старті,
# тож у репозиторії паролів немає. Відсутній чи порожній файл — явна помилка старту, а не тихий дефолт.
set -eu

load_from_file() {
  name="$1"
  file_var="${name}_FILE"
  eval "value=\${$name:-}"
  eval "file=\${$file_var:-}"
  if [ -z "$value" ] && [ -n "$file" ]; then
    if [ ! -s "$file" ]; then
      echo "{\"level\":\"fatal\",\"msg\":\"secret file missing or empty\",\"var\":\"$file_var\"}" >&2
      exit 1
    fi
    value="$(cat "$file")"
    export "$name=$value"
  fi
  unset "$file_var"
}

load_from_file DATABASE_URL
load_from_file REDIS_URL

exec "$@"
